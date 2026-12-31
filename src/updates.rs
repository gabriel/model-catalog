//! The cache and IPC envelope hold a 64-byte Ed25519 signature followed by
//! the unchanged SQLite file. Only the authenticated bytes reach SQLite.
use ring::signature::{UnparsedPublicKey, ED25519};
use serde_json::Value;
use std::collections::HashSet;

const KEY: &[u8; 32] = include_bytes!("../Sources/ModelCatalogUpdates/catalog-key.bin");
pub const MAX_BYTES: usize = 8 * 1024 * 1024 + 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Feed {
    Fritz,
    Hancho,
}

#[derive(Debug)]
pub struct Update {
    pub version: u64,
    pub data: Value,
}

type Result<T> = std::result::Result<T, &'static str>;

/// Authenticate downloaded or cached v2 bytes before opening them. Then read
/// catalog.catalog_version and enforce the caller's version floor.
pub fn verify_database_signature(database: &[u8], signature: &[u8]) -> Result<()> {
    verify_database_with(database, signature, KEY)
}

fn verify_database_with(database: &[u8], signature: &[u8], key: &[u8]) -> Result<()> {
    if database.len() > MAX_BYTES - 64 {
        return Err("Invalid catalog size");
    }
    UnparsedPublicKey::new(&ED25519, key)
        .verify(database, signature)
        .map_err(|_| "Invalid catalog signature")?;
    if !database.starts_with(b"SQLite format 3\0")
        || database.get(60..64) != Some(&2u32.to_be_bytes())
        || database.get(68..72) != Some(b"MCAT")
    {
        return Err("Unsupported database format");
    }
    Ok(())
}

/// Require an authenticated release strictly newer than the supplied baseline.
pub fn verify(bytes: &[u8], feed: Feed, current: u64) -> Result<Update> {
    verify_with(bytes, feed, current.max(crate::BUNDLED_VERSION), KEY)
}

fn verify_with(bytes: &[u8], feed: Feed, current: u64, key: &[u8]) -> Result<Update> {
    if !(65..=MAX_BYTES).contains(&bytes.len()) {
        return Err("Invalid catalog size");
    }
    let (signature, database) = bytes.split_at(64);
    verify_database_with(database, signature, key)?;
    let data = project(database, feed).map_err(|_| "Invalid catalog database")?;
    decode(data, feed, current)
}

fn project(database: &[u8], feed: Feed) -> rusqlite::Result<Value> {
    let mut db = rusqlite::Connection::open_in_memory()?;
    db.deserialize_read_exact("main", database, database.len(), true)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let snapshot: String =
        db.query_row(include_str!("../Sources/ModelCatalog/v1.sql"), [], |row| {
            row.get(0)
        })?;
    let channel = match feed {
        Feed::Fritz => "fritz",
        Feed::Hancho => "hancho",
    };
    let fields = include_str!("../Sources/ModelCatalogUpdates/chat-fields.json");
    let json: String = db.query_row(
        include_str!("../Sources/ModelCatalogUpdates/native.sql"),
        [snapshot.as_str(), channel, fields],
        |row| row.get(0),
    )?;
    serde_json::from_str(&json).map_err(|_| rusqlite::Error::InvalidQuery)
}

fn decode(mut data: Value, feed: Feed, current: u64) -> Result<Update> {
    let version = data["catalog_version"]
        .as_u64()
        .ok_or("Missing catalog version")?;
    if version <= current || version > i64::MAX as u64 {
        return Err("Stale catalog version");
    }
    validate(&data, feed)?;
    // Old apps read only models. Expose the additional validated downloads
    // to clients which support installing every shard as one model.
    let inventory = if feed == Feed::Fritz {
        &mut data["local_chat"]
    } else {
        &mut data
    };
    if let Some(Value::Array(extra)) = inventory.as_object_mut().unwrap().remove("split_models") {
        inventory["models"].as_array_mut().unwrap().extend(extra);
    }
    Ok(Update { version, data })
}

fn segment(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 255
        && !text.starts_with('.')
        && text
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn digest(value: &Value, length: usize) -> bool {
    value
        .as_str()
        .is_some_and(|s| s.len() == length && s.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn entries(value: &Value) -> Result<&Vec<Value>> {
    value
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("Missing catalog entries")
}

fn model_id<'a>(row: &'a Value, seen: &mut HashSet<String>) -> Result<&'a str> {
    let id = row["id"]
        .as_str()
        .filter(|id| segment(id) && !id.starts_with("hf-"))
        .ok_or("Invalid model ID")?;
    if !seen.insert(id.to_ascii_lowercase()) || row["name"].as_str().unwrap_or("").trim().is_empty()
    {
        return Err("Duplicate or unnamed model");
    }
    Ok(id)
}

fn artifact<'a>(row: &'a Value, files: &mut HashSet<String>) -> Result<&'a str> {
    let file = row["file"]
        .as_str()
        .filter(|s| segment(s))
        .ok_or("Invalid artifact filename")?;
    if !files.insert(file.to_ascii_lowercase())
        || !digest(&row["sha256"], 64)
        || !matches!(row["size"].as_u64(), Some(1..=9_007_199_254_740_991))
    {
        return Err("Duplicate filename or invalid artifact pin");
    }
    Ok(file)
}

fn validate_shards(pin: &Value, files: &mut HashSet<String>) -> Result<()> {
    let parts = entries(&pin["shards"])?;
    let prefix = pin["file"]
        .as_str()
        .and_then(|s| s.strip_suffix("-00001-of-00002.gguf"))
        .ok_or("Invalid split GGUF name")?;
    if parts.len() != 2 || pin["sha256"] != parts[0]["sha256"] || pin["ollama_tag"].is_string() {
        return Err("Invalid split GGUF entry");
    }
    let mut total = 0;
    for (i, part) in parts.iter().enumerate() {
        let file = artifact(part, files)?;
        let source = part["source_file"].as_str().unwrap_or("");
        if file != format!("{prefix}-{:05}-of-00002.gguf", i + 1)
            || !source.split('/').all(segment)
            || source.rsplit('/').next() != Some(file)
        {
            return Err("Invalid split GGUF path");
        }
        total += part["size"].as_u64().unwrap();
    }
    if pin["size"] != total {
        return Err("Invalid split GGUF total");
    }
    Ok(())
}

fn validate_checkpoint(pin: &Value, ids: &mut HashSet<String>) -> Result<()> {
    let id = model_id(pin, ids)?;
    let prefix = match pin["format"].as_str() {
        Some("MLX") => "mlx-",
        Some("Safetensors") => "safetensors-",
        _ => return Err("Unknown checkpoint format"),
    };
    if !id.starts_with(prefix)
        || pin["file"] != id
        || !digest(&pin["revision"], 40)
        || !pin["repository"]
            .as_str()
            .and_then(|s| s.split_once('/'))
            .is_some_and(|(owner, repo)| segment(owner) && segment(repo))
    {
        return Err("Invalid checkpoint source");
    }
    let parts = entries(&pin["files"])?;
    let shards = entries(&pin["shards"])?;
    let mut names = HashSet::new();
    let mut total = 0u64;
    let mut weights = Vec::new();
    for (i, part) in parts.iter().enumerate() {
        let name = artifact(part, &mut names)?;
        if name.ends_with(".safetensors") {
            weights.push(name);
        } else if !name.ends_with(".json") || i == 0 {
            return Err("Invalid checkpoint file");
        }
        total = total
            .checked_add(part["size"].as_u64().unwrap())
            .ok_or("Invalid checkpoint size")?;
        if !shards
            .get(i)
            .is_some_and(|s| s["file"] == format!("{id}/{name}") && s["size"] == part["size"])
        {
            return Err("Invalid checkpoint installation path");
        }
    }
    if pin["size"] != total
        || parts.len() != shards.len()
        || !["config.json", "tokenizer.json", "tokenizer_config.json"]
            .iter()
            .all(|&file| names.contains(file))
        || (weights != ["model.safetensors"]
            && (weights.len() < 2
                || !names.contains("model.safetensors.index.json")
                || weights.iter().enumerate().any(|(i, &name)| {
                    name != format!("model-{:05}-of-{:05}.safetensors", i + 1, weights.len())
                })))
    {
        return Err("Incomplete checkpoint");
    }
    Ok(())
}

/// Also used for generated-release checks before the publisher signs a build.
pub fn validate(data: &Value, feed: Feed) -> Result<()> {
    let audience = match feed {
        Feed::Fritz => "fritz",
        Feed::Hancho => "hancho",
    };
    if data["native_schema"] != 1 || data["native_feed"] != audience {
        return Err("Unsupported catalog format or audience");
    }
    let formats: Value = serde_json::from_str(include_str!("../native-v1.json")).unwrap();
    let mut ids = HashSet::new();
    let mut files = HashSet::new();
    let full = feed == Feed::Fritz;
    let chat = if full { &data["local_chat"] } else { data };
    let split = match chat.get("split_models") {
        Some(value) => value.as_array().ok_or("Invalid split catalog")?.as_slice(),
        None => &[],
    };
    for (pin, multipart) in entries(&chat["models"])?
        .iter()
        .map(|pin| (pin, false))
        .chain(split.iter().map(|pin| (pin, true)))
    {
        model_id(pin, &mut ids)?;
        let file = if multipart {
            validate_shards(pin, &mut files)?;
            pin["file"].as_str().unwrap()
        } else {
            if pin.get("shards").is_some() {
                return Err("Split GGUF in single-file catalog");
            }
            artifact(pin, &mut files)?
        };
        let ollama = pin["ollama_tag"].is_string();
        let repository = pin["repository"].as_str().unwrap_or("");
        let source = pin["source_file"].as_str().unwrap_or(file);
        let context = if full {
            &pin["limit"]["context"]
        } else {
            &pin["context"]
        };
        if !file.ends_with(".gguf")
            || !repository
                .split_once('/')
                .is_some_and(|(a, b)| segment(a) && segment(b))
            || !source.split('/').all(segment)
            || !source.ends_with(".gguf")
            || !digest(&pin["revision"], if ollama { 64 } else { 40 })
            || !pin["disable_thinking"].is_boolean()
            || !matches!(context.as_u64(), Some(1..=4_294_967_295))
            || !entries(&formats["architectures"])?.contains(&pin["architecture"])
            || (!full
                && (ollama || pin["runtime_verified"] == false || pin["status"] == "unavailable"))
            || (full && pin["category"] != "llm")
            || ((full || multipart)
                && !entries(&formats["quantizations"])?.iter().any(|q| {
                    pin["quantization"]
                        .as_str()
                        .is_some_and(|s| q == s.trim_start_matches("UD-"))
                })
                && !(multipart
                    && entries(&formats["split_quantizations"])?.contains(&pin["quantization"])))
        {
            return Err("Unsupported or unsafe GGUF pin");
        }
    }
    if !full {
        // Legacy v1 feeds carry only GGUFs.
        if let Some(pins) = data.get("checkpoints") {
            for pin in pins.as_array().ok_or("Invalid checkpoint inventory")? {
                validate_checkpoint(pin, &mut ids)?;
            }
        }
        return Ok(());
    }
    if data["schema_version"] != 1
        || data["model_info"]["currency"] != "USD"
        || data["model_info"]["unit"] != "per_million_tokens"
    {
        return Err("Unsupported metadata schema");
    }
    for pin in entries(&data["local_decision"]["models"])? {
        let id = model_id(pin, &mut ids)?;
        let entry = pin["entry_file"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("{id}.onnx"));
        let mut total = 0u64;
        let mut found = false;
        for part in entries(&pin["files"])? {
            let file = artifact(part, &mut files)?;
            found |= file == entry;
            let url = part["url"].as_str().unwrap_or("");
            if !(url.starts_with("https://huggingface.co/")
                || url.starts_with("https://ollaya.dev/blobs/"))
            {
                return Err("Unsupported decision artifact origin");
            }
            total = total
                .checked_add(part["size"].as_u64().unwrap())
                .ok_or("Invalid artifact size")?;
        }
        if !found
            || pin["size"] != total
            || !matches!(
                pin["engine"].as_str(),
                None | Some("ollaya" | "bosun" | "pplx")
            )
        {
            return Err("Unsupported decision manifest");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;

    fn pin() -> Value {
        json!({"id":"demo","name":"Demo","file":"demo.gguf","repository":"publisher/test",
            "revision":"a".repeat(40),"sha256":"b".repeat(64),"size":8,"context":4096,
            "architecture":"llama","disable_thinking":false})
    }

    #[cfg(feature = "chat")]
    #[test]
    fn checkpoint_rejects_unsafe_incomplete_or_conflicting_installs() {
        let pins: Value = serde_json::from_str(crate::CHECKPOINTS).unwrap();
        let pin = &pins[0];
        assert!(validate_checkpoint(pin, &mut HashSet::new()).is_ok());
        for (path, bad) in [
            ("/files/0/file", json!("../model.safetensors")),
            ("/files/0/sha256", json!("bad")),
            ("/shards/0/file", json!("other/config.json")),
            ("/repository", json!("../test")),
            ("/size", json!(1)),
        ] {
            let mut invalid = pin.clone();
            *invalid.pointer_mut(path).unwrap() = bad;
            assert!(validate_checkpoint(&invalid, &mut HashSet::new()).is_err());
        }
        let mut ids = HashSet::new();
        validate_checkpoint(pin, &mut ids).unwrap();
        assert!(validate_checkpoint(pin, &mut ids).is_err());
    }

    #[cfg(feature = "database")]
    #[test]
    fn database_signature_is_detached_and_bound_to_format() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[5; 32]).unwrap();
        let mut db = crate::DATABASE.to_vec();
        let signature = key.sign(&db);
        let check =
            |body: &[u8], sig: &[u8]| verify_database_with(body, sig, key.public_key().as_ref());
        assert!(check(&db, signature.as_ref()).is_ok());
        assert!(verify_database_signature(&db, signature.as_ref()).is_err());
        db[100] ^= 1;
        assert!(check(&db, signature.as_ref()).is_err());
        db[63] = 3;
        assert!(check(&db, key.sign(&db).as_ref()).is_err());
        assert!(check(b"{}", key.sign(b"{}").as_ref()).is_err());
    }

    #[test]
    fn split_models_require_a_complete_safe_pair_and_are_visible_after_verification() {
        let mut model = pin();
        model["id"] = "split".into();
        model["quantization"] = "UD-Q4_K_XL".into();
        model["file"] = "demo-00001-of-00002.gguf".into();
        model["shards"] = json!([
            {"file":model["file"], "source_file":model["file"], "size":6, "sha256":model["sha256"]},
            {"file":"demo-00002-of-00002.gguf", "source_file":"dir/demo-00002-of-00002.gguf",
             "size":2, "sha256":"c".repeat(64)}
        ]);
        let mut feed = json!({"native_schema":1, "native_feed":"hancho", "catalog_version":2,
            "models":[pin()], "split_models":[model]});
        let update = decode(feed.clone(), Feed::Hancho, 1).unwrap();
        assert_eq!(update.data["models"][1], model);
        for (key, bad) in [
            ("file", json!("other.gguf")),
            ("size", json!(1)),
            ("sha256", json!("")),
            ("source_file", json!("../demo-00002-of-00002.gguf")),
        ] {
            let mut invalid = feed.clone();
            invalid["split_models"][0]["shards"][1][key] = bad;
            assert!(validate(&invalid, Feed::Hancho).is_err());
        }
        feed["split_models"][0]["shards"]
            .as_array_mut()
            .unwrap()
            .pop();
        assert!(validate(&feed, Feed::Hancho).is_err());
    }

    #[cfg(feature = "database")]
    #[test]
    fn signed_database_requires_a_new_version_and_intact_bytes() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[2; 32]).unwrap();
        let mut bytes = [key.sign(crate::DATABASE).as_ref(), crate::DATABASE].concat();
        let check = |bytes: &[u8], channel, version| {
            verify_with(bytes, channel, version, key.public_key().as_ref())
        };
        for feed in [Feed::Fritz, Feed::Hancho] {
            let update = check(&bytes, feed, crate::BUNDLED_VERSION - 1).unwrap();
            assert_eq!(update.version, crate::BUNDLED_VERSION);
            match feed {
                #[cfg(feature = "full")]
                Feed::Fritz => {
                    let mut expected: Value = serde_json::from_str(crate::JSON).unwrap();
                    expected["native_schema"] = 1.into();
                    expected["native_feed"] = "fritz".into();
                    assert!(
                        update.data == expected,
                        "Fritz catalog differs from the bundle"
                    );
                }
                #[cfg(feature = "chat")]
                Feed::Hancho => {
                    let checkpoints: Value = serde_json::from_str(crate::CHECKPOINTS).unwrap();
                    assert_eq!(update.data["checkpoints"], checkpoints);
                    let expected: Value =
                        serde_json::from_slice(crate::CHAT_MODELS.to_bytes()).unwrap();
                    assert!(
                        update.data["models"] == expected,
                        "Hancho catalog differs from the bundle"
                    );
                }
                #[cfg(not(all(feature = "full", feature = "chat")))]
                _ => {}
            }
            assert!(check(&bytes, feed, update.version).is_err());
        }
        assert!(verify(&bytes, Feed::Hancho, 0).is_err());
        bytes[66] ^= 1;
        assert!(check(&bytes, Feed::Hancho, 0).is_err());
    }

    #[test]
    fn validate_audience_and_paths() {
        let mut feed =
            json!({"native_schema":1,"native_feed":"hancho","catalog_version":45,"models":[pin()]});
        assert!(validate(&feed, Feed::Fritz).is_err());
        for file in [
            "../demo.gguf",
            "/tmp/file.gguf",
            ".hidden.gguf",
            "foo/other.gguf",
            "other.txt",
        ] {
            feed["models"][0]["file"] = json!(file);
            assert!(validate(&feed, Feed::Hancho).is_err());
        }
        feed["models"] = json!([pin(), pin()]);
        assert!(validate(&feed, Feed::Hancho).is_err());
    }
}
