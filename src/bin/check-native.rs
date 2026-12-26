//! Reject feeds that the installed library would reject before production signing.
use model_catalog::updates::{validate, Feed};

fn main() {
    for (file, feed) in [
        ("dist/fritz-v1.json", Feed::Fritz),
        ("dist/hancho-v1.json", Feed::Hancho),
    ] {
        let data = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        validate(&data, feed).expect(file);
    }
}
