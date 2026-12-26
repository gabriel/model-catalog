//! The apps store a 64-byte Ed25519 signature followed by the exact UTF-8
//! response body. Never deserialize a cached file as a trusted local manifest.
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

/// Require an authenticated release strictly newer than the supplied baseline.
pub fn verify(bytes: &[u8], feed: Feed, current: u64) -> Result<Update> {
    verify_with(bytes, feed, current.max(crate::BUNDLED_VERSION), KEY)
}

fn verify_with(bytes: &[u8], feed: Feed, current: u64, key: &[u8]) -> Result<Update> {
    if !(65..=MAX_BYTES).contains(&bytes.len()) {
        return Err("Invalid catalog size");
    }
    let (signature, json) = bytes.split_at(64);
    UnparsedPublicKey::new(&ED25519, key)
        .verify(json, signature)
        .map_err(|_| "Invalid catalog signature")?;
    let data: Value = serde_json::from_slice(json).map_err(|_| "Invalid catalog JSON")?;
    let version = data["catalog_version"]
        .as_u64()
        .ok_or("Missing catalog version")?;
    if version <= current || version > i64::MAX as u64 {
        return Err("Stale catalog version");
    }
    validate(&data, feed)?;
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
    let chat = if full {
        &data["local_chat"]["models"]
    } else {
        &data["models"]
    };
    for pin in entries(chat)? {
        model_id(pin, &mut ids)?;
        let file = artifact(pin, &mut files)?;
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
            || (full
                && (pin["category"] != "llm"
                    || !entries(&formats["quantizations"])?.iter().any(|q| {
                        pin["quantization"]
                            .as_str()
                            .is_some_and(|s| q == s.trim_start_matches("UD-"))
                    })))
        {
            return Err("Unsupported or unsafe GGUF pin");
        }
    }
    if !full {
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

    #[test]
    fn local_cache_authenticates_body_channel_version_and_path() {
        let key = Ed25519KeyPair::from_seed_unchecked(&[2; 32]).unwrap();
        let mut feed =
            json!({"native_schema":1,"native_feed":"hancho","catalog_version":45,"models":[pin()]});
        let signed = |feed: &Value| {
            let json = serde_json::to_vec(feed).unwrap();
            [key.sign(&json).as_ref(), &json].concat()
        };
        let mut bytes = signed(&feed);
        let check = |bytes: &[u8], channel, version| {
            verify_with(bytes, channel, version, key.public_key().as_ref())
        };
        assert_eq!(check(&bytes, Feed::Hancho, 44).unwrap().version, 45);
        assert!(check(&bytes, Feed::Fritz, 44).is_err());
        assert!(check(&bytes, Feed::Hancho, 45).is_err());
        assert!(verify(&bytes, Feed::Hancho, 44).is_err());
        bytes[66] ^= 1;
        assert!(check(&bytes, Feed::Hancho, 44).is_err());
        for file in [
            "../demo.gguf",
            "/tmp/file.gguf",
            ".hidden.gguf",
            "foo/other.gguf",
            "other.txt",
        ] {
            feed["models"][0]["file"] = json!(file);
            assert!(check(&signed(&feed), Feed::Hancho, 44).is_err());
        }
        feed["models"] = json!([pin(), pin()]);
        assert!(check(&signed(&feed), Feed::Hancho, 44).is_err());
    }
}
