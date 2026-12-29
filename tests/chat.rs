#![cfg(all(feature = "chat", feature = "full"))]

use model_catalog::{CHAT_MODELS, JSON};
use serde_json::Value;

#[test]
fn selection_preserves_only_supported_pins_and_their_verified_measurements() {
    let full: Value = serde_json::from_str(JSON).unwrap();
    let selection: Vec<Value> = serde_json::from_slice(CHAT_MODELS.to_bytes()).unwrap();
    let entries = full["local_chat"]["models"].as_array().unwrap();
    let mut count = 0;
    for pin in entries {
        let selected = selection.iter().find(|m| m["id"] == pin["id"]);
        if pin["category"] != "llm"
            || pin["ollama_tag"].is_string()
            || pin["status"] == "unavailable"
            || pin["runtime_verified"] == false
        {
            assert!(selected.is_none(), "unsupported download {}", pin["id"]);
            continue;
        }
        let model = selected.unwrap();
        for name in [
            "name",
            "display_name",
            "sha256",
            "file",
            "shards",
            "family",
            "model_specs",
            "quantization",
            "reasoning_options",
            "hardware_verifications",
            "local_evaluation",
            "kv_cache_estimate",
        ] {
            assert_eq!(model[name], pin[name], "{} {name}", model["id"]);
        }
        assert_eq!(model["context"], pin["limit"]["context"]);
        assert!(model.get("benchmark_score").is_none());
        count += 1;
    }
    assert_eq!(selection.len(), count);
    assert!(count > 0);
}
