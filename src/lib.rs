//! A bundled baseline and authenticated, data-only updates for native hosts.
pub mod updates;
pub const BUNDLED_VERSION: u64 = include!(concat!(env!("OUT_DIR"), "/catalog-version.rs"));

#[cfg(feature = "full")]
pub const JSON: &str = include_str!("../Sources/ModelCatalog/ModelCatalog.json");

/// NUL-terminated UTF-8 for hosts which expose their catalog across a C ABI.
#[cfg(feature = "chat")]
pub const CHAT_MODELS: &std::ffi::CStr = match std::ffi::CStr::from_bytes_with_nul(
    concat!(
        include_str!(concat!(env!("OUT_DIR"), "/chat-models.json")),
        "\0"
    )
    .as_bytes(),
) {
    Ok(value) => value,
    Err(_) => panic!("invalid GGUF chat catalog"),
};
