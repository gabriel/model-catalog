# Model Catalog

[Browse Fritz](https://getfritz.app/catalog) · [Browse Hancho](https://hancho.app/catalog) · [Publishing and recovery](docs/publishing.md)

[ModelCatalog.json](Sources/ModelCatalog/ModelCatalog.json) is the source for both apps and both websites. It contains metadata, reviewed capabilities, download locations and checksums. Model weights stay with their publishers.

| Consumer | Interface |
| --- | --- |
| Fritz | Swift `ModelCatalog` with `PinnedCatalog.data()` and `PinnedCatalog.decode(_:)`, Rust `model_catalog::JSON` with feature `full` |
| Local chat hosts | Swift `ModelCatalogTypes` with cache estimates and hardware measurements, Rust `model_catalog::CHAT_MODELS` with feature `chat` |
| Fritz website | [Complete JSON](https://getfritz.app/supported-models.json) and local and remote tables |
| Hancho website | [Local chat JSON](https://hancho.app/models.json) and the matching in-process downloads |

The Swift products and the Rust crate come from this repository. Pin both to the same reviewed commit when updating a native host. The `chat` feature with defaults disabled links only the selected GGUF data. `cargo run --locked --bin export-chat` prints the same UTF-8 bytes used by the native bridge. The selector in [build.rs](build.rs) runs without Xcode, Metal or llama.cpp.

## Change the catalog

1. Edit the source JSON or run `python3 scripts/update-model-catalog.py --help` to choose a refresh. Review upstream data and keep capability decisions explicit. For Hugging Face imports set `FRITZ_LLAMA_SOURCE` to the llama.cpp checkout pinned by the consuming runtime. The importer's `--input` option accepts a saved Models.dev response.
2. Increase `catalog_version` on a data change and set `generated_at` to the current UTC timestamp. The importer handles both. Keep older provider IDs needed by saved conversations.
3. Run the checks below and open a PR. After merge, CI publishes both web views from the same tested files. Apps continue using their selected revision for downloads, capabilities and runtime behavior.

For a verified hardware run, add `hardware_verifications` only on the exact pin. Copy its tested digest to `weights_sha256`. Group results by chip, installed RAM, date and allocated window. For each app and KV cache, pair the lowest available system memory in a completed run with the starting memory of that same run, rounded to two decimals in GiB. Omit interrupted runs. The first group supplies the compact label. Hardware results are independent of streaming and cancellation verification, tool tests and live admission decisions.

## Develop

Use Node 24, Rust with Cargo, Python 3.12 and Swift 6. Pinned command-line tools are listed in `mise.toml`.

```sh
npm ci --ignore-scripts
python3 -m unittest discover -s tests
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
swift test
npm test
```

`npm test` generates `dist/` before checking both websites and the publishing Worker with local R2 storage. `npm run build` generates the files alone. The renderer accepts the selected native pins for Hancho. Each site supplies its own branding, navigation, fonts and links. Runtime code, provider credentials, release feeds and app signing stay in the application repositories.

Derived from the catalog, import tooling, UI data types and web code in [Fritz](https://github.com/gabriel/fritz/tree/5bde1a452318686db4180742a93f31858e183cea) and [Hancho](https://github.com/gabriel/hancho/tree/353d74a1bbbfd9add3285329c4ad9957c4832c32). Licensed under [AGPL-3.0-only](LICENSE).
