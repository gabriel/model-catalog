//! Build-time allowlist for hosts which ship only in-process text chat.
//! Never pass the complete provider catalog (or arbitrary new fields) to a host.
use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::{collections::HashSet, env, fs, path::PathBuf};

fn main() {
    let catalog = "Sources/ModelCatalog/catalog-v2.sqlite";
    println!("cargo:rerun-if-changed={catalog}");
    println!("cargo:rerun-if-changed=Sources/ModelCatalog/v1.sql");
    let db = Connection::open_with_flags(catalog, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let version: i64 = db
        .query_row(
            "SELECT catalog_version FROM catalog WHERE schema_version=2",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("catalog-version.rs"), version.to_string()).unwrap();
    let full = env::var_os("CARGO_FEATURE_FULL").is_some();
    let chat = env::var_os("CARGO_FEATURE_CHAT").is_some();
    if !full && !chat {
        return;
    }
    let legacy: String = db
        .query_row(include_str!("Sources/ModelCatalog/v1.sql"), [], |row| {
            row.get(0)
        })
        .unwrap();
    if full {
        fs::write(out.join("catalog-v1.json"), &legacy).unwrap();
    }
    if !chat {
        return;
    }
    let source: Value = serde_json::from_str(&legacy).unwrap();
    let mut ids = HashSet::new();
    let mut pins = Vec::new();
    for model in source["local_chat"]["models"].as_array().unwrap() {
        if model["category"] != "llm"
            || !model["ollama_tag"].is_null()
            || model["status"] == "unavailable"
            || model["runtime_verified"] == false
        {
            continue;
        }
        let id = model["id"].as_str().unwrap();
        let file = model["file"].as_str().unwrap();
        assert!(!id.is_empty() && !id.contains('/') && ids.insert(id));
        assert!(file.ends_with(".gguf") && !file.contains('/'));
        for (key, length) in [("revision", 40), ("sha256", 64)] {
            let value = model[key].as_str().unwrap();
            assert!(value.len() == length && value.bytes().all(|c| c.is_ascii_hexdigit()));
        }
        let mut pin = json!({"context": model["limit"]["context"]});
        for key in [
            "id",
            "name",
            "display_name",
            "family",
            "model_specs",
            "quantization",
            "file",
            "memory_gb",
            "size",
            "architecture",
            "disable_thinking",
            "sha256",
            "repository",
            "revision",
            "source_file",
            "shards",
            "description",
            "release_date",
            "kv_cache_estimate",
            "disk_backed_weight_bytes",
            "abliterated",
            "archived",
            "capabilities",
            "capability_tests",
            "runtime_verified",
            "hardware_verifications",
            "local_evaluation",
            "quantized_kv_cache_recommended_through_gb",
            "reasoning_options",
        ] {
            if let Some(value) = model.get(key) {
                pin[key] = value.clone();
            }
        }
        pins.push(pin);
    }
    assert!(!pins.is_empty(), "No local GGUF chat models");
    let path = out.join("chat-models.json");
    fs::write(path, serde_json::to_vec(&pins).unwrap()).unwrap();
}
