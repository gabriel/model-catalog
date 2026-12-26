//! The web build consumes the exact bytes served by native chat hosts.
fn main() {
    print!("{}", model_catalog::CHAT_MODELS.to_str().unwrap());
}
