# Catalog guide

[Browse local models](https://hancho.app/catalog) · [Full catalog on Fritz](https://getfritz.app/catalog) · [Publishing and recovery](publishing.md)

[ModelCatalog.json](../Sources/ModelCatalog/ModelCatalog.json) is the source for the
[local chat models](https://hancho.app/models.json) in Hancho and the
[full catalog](https://getfritz.app/supported-models.json) of local and remote models in Fritz.
It contains metadata, reviewed capabilities, download locations and checksums.
Model weights stay with their publishers.

## Swift and Rust

| Use | [Swift package](../Package.swift) | [Rust crate](../Cargo.toml) |
| --- | --- | --- |
| Full catalog | `ModelCatalog` with `PinnedCatalog.data()` and `PinnedCatalog.decode(_:)` | `model_catalog::JSON` with feature `full` |
| Local chat | `ModelCatalogTypes` with cache estimates and hardware measurements | `model_catalog::CHAT_MODELS` with feature `chat` |
| Live updates | `ModelCatalogUpdates` for authenticated downloads and offline storage | `model_catalog::updates` for independent runtime checks |

Pin both libraries to the same reviewed commit when updating a native host.
In Rust, `--no-default-features --features chat` links only the selected GGUF data.
`cargo run --locked --bin export-chat` prints the same UTF-8 bytes used by the native bridge.
The selector in [build.rs](../build.rs) runs without Xcode, Metal or llama.cpp.

## Change the catalog

1. Edit the source JSON or run `python3 scripts/update-model-catalog.py --help` to choose a refresh. Review upstream data and keep capability decisions explicit. For Hugging Face imports set `FRITZ_LLAMA_SOURCE` to the llama.cpp checkout pinned by the consuming runtime. The importer's `--input` option accepts a saved Models.dev response.
2. Increase `catalog_version` on a data change and set `generated_at` to the current UTC timestamp. The importer handles both. Keep older provider IDs needed by saved conversations.
3. Run the [development checks](#development-checks) and open a PR. After merge, CI publishes both websites and the signed app feeds from the same tested files. Installed apps with update support can adopt compatible models and metadata independently of app releases.

## Native updates

The bundled snapshot is an offline baseline. New runtime support still ships in an app build. The first updating clients use [Fritz v1](https://getfritz.app/catalog/native-v1.json) and [Hancho v1](https://hancho.app/catalog/native-v1.json). Each signed release binds the app name, native schema, catalog version and payload. Hancho gets only its in-process GGUF selection. Clients retain a validated local copy, ignore older versions and recheck the signature on disk. The feed contains metadata. Weights download only on explicit installation.

Keep IDs and filenames stable for saved chats. Give different weights their own ID and filenames. Use `archived` to retire listings and `status: "unavailable"` to block incompatible chat pins. For models that require a new runtime, set `minimum_native_runtime` above 1. The v1 publisher also checks the [architecture and quantization list](../native-v1.json) derived from the first clients' llama.cpp revision. Maintain this compatibility contract when adding future channels. See [signing and recovery](publishing.md).

### Hardware and chat tests

For a verified hardware run, add `hardware_verifications` only on the exact pin. Copy its tested digest to `weights_sha256`. Group results by chip, installed RAM, date and allocated window. For each app and KV cache, pair the lowest available system memory in a completed run with the starting memory of that same run, rounded to two decimals in GiB. Omit interrupted runs. The first group supplies the compact label. Hardware results are independent of streaming and cancellation verification, tool tests and live admission decisions.

Both native chat feeds carry the optional `local_evaluation` on the tested download.
The [Fritz report](https://github.com/gabriel/fritz/blob/main/evals/results/2026-12-14-local-models.md)
documents one run. `LocalModelEvaluation.chatChecksPassed` counts the handoff,
revision and departure tasks in that suite. File actions require tools and are
excluded. Zero means that no chat task passed. Missing results and unfamiliar
suites have no score. Keep these checks separate from hardware fit and runtime
verification. Remove the evaluation if the weights change.

## Local model specifications

### Names and IDs

Local chat downloads use the catalog's **name** as their primary label.
For example, **Qwen 4 35B (3B-IQ3-XXS)** identifies the family, version,
total parameters, active parameters, quantization and grade. An optional
`model_specs.edition` follows the family for distinct builds such as Swift.
Omit the version for an unversioned release. Keep the engine spelling of
`quantization` intact. Only the full name separates the grade with a hyphen.

Use `display_name` for the selected model in a compact chat composer.
It usually keeps the family, edition, version and size, as in **Muse Glimmer
1.5 30B**. Downloads with different quantizations can share this label.
Use `name` when choosing between them and `id` for saved selections.

Review the family, edition, version and parameter counts when adding pins.
Run `python3 scripts/update-model-catalog.py --normalize-names` to regenerate
both labels from those fields. The command preserves hand-edited short labels
and checks for missing fields and duplicate full names before writing.
Keep fine-tune names distinct and use the source name when two downloads
would otherwise have the same label.

For the initial normalization, Ollama model types came from registry configs
whose model layer matched the pinned SHA-256. Advertised sizes and sparse
active counts take precedence over stored tensor counts. Examples include
[Granite MoE](https://huggingface.co/ibm-granite/granite-3.1-1b-a400m-base),
[Mixtral](https://mistral.ai/news/mixtral-of-experts),
[DeepSeek V2](https://huggingface.co/deepseek-ai/DeepSeek-V2) and
[Qwen3 Next](https://huggingface.co/Qwen/Qwen3-Next-80B-A3B-Instruct).

### Browsing and memory estimates

The local tables open with **Score** in descending order. **Popularity**
shows the raw all-time download count for the source repository. **Download**
shows the total file size. The three values sort independently.

Both websites share a **List** and **Families** view. Collapse a family,
choose **Show Only**, or filter by family from either view. The arrow keys
move between visible models. Escape closes the expanded row. Shuffle picks
another visible result. Each site remembers the layout, collapsed families
and column sort when browser storage is available.

Choose **Mac RAM** to enable **Runnable** and **For This Mac**. These use
the native estimate for an Apple silicon Mac when only installed RAM is
known. The budget is at most 75% of RAM and reserves at least 4 GiB for
Metal models or 2 GiB for CPU models. The browser cannot measure current
memory pressure, Metal allocations or installed downloads. Hardware tests
in the expanded row describe the recorded machine. Use the app for live fit.

Hancho shows the in-process chat selection. In Fritz, **Local** includes all
Fritz-managed downloads. **Ollama** includes managed downloads sourced from
Ollama and additional library listings. Clear both to see the full inventory.

### Download counts

Run `python3 scripts/update-model-catalog.py --hugging-face-downloads` to
refresh `model_specs.hugging_face_downloads` without fetching weights. The
importer asks the Hub for `downloadsAllTime` once per public GGUF repository
and records the UTC date in `as_of`. [Hugging Face counts GGUF downloads
across a repository](https://huggingface.co/docs/hub/models-download-stats).
Files in the same repository share the count, including archived variants.
Zero is a valid count. Omit the field for an unknown total. A failed batch
leaves the last snapshot intact. New counts ship with normal catalog updates.

### Model families and parameter counts

Both native feeds include `quantization` and optional `model_specs` for
comparing downloads. Use the model family for grouping and the repository
for the publisher. Store a published version as a string so 3.10 stays
distinct from 3.1. Omit it for an unversioned release. Parameter counts use
billions and the model's advertised size class, independent of file bytes.
For dense models the active count matches the total. When the publisher
gives an effective per-token count, use that for `active_parameters_b`.
The [Gemma 4 model card](https://gemma.ai/models/gemma-4/model-card/)
includes embedding weights in the total. [Inkling 2 Mini](https://huggingface.co/thinkingmachines/Inkling-2-Mini)
counts three passes when reporting effective active parameters.
[LSLM-1](https://huggingface.co/NoMusic/LSLM-1) has about 253M parameters
and [Voltron](https://huggingface.co/Akahsizrr/voltron-1.4-mini-GGUF) reports 1.73B.

### Split Qwen4 downloads

[Unsloth’s Qwen4 35B A3B builds](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/tree/b068eeccbecff93347583944ec4d42bca763b8ce)
pair a GGUF with its disk-backed lookup table. Keep both Hub paths, sizes
and LFS SHA-256 values in ordered `shards`. The top-level file and hash
identify the entry shard and size counts both. Only the tensor payload
of the second shard counts as disk-backed. Recommended RAM allows for
the reference cache and runtime overhead. These are estimates.

Use `minimum_native_runtime: 2` for split pins. Both signed feeds put
them in a separate `split_models` array so older readers keep working.
New readers combine the arrays after checking the signed release.

### Scores and benchmarks

For all Qwen4 35B A3B builds, `model_specs.artificial_analysis` supplies
the [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/models/qwen4-35b-a3b)
at Xhigh. Show the published value unchanged. It measures the base model
and uses a different scale from Kingy AI. Keep hardware and local checks
on the exact downloads that were tested.

[Kingy AI’s Local AI Scoreboard](https://kingy.ai/local-ai-scoreboard/)
supplies measured quality and throughput on consumer hardware. The
[reviewed edition](https://github.com/kingy-ai/open-data/tree/e2f698a066aaf0e6fd474f3f0e900c5e04004c65/datasets/kingy-local-ai-scoreboard)
runs nine equally weighted jobs three times each. Use the quality score
for capability and keep tokens per second with the tested configuration.
For each reviewed release use Mac results first, then other non-rented
hardware where there are no Mac results. Keep the same job set, grading
edition and engine. See [attribution and license](../Kingy-AI.txt).

To reproduce the selection, save that edition’s `scores.csv` and run
`python3 scripts/import-kingy.py /path/to/scores.csv`. The importer checks
the CSV digest. When updating, verify each full Hugging Face LFS SHA-256 at
the recorded `hf_revision` against the published prefix before adding it to
`FILES`. The optional `model_specs.kingy.file_sha256` binds all the results
to a single download. Without it, the measurements are comparisons from
other builds of the same release. Review these by explicit ID, including
both shards for split files. Neither type changes local runtime verification.

Where the **same base release** appears in Epoch AI's
[Epoch Capabilities Index](https://epoch.ai/eci), `base_eci` records its
name, original general ECI and snapshot date. Match all three against the
[model scores CSV](https://epoch.ai/data/eci_scores.csv) when refreshing them.
Do not transfer a result to a fine-tune, distillation or similarly named
model. Multiple quantizations can share this reference. The separate
`local_evaluation` field describes Fritz chat checks on those particular weights.
The [December 27, 2026 extract](../Epoch-AI.txt) credits Epoch AI and is available under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Native clients
derive their own ranking from this reference and the available local evidence.

### Comparing builds of the same release

The chat catalog includes lighter and higher precision builds of Gemma 4
E2B and E4B, Mistral NeMo and Small 3.2, Dolphin 3.0, Hermes 3, Inkling 2
Mini, Muse Glimmer 1.5, Qwopus Flash, LFM3 VL and SmolSwarm. Compare the
quantization, download size and RAM recommendation in **List** or **Families**.

The Unsloth builds of [Inkling 2 Mini](https://artificialanalysis.ai/models/inkling-2-mini)
and [Muse Glimmer 1.5](https://artificialanalysis.ai/models/muse-glimmer-1-5)
use the Artificial Analysis Intelligence Index for each base release.
Keep the existing estimate when an index is unavailable. Scores for other
releases or similarly named fine-tunes do not apply.

Check each new GGUF against its publisher’s pinned tree and LFS metadata.
Compare the header’s architecture, context, tensor count and chat template
with a reviewed build at that revision. Cache estimates for the same
architecture and reference window can be shared across weight precisions.
The RAM recommendation is an estimate for chat. A long context can need
more memory. Only attach runtime and chat test results to the file tested.

## Development checks

Use Node 24, Rust with Cargo, Python 3.12 and Swift 6. Pinned command-line tools are listed in [mise.toml](../mise.toml).

```sh
npm ci --ignore-scripts
python3 -m unittest discover -s tests
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
npm test
cargo run --locked --bin check-native
CATALOG_FEED_DIR="$PWD/dist" swift test
```

Before publishing, Rust checks the pins and Swift decodes both generated native files using the [v1 client formats](../tests/ModelCatalogTests/NativeV1CompatibilityTests.swift). Keep these checks compatible with installed apps. If a newer client needs a different enum value or field type, preserve the v1 representation and introduce a separately versioned feed.

`npm test` generates `dist/` before checking both websites and the publishing Worker with local R2 storage. `npm run build` generates the files alone. CI then runs `npm run test:browser` with headless Chrome against those files, including the compact layout and keyboard navigation. The `catalog-previews` artifact contains screenshots of the catalog without the separate homepage assets. The renderer accepts the selected native pins for Hancho. Each site supplies its own branding, navigation, fonts and links. Runtime code, provider credentials, release feeds and app signing stay in the application repositories.

## Credits and license

Derived from the catalog, import tooling, UI data types and web code in [Fritz](https://github.com/gabriel/fritz/tree/5bde1a452318686db4180742a93f31858e183cea) and [Hancho](https://github.com/gabriel/hancho/tree/353d74a1bbbfd9add3285329c4ad9957c4832c32). Licensed under [AGPL-3.0-only](../LICENSE).
