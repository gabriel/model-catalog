# Catalog guide

[Browse local models](https://hancho.app/catalog) · [Full catalog on Fritz](https://getfritz.app/catalog) · [Publishing and recovery](publishing.md)

[Catalog v2](sqlite.md) is a shared [SQLite file](../Sources/ModelCatalog/catalog-v2.sqlite).
It contains metadata, reviewed capabilities, download locations, checksums and test evidence.
Model weights stay with their publishers. The [v1 query](../Sources/ModelCatalog/v1.sql)
provides compatibility metadata for existing clients and model details.
Both websites run [catalog queries](../web/query.mjs) on the same database in a Cloudflare Worker.

## Swift and Rust

| Use | [Swift package](../Package.swift) | [Rust crate](../Cargo.toml) |
| --- | --- | --- |
| SQLite v2 | `ModelCatalog` with `try PinnedCatalog.databaseURL()` | `model_catalog::DATABASE` with feature `database` |
| JSON v1 | `ModelCatalog` with `PinnedCatalog.data()` and `PinnedCatalog.decode(_:)` | `model_catalog::JSON` with feature `full` |
| Local chat | `ModelCatalogTypes` with cache estimates and hardware measurements | `model_catalog::CHAT_MODELS` with feature `chat` |
| Live updates (v1) | `ModelCatalogUpdates` for authenticated downloads and offline storage | `model_catalog::updates` for independent runtime checks |

Pin both libraries to the same reviewed commit when updating a native host.
Use [the v2 migration guide](sqlite.md#migrating-a-client) for signed database downloads.
In Node, resolve `@gabriel/model-catalog/catalog-v2.sqlite` for the file. The package's
named `catalog` export provides the compatibility object for older tests.
In Rust, `--no-default-features --features chat` links only the selected GGUF data.
`cargo run --locked --bin export-chat` prints the same UTF-8 bytes used by the native bridge.
The selector in [build.rs](../build.rs) runs without Xcode, Metal or llama.cpp.

## Change the catalog

Use the [update-model-catalog skill](../.agents/skills/update-model-catalog/SKILL.md)
for a routine refresh. Its command, `python3 scripts/update-model-catalog.py --daily`,
combines Models.dev, River.ai and [direct provider updates](#direct-provider-updates), OpenRouter provider discovery,
new Ollama listings and single-tag reference updates, and Hugging Face download counts in one release. It skips
date-only changes and keeps reviewed Ollama tag sets intact. A failed core feed
stops the batch. A failed direct source keeps that provider's previous rows.
New native downloads and benchmark
evidence need separate review.

1. Edit the [source rows](../catalog/data) or run `python3 scripts/update-model-catalog.py --help` to choose a refresh. Each JSON Lines file corresponds to one [SQLite table](../catalog/schema.sql). Keep one record per line and preserve the order of existing entries. Use `LLAMA_CPP_SOURCE` for a pinned llama.cpp checkout and `--input` for a saved Models.dev response. Review upstream data and keep request controls explicit.
2. For manual changes, increase `catalog_version` and set `generated_at` to the current UTC timestamp in [catalog.jsonl](../catalog/data/catalog.jsonl). Run `npm run build:catalog` with the pinned Node version. The importers handle these steps automatically. Commit both the row changes and the rebuilt database. Resolve merge conflicts in the text files and rebuild the binary.
3. Run the [development checks](#development-checks) and open a PR. CI reproduces the bundled file byte for byte, checks IDs and ordered artifact identities against the base revision, and tests the compatibility feeds. After merge, both sites and the signed downloads use that same release.

Keep the same local ID and filenames for saved chats. Assign a new ID and filenames to different weights. Use `archived` to hide a listing by default and `status: "unavailable"` to keep an incompatible pin resolvable. Keep removed provider IDs as `unlisted`.

### Provider discovery

The [daily report](provider-discovery.md) compares the staged update with the
previous snapshot. Review first sightings, removals, returning providers,
changes to identity matches, and model, price and limit changes. The command
prints a summary even on a day with no changes. An unchanged run preserves
the last published report, database and release counter.

The importer reads the [public OpenRouter directory](https://openrouter.ai/api/v1/providers)
once per daily refresh. It reads only provider slugs and names. The published
Models.dev feed, River.ai and reviewed provider sources supply model metadata.
There is no pull request feed, credential lookup or request to a host from the directory.

The [matcher](../scripts/openrouter.py) checks reviewed aliases first, then
exact provider IDs, then a unique ID or name after ignoring case, punctuation
and spaces. For example, `fireworks` matches `fireworks-ai`, while Google AI
Studio and Vertex retain distinct identities. Multiple slugs can map to the
same provider. Unmatched or ambiguous entries appear in the review list.
The test entry and anonymous routing label are excluded. The
[SQLite directory](sqlite.md#inspect-provider-discovery) retains the first
observation date even if a listing disappears and returns.

To resolve a candidate, confirm the provider's identity in its own documentation.
Add an alias to `ALIASES` when a catalog ID already exists under another name.
For a new direct listing, check the provider's own model IDs, limits and prices.
An OpenRouter listing alone supplies none of those facts about a direct API.

The [direct API and pricing review](provider-review.md) records which candidates
published model IDs and comparable USD token rates. Record the model and price
sources separately in `remote_models.source_url` and `cost_source_url`. Keep
unknown rates null. Use zero only for an explicitly unbilled component.
The daily job rematches these providers and refreshes their
[direct rates](sqlite.md#inspect-direct-provider-prices) from reviewed sources.
If Models.dev later lists the same provider ID, the importer reports the overlap
and keeps the direct listing pending review. Check aliases and saved IDs before
changing the source.

The importer reads every provider in the [Models.dev API](https://models.dev/api.json).
See the [Models.dev attribution and license](../Models.dev.txt).
Use `--input path/to/api.json` to replay that source alone. Provider IDs follow
the upstream keys, with `google` stored as `gemini` to preserve saved selections.
Missing routes retain their last metadata and prices as unlisted rows. They
become visible again when relisted, subject to the usual status and access filters.

Use `--river` to refresh River.ai independently. The importer reads only the
inference section of [public pricing](https://console.river.ai/api/public/pricing)
and matches the exact model IDs in [River's limits table](https://docs.river.ai/guides/inference-models/).
An undocumented limit stays unknown. No account or API key is needed.

New providers enter [SQLite discovery](sqlite.md#look-up-a-provider-route)
and the Fritz website. Imported tool and reasoning claims describe the listing.
App support needs a reviewed adapter and verification for the exact provider
and model. Request controls and defaults are reviewed separately. The JSON
compatibility feeds keep their existing provider set.

### Direct provider updates

`--daily` refreshes the [27 reviewed providers](provider-review.md#added-providers)
in the same release as the other feeds. For a focused update use
`python3 scripts/update-model-catalog.py --direct avian assemblyai` or
`--direct` for the full set. This mode skips the other feeds and leaves the
daily OpenRouter report in place. Run it on a clean checkout when reviewing
individual sources. It can write a catalog release.

The [source list](../scripts/direct/__init__.py) accepts only existing
`discovery` providers with the reviewed source URL. It uses unauthenticated
GETs and takes no endpoints, credentials or request settings from a listing.
Every model remains `catalog_only`. Adding a source requires an explicit
provider ID, an importer, evidence of the API ID and price, and offline tests.

| Source | Coverage |
| --- | --- |
| [Public APIs](../scripts/direct/api.py) | Aion Labs and Nextbit publish per-token prices. Darkbloom uses microdollars per million. Avian and AssemblyAI publish per-million rates. Particle AI publishes standard prices separately from its request aliases. Featherless uses a rotating sample and rechecks previous IDs against its active list. |
| [Structured catalogs](../scripts/direct/catalogs.py) | Atlas Cloud, Inworld, Pearl Research and Reka expose pricing data in public model pages. Only the relevant JSON is decoded. |
| [Guides](../scripts/direct/guides.py) and [rate cards](../scripts/direct/pages.py) | The other 16 sources use provider-specific tables or request examples. The importer matches exact IDs and documented billing units. It skips unsupported workloads and service tiers. |

Prices use USD per million tokens. AssemblyAI's [models API](https://llmgw.us.assemblyai.com/v1/models)
supplies global rates and limits. If it omits cache reads, the
[standard rate table](https://www.assemblyai.com/docs/llm-gateway/available-models)
can supply them when the ID and other charges agree. The [KT rate card](https://tokenfactory.kt.com/models)
must show one unambiguous USD price per direction for a KT-hosted model.
Check access failures and promotions manually. Never convert KRW or assume
a discount still applies.

Only Aion Labs, AssemblyAI, Avian and Nextbit provide complete inventories
for this purpose. Missing IDs become unlisted and retain their last prices.
If more than half of the currently listed IDs disappear, the importer keeps
the whole provider for review. A partial source can add or refresh an ID,
but omissions leave its listing and prices untouched.

Each provider is parsed in memory. Empty results, invalid rates, ambiguous
matches and download failures discard that provider's update. Transient
requests get one retry. Check the console summary for failures and retained
listings even when there is no release. On a changed run the
[daily report](provider-discovery.md#direct-provider-refresh) records coverage
and changes for each provider. The database and report still require a
successful build of the combined catalog.

### Replay the v1 migration

If another v1 change lands during the transition, [replay the conversion](../scripts/migrate-v1.py) on that final snapshot. Use a new directory so the result can be reviewed alongside the current files.

```sh
git show origin/main:Sources/ModelCatalog/ModelCatalog.json |
  python3 scripts/migrate-v1.py - .build/migrated
```

The converter increments the release counter and writes `catalog/data/` and `Sources/ModelCatalog/catalog-v2.sqlite` under the destination. It checks the regenerated v1 values and array order, allowing only the version, timestamp, verification wording, old client gates and global verification date to change. Supply `--generated-at` with the original migration timestamp to reproduce its bytes. Review the diff and keep any later v2-only edits when reconciling branches.

## Native updates

The bundled snapshot is an offline baseline. New runtime support still ships in an app build. The first updating clients use [Fritz v1](https://getfritz.app/catalog/native-v1.json) and [Hancho v1](https://hancho.app/catalog/native-v1.json). Each signed release binds the app name, native schema, catalog version and payload. Hancho gets only its in-process GGUF selection. Clients retain a validated local copy, ignore older versions and recheck the signature on disk. The feed contains metadata. Weights download only on explicit installation.

Keep client restrictions in [native-v1.json](../native-v1.json). The v1 publisher checks the first clients' architectures and quantizations. Add a model ID to `excluded_model_ids` when those clients cannot handle its engine, template or protocol. V2 consumers choose their own compatible set. See [signing and recovery](publishing.md).

### Hardware and chat tests

For a verified hardware run, add rows to `hardware_measurements` for the exact pin. Copy its tested digest to `weights_sha256`. Group results by chip, installed RAM, date and allocated window. For each test harness and KV cache, pair the lowest available system memory in a completed run with the starting memory of that same run, rounded to two decimals in GiB. Omit interrupted runs. The first group supplies the compact label. Hardware results are independent of streaming and cancellation verification, tool tests and live admission decisions.

The `evaluations` table supplies the optional `local_evaluation` on the tested download in each v1 feed.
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
`chat_models.edition` follows the family for distinct builds such as Swift.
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

Both sites open with featured local families. Fritz also features a selection
of remote providers. The count beside **Show All** shows how many groups are
visible. Choose a name to focus on one group, or **Show All** to browse every
group in the current inventory. **Show Featured** restores the short list.
Each tab keeps its own choice until you reload the page.

Search and filters, including **Mac RAM**, use the full inventory for the
chosen source and respect any family or provider you selected explicitly.
Clear the filters to return to your previous view. Shuffle picks from the
visible families, even when the rest of the catalog is hidden.

The [page template](../web/pages.mjs) lists the provider IDs and family keys
to feature. The selection includes major model publishers, popular local
downloads, highly scored families and newer providers such as River.ai.
Each site only shows groups with active models in its own default results.
Daily updates refresh the models and counts within each group. Featuring a
group has no effect on verification, app support, sort order or native feeds.

The first page includes the default results from SQLite. The Worker handles
search, sorting, filter combinations, grouping and recommendations. The
browser can switch views and shuffle featured downloads using those results.
The browser reuses the model details already on the page. Search text and RAM
choices go to the same site's Worker without cookies. The site does not save
those requests. See [serving the sites](publishing.md#serving-the-sites).

The local tables open with **Base score** in descending order.
Open **Base model scores** above the list to see the
[Artificial Analysis result](#scores-and-benchmarks) once per tested configuration.
Individual download rows omit the base score. Models without a published result
come last in either direction. **Popularity**
abbreviates the repository's all-time downloads. Hover over the count or open
a model for the exact number. **Download** shows the total file size.
The three values sort independently.

Both sites use Hancho's **List** and **Families** layouts. Expand a model
to compare quantizations from the same repository. A filter that matches
only one file shows it directly. Sorting by file-specific values such as
**Download** or **Est. RAM** lists files individually for comparison.

In **Families**, expand a family and major version or choose **Show Only**
to focus on one family. Arrow keys move between matching files. Escape
closes the details. Shuffle skips folded families and versions and reveals
the selected file in its variant group. Each site remembers the layout,
folded families and versions, and sort order when browser storage is available.

Choose **Mac RAM** to enable **Runnable** and **For This Mac**. These use
the native estimate for an Apple silicon Mac when only installed RAM is
known. The budget is at most 75% of RAM and reserves at least 4 GiB for
Metal models or 2 GiB for CPU models. The browser cannot measure current
memory pressure, Metal allocations or installed downloads. Hardware tests
in the expanded row describe the recorded machine. Use the app for live fit.

Hancho shows the in-process chat selection. In Fritz, **Local** includes all
Fritz-managed downloads. **Ollama** includes managed downloads sourced from
Ollama and additional library listings. Clear both to see the full inventory.

For example, the Mistral, DeepSeek, MiniMax and Kimi GGUFs added in release 60
have pinned file hashes, sizes and 8,192-token cache estimates. **Unverified chat**
means there is no recorded runtime pass for those exact files. A model can fit
the selected memory budget and still fail to load or stream. Hancho's in-process
selection excludes pins marked `runtime_verified: false`.

### Download counts

Run `python3 scripts/update-model-catalog.py --hugging-face-downloads` to
refresh `repository_downloads` without fetching weights. The
importer asks the Hub for `downloadsAllTime` once per public GGUF repository
and records the UTC date in `as_of`. [Hugging Face counts GGUF downloads
across a repository](https://huggingface.co/docs/hub/models-download-stats).
Files in the same repository share the count, including archived variants.
Zero is a valid count. Omit the field for an unknown total. A failed batch
leaves the last snapshot intact. New counts ship with normal catalog updates.

### Model families and parameter counts

Use `chat_models` for quantization and model specifications. Use the model family for grouping and the repository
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
and LFS SHA-256 values in `artifacts` with ordinals 1 and 2. Only the tensor
payload of the second shard counts as disk-backed. Recommended RAM allows
for the reference cache and runtime overhead. These are estimates.

V2 uses one ordered manifest for every download. Both signed v1 feeds put
supported pairs in `split_models` so older readers keep working.

### Scores and benchmarks

Both websites and the current native readers use the signed SQLite
[`catalog_scores` view](../catalog/schema.sql) for **Score**. The view
selects the [Artificial Analysis Intelligence Index](https://artificialanalysis.ai/methodology/intelligence-benchmarking).
Each scored download has an `artificial_analysis` row in
`benchmark_scores` with the published value, configuration, model slug and
snapshot date. The index describes the base model before quantization.
The December 29, 2026 snapshot uses index v5.1.1 for
[Muse Glimmer 1.5](https://artificialanalysis.ai/models/muse-glimmer-1-5),
[Qwen4 35B A3B](https://artificialanalysis.ai/models/qwen4-35b-a3b)
and [Inkling 2 Mini](https://artificialanalysis.ai/models/inkling-2-mini).

When refreshing, use one index edition across all models. Verify each
download against the base release and use the same configuration across
its quantizations. Leave the row absent if the index is unavailable.
Never infer a match from a family name, copy a result to a fine-tune or
substitute a historical `intelligence_index` entry.
Clients sort missing values last in either direction.
The native projection carries the points, source, configuration, date and
link together as `model_specs.catalog_score`. Edit the underlying evidence
or the view. Clients never compute a fallback from the raw benchmark fields.
**For This Mac** uses memory fit and local chat checks independently of Score.

[Kingy AI’s Local AI Scoreboard](https://kingy.ai/local-ai-scoreboard/)
supplies measured quality and throughput on consumer hardware. The
[reviewed edition](https://github.com/kingy-ai/open-data/tree/e2f698a066aaf0e6fd474f3f0e900c5e04004c65/datasets/kingy-local-ai-scoreboard)
runs nine equally weighted jobs three times each. Expanded rows show
throughput in tokens per second with the tested configuration. Kingy quality
ratings remain available in the technical details and feeds.
For each reviewed release use Mac results first, then other non-rented
hardware where there are no Mac results. Keep the same job set, grading
edition and engine. See [attribution and license](../Kingy-AI.txt).

To reproduce the selection, save that edition’s `scores.csv` and run
`python3 scripts/import-kingy.py /path/to/scores.csv`. The importer checks
the CSV digest. When updating, verify each full Hugging Face LFS SHA-256 at
the recorded `hf_revision` against the published prefix before adding it to
`FILES`. The optional `benchmark_runs.file_sha256` binds all the results
to a single download. Without it, the measurements are comparisons from
other builds of the same release. Review these by explicit ID, including
both shards for split files. Neither type changes local runtime verification.

Where the **same base release** appears in Epoch AI's
[Epoch Capabilities Index](https://epoch.ai/eci), `base_eci` records its
name, original general ECI and snapshot date. Match all three against the
[model scores CSV](https://epoch.ai/data/eci_scores.csv) when refreshing them.
Do not transfer a result to a fine-tune, distillation or similarly named
model. Multiple quantizations can share this reference. The separate
`evaluations` table describes Fritz chat checks on those particular weights.
The [December 27, 2026 extract](../Epoch-AI.txt) credits Epoch AI and is available under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Native clients
derive their own ranking from this reference and the available local evidence.

### Comparing builds of the same release

The chat catalog includes lighter and higher precision builds of Gemma 4
E2B and E4B, Mistral NeMo and Small 3.2, Dolphin 3.0, Hermes 3, Inkling 2
Mini, Muse Glimmer 1.5, Qwopus Flash, LFM3 VL and SmolSwarm. Compare the
quantization, download size and RAM recommendation in **List** or **Families**.

Check each new GGUF against its publisher’s pinned tree and LFS metadata.
Compare the header’s architecture, context, tensor count and chat template
with a reviewed build at that revision. Cache estimates for the same
architecture and reference window can be shared across weight precisions.
The RAM recommendation is an estimate for chat. A long context can need
more memory. Only attach runtime and chat test results to the file tested.

## Import Hancho chat checks

Use the [Hancho runner](https://github.com/gabriel/hancho/tree/main/scripts/evals)
to generate a versioned report. The [evals page](https://hancho.app/evals#checks)
includes the report and JSON Schema. Review visible replies before importing.

To update both the Hancho evals page and this catalog, run the
[paired import](https://github.com/gabriel/hancho/tree/main/scripts/evals#import-reports-from-another-mac)
from the Hancho checkout. It uses `../model-catalog` by default.

```sh
mise eval-import ~/Downloads/evals --dry-run
mise eval-import ~/Downloads/evals
```

Use `--catalog-dir /path/to/model-catalog` for another checkout. The task
validates both working trees and writes the reports, run index, source rows
and SQLite snapshot locally. Each displayed result links to its run on
Hancho’s evals page. To update only the catalog from this repository, run

```sh
python3 -B -m scripts.import_hancho /path/to/20261230-hancho-mac-01*.json
npm run check:catalog
```

Pass one or more reports together for a single release. The importer
verifies the model IDs, labels, quantizations and complete
ordered file manifests. It stages the [relational evidence](sqlite.md#inspect-a-hancho-chat-check)
and rebuilds the SQLite snapshot before replacing any source rows. Importing
the same report twice leaves the release unchanged. Keep a machine alias
stable for the same hardware and use a fresh run ID for each new measurement.
When a resumed run tests a previously skipped model, its trial replaces the
size exclusion for that run alone.
Changing a prompt or grading rule requires a new test ID.

`addition-v1` requires a normal stop and exactly `42` after trimming whitespace.
A model that returns an equation can therefore have a `mismatch` even when
its arithmetic is correct. Only passing replies enter the compact hardware
display. If multiple passes share the same legacy measurement key, that
display keeps the lowest available memory and the corresponding starting
value. Per-run rows preserve every trial. This check covers a single chat
turn. It leaves cancellation, tool verification, the Fritz task suite,
catalog scores and download eligibility unchanged.

## Development checks

Use Node 24, Rust with Cargo, Python 3.12 and Swift 6. Pinned command-line tools are listed in [mise.toml](../mise.toml).

```sh
npm ci --ignore-scripts
npm run check:catalog
python3 -m unittest discover -s tests
cargo fmt --all --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
npm test
npm run test:browser
cargo run --locked --bin check-native
CATALOG_FEED_DIR="$PWD/dist" swift test
```

Before publishing, Rust checks the pins and Swift decodes both generated native files using the [v1 client formats](../tests/ModelCatalogTests/NativeV1CompatibilityTests.swift). Keep these checks compatible with installed apps. If a newer client needs a different enum value or field type, preserve the v1 representation and introduce a separately versioned feed.

`npm run build` generates `dist/` with Node SQLite and checks Hancho's selection against Rust. `npm test` builds, publishes into isolated R2 storage using Wrangler's compiled Worker, runs the release verifier and tests reconstruction with the page and feed caches removed. `npm run test:browser` uses headless Chrome against the same Worker code, covering both layouts, keyboard navigation, queries, failures and reloads. These tests do not contact the live sites. The `catalog-previews` artifact contains screenshots without the separate homepage assets. Application runtime code, provider credentials, application updates and app signing stay in the app repositories.

## Credits and license

Derived from the catalog, import tooling, UI data types and web code in [Fritz](https://github.com/gabriel/fritz/tree/5bde1a452318686db4180742a93f31858e183cea) and [Hancho](https://github.com/gabriel/hancho/tree/353d74a1bbbfd9add3285329c4ad9957c4832c32). Licensed under [AGPL-3.0-only](../LICENSE).

## Update Hancho directory downloads

Starting in catalog 59, edit [checkpoints](../catalog/data/checkpoints.jsonl)
and [their ordered files](../catalog/data/checkpoint_files.jsonl) for MLX and
Safetensors text models. Pin the Hugging Face commit and record each file's
byte count and SHA-256, starting with the first weight. Include every shard,
the index for split weights, the tokenizer and configuration. Test the exact
snapshot with Hancho before publishing. Keep existing IDs and files for saved
chats. Set `archived` to true and add a new ID for a replacement snapshot.

Increment the catalog version and generated time, run `npm run build:catalog`
and commit the rebuilt SQLite file. The signed v2 database supplies the new
list to compatible Hancho installations. Rust also exports the same rows as
`CHECKPOINTS` for offline startup. The GGUF list, v1 feeds and Fritz selection
remain separate. A new architecture still requires runtime support.
