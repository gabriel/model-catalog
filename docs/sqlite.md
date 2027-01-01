# Model Catalog v2

[Download the bundled database](../Sources/ModelCatalog/catalog-v2.sqlite) · [SQL schema](../catalog/schema.sql) · [Editing guide](catalog.md#change-the-catalog)

One SQLite file contains the local download manifests, Ollama listings, remote provider routes, pricing, request profiles and test results. The file contains no credentials or weights. A client chooses which models its runtime can use.

Open the database read-only. SQLite 3.38 or later with JSON functions can read the schema. The file format and release counter advance independently. Read `catalog_version` from the database to identify the release.

```sh
sqlite3 -readonly Sources/ModelCatalog/catalog-v2.sqlite
```

```sql
PRAGMA application_id;  -- 1296253268 (MCAT)
PRAGMA user_version;    -- 2
SELECT schema_version, catalog_version, generated_at FROM catalog;
```

## Find and install local models

`downloads` has one row per pinned model. `chat_downloads` adds architecture, quantization, model size, tools, reasoning, runtime verification and repository popularity. Both include archived and unavailable entries so a saved ID can still resolve. Set availability and memory policy in the client.

```sql
SELECT id, name, display_name, memory_gb, size_bytes, context_tokens,
       quantization, runtime_verified, file_count
FROM chat_downloads
WHERE archived = 0 AND status IS NOT 'unavailable'
ORDER BY family, name;
```

`download_files` resolves the source URL for every artifact. Always fetch **all** rows in order on explicit installation, and validate each byte count and SHA-256. Ordinal 1 is the entry point. The same query covers a standalone GGUF, a split GGUF and a decision model with companion files.

```sql
SELECT ordinal, filename, url, size_bytes, sha256
FROM download_files
WHERE model_id = 'qwen4-35b-a3b-ud-q4_k_xl'
ORDER BY ordinal;
```

The model ID is stable across releases. The entry hash identifies just that file. The total size includes every artifact. For memory estimation, subtract `disk_backed_weight_bytes` from the total weight size before adding the applicable KV cache. Cache estimates use `kv_tokens` as their reference window.

## Look up a provider route

Use the composite key `(provider_id, id)`. The same API ID can have different prices, controls and verification evidence on different providers. A missing price is unknown and a zero rate is valid. `catalog.currency` and `catalog.price_unit` apply to all prices.

```sql
SELECT m.name, m.context_tokens, p.kind, p.threshold_tokens,
       p.input, p.output, p.cache_read, p.cache_write
FROM remote_models AS m
LEFT JOIN prices AS p ON p.provider_id = m.provider_id AND p.model_id = m.id
WHERE m.provider_id = 'openai' AND m.id = 'gpt-5.4'
ORDER BY p.threshold_tokens;
```

Use `request_profiles` for manually reviewed controls and defaults. Provider discovery, imported capability flags and account access are separate. For configured decision providers join `remote_models.provider_id` to `providers.id` and select `providers.kind = 'decision'`. Decision models from discovery have `providers.kind = 'discovery'` and `remote_models.type = 'decision'`.

Starting with release 60, `providers.kind = 'discovery'` identifies providers
outside the v1 compatibility feeds. These rows have a public `source_url`, no
adapter and only `catalog_only = 1` routes. The Fritz website lists current
routes. SQLite also retains discontinued and unlisted IDs. Use the verification
table for evidence even when a provider has an adapter.

```sql
SELECT m.provider_id, m.id, m.context_tokens, m.tool_call AS advertised_tools,
       v.verified_at, v.text AS verified_chat, v.tools AS verified_tools
FROM remote_models AS m
LEFT JOIN provider_verifications AS v
  ON v.provider_id = m.provider_id AND v.model_id = m.id
WHERE m.provider_id IN ('mistral', 'deepseek', 'minimax', 'moonshotai', 'river')
  AND m.unlisted = 0
ORDER BY m.provider_id, m.id;
```

## Inspect provider discovery

From catalog 61, `openrouter_providers` stores one observation per OpenRouter
slug. The [daily report](provider-discovery.md) groups matches by catalog
provider ID. Several slugs can identify the same provider. A null
`provider_id` means the identity still needs review. The table adds no
model routes, prices, request controls or verification results to any feed.

```sql
SELECT slug, name, first_seen, match_kind
FROM openrouter_providers
WHERE unlisted = 0 AND provider_id IS NULL
ORDER BY first_seen DESC, name;

SELECT provider_id, group_concat(slug, ', ') AS openrouter_slugs
FROM openrouter_providers
WHERE unlisted = 0 AND provider_id IS NOT NULL
GROUP BY provider_id ORDER BY provider_id;
```

`first_seen` records the first UTC scan that included a slug. A missing
directory entry sets `unlisted` on that observation only. Use the exact
provider and model IDs in `provider_verifications` to check app support.

## Inspect direct provider prices

This query selects the [direct provider listings](catalog.md#direct-provider-updates),
excluding the Models.dev and River.ai feeds. In catalog 63 it returns 503
base prices and 33 additional context tiers. See the [daily report](provider-discovery.md#direct-provider-refresh)
for retained listings and source failures. Count each provider and model
pair once. Prices are USD per million tokens. Zero output means the provider
does not charge for output. A missing cache rate or token limit is unknown.

```sql
SELECT m.provider_id, m.id, m.type, m.context_tokens, m.output_tokens,
       p.kind, p.threshold_tokens, p.input, p.output, p.cache_read, p.cache_write,
       m.source_url, m.cost_source_url
FROM remote_models AS m
JOIN providers AS v ON v.id = m.provider_id
JOIN prices AS p ON p.provider_id = m.provider_id AND p.model_id = m.id
WHERE v.kind = 'discovery' AND m.catalog_only = 1 AND m.unlisted = 0
  AND v.source_url <> 'https://models.dev/api.json' AND v.id <> 'river'
ORDER BY m.provider_id, m.id, p.threshold_tokens;
```

## Interpret evidence

Use `catalog_scores` for the same ranking shown by both websites and apps.
The snapshot selects the score and attribution. Missing scores have no row.
A zero is a published result. The view was added in catalog release 56.

```sql
SELECT d.id, s.points, s.source, s.configuration, s.as_of, s.source_url
FROM chat_downloads d LEFT JOIN catalog_scores s ON s.model_id=d.id
ORDER BY s.points DESC NULLS LAST, d.name;
```

| Evidence | Interpretation |
| --- | --- |
| `provider_verifications` | A dated result for a specific provider adapter. The `provider_chat` contract requires bounded text generation and a synthetic tool round trip. |
| `runtime_checks` | A local chat pass requires streaming, cancellation and clean shutdown on the pinned weights. A zero means no recorded pass. An absent row leaves the status unknown. |
| `capability_tests` | Per-probe results. Verified tools require successful selection, arguments and result handling. `chat_models.tool_mode` describes how tools are requested. |
| `hardware_measurements` | Available memory for a particular chip, window, cache and test harness. New measurements can reference `test_machines.id`. Older measurements have no machine alias. |
| `chat_test_results` | One observed chat outcome per run and model ID, with all SHA-256s in artifact order. Includes memory refusals, errors, incomplete and incorrect replies. |
| `chat_test_exclusions` | A registry file screened by size before download. No measurements or model replies are attributed to it. |
| `evaluations` | Completed tasks for one suite on an exact download. An empty list records zero passes. |
| `benchmark_scores`, `benchmark_runs` | Base model scores and build measurements. A null `file_sha256` marks a comparison build. See `benchmarks` for scope, source and attribution. |

```sql
SELECT p.id, p.adapter, v.model_id, v.verified_at, c.description
FROM provider_verifications AS v
JOIN providers AS p ON p.id = v.provider_id
JOIN verification_contracts AS c ON c.id = v.contract_id
ORDER BY p.id, v.model_id;
```

Provider tests have no global app requirement. Hancho can supply local runtime evidence when the specified checks run. Hardware measurements on their own establish neither a runtime pass nor remote tool support.

## Inspect a Hancho chat check

Join the run to `chat_tests` for the prompt and grading target and to
`test_machines` for the machine alias, model identifier, chip, core counts,
memory and Metal working set. A run identifies the OS build, Hancho, Fritz
and llama.cpp revisions, the bundled release and the optional shared
snapshot used to identify additional files.

```sql
SELECT r.model_id, d.quantization, r.load_method, r.status, r.answer,
       t.prompt, t.expected, r.context_tokens, r.kv_cache,
       round(r.ttft_ns / 1e6, 1) AS first_text_ms,
       round(r.min_available_bytes / 1073741824.0, 2) AS min_available_gib,
       r.resource, r.required_system_bytes, r.system_limit_bytes,
       r.required_metal_bytes, r.metal_limit_bytes, r.crash_signal, m.id AS machine, m.chip,
       m.memory_bytes, b.hancho_revision, r.tested_at
FROM chat_test_results r
JOIN chat_test_runs b ON b.id = r.run_id
JOIN test_machines m ON m.id = b.machine_id
JOIN chat_tests t ON t.id = b.test_id
JOIN chat_downloads d ON d.id = r.model_id
WHERE m.id = 'hancho-mac-01' AND t.id = 'addition-v1'
ORDER BY r.tested_at;
```

For one result per variant, select the most recent trial on the same
machine and test. Use the run ID to narrow this further to a specific sweep.

```sql
WITH trials AS (
    SELECT r.model_id, r.status,
           row_number() OVER (PARTITION BY r.model_id ORDER BY r.tested_at DESC) AS attempt
    FROM chat_test_results r JOIN chat_test_runs b ON b.id = r.run_id
    WHERE b.machine_id = 'hancho-mac-01' AND b.test_id = 'addition-v1'
      AND (b.id = '20261230-hancho-mac-01' OR b.id GLOB '20261230-hancho-mac-01-recheck*')
)
SELECT status, count(*) AS variants
FROM trials WHERE attempt = 1 GROUP BY status ORDER BY variants DESC;
```

`catalog` identifies Hancho's Local Models path. `file` means a standalone
GGUF opened in Hancho with its embedded template. For files sourced from the
Ollama registry the result describes the GGUF alone. No command was sent to
Ollama. `NULL` means the measurement does not apply or no visible text
arrived. An absent row means the variant has no recorded trial for that run.
An ordinary loader refusal produces `load_error` or `memory`. A native
host that terminates with a crash signal during load has `load_crash` and
the signal name. This leaves timings, memory readings and reply fields
empty. The loader never emitted a completed measurement.

The minimum available memory estimate includes pageable memory. The free
and cached readings are more conservative. Timings are in nanoseconds and
memory fields ending in `_bytes` are unrounded. `ttft_ns` is measured from
the chat request to the first visible text. A memory refusal records the
first limiting resource and, when supplied by Hancho, both budgets and
requirements at the minimum context. Metal allocations also use unified
memory. Adding these figures would double-count them.
Use the [import guide](catalog.md#import-hancho-chat-checks)
to add results for another Mac or build.

## How the websites use the file

Fritz and Hancho use this same SQLite file on Cloudflare. The [website index](../web/index.sql) joins provider routes and prices, resolves managed downloads against Ollama listings, and reads [Score](catalog.md#scores-and-benchmarks) from `catalog_scores`. Site-specific visibility and [v1 compatibility policy](../web/native.mjs) stay out of the distributed database.

The [query code](../web/query.mjs) shows how the sites filter, sort, group families and rank recommendations. SQLite orders missing values last in both directions. A published zero price remains distinct from an unknown price. The Worker returns positions scoped to one snapshot. A client that needs stable identity should use a local model ID or the pair of provider ID and remote model ID. See [serving the sites](publishing.md#serving-the-sites) for request and caching details.

## Migrating a client

The Swift resource `ModelCatalog.json` and the Node subpath `@gabriel/model-catalog/catalog.json` are removed in package 0.2. Before changing the pinned package revision, update any tests or scripts that open either path. Use the SQLite file directly, or use `import { catalog } from '@gabriel/model-catalog'` in Node while transitioning. The public JSON URLs and signed native v1 feeds remain available.

| Previous data | SQLite interface |
| --- | --- |
| Full Swift resource or Rust JSON string | `try PinnedCatalog.databaseURL()` or `model_catalog::DATABASE` with feature `database` |
| `local_chat.models`, `local_decision.models` | `chat_downloads`, or `downloads` joined with `decision_models` |
| Chat file, ordered shards or decision files | `download_files` ordered by `ordinal` |
| `model_info.providers` and `remote_decision` | `providers`, `remote_models`, `prices` |
| `reviewed_openai` | `review_sets` and `request_profiles` filtered by provider ID |
| `ollama_local` | `ollama_listings` and `ollama_variants`. Join the reference tag to the variant tag. |
| Repository popularity | `repository_downloads` keyed by the Hugging Face repository |

Boolean values are 0 or 1. Nullable flags preserve unknowns. Ordered choices, modalities, scenario names and provider-specific options are JSON columns. Use `json_each` to query individual values. Model versions are text so 3.10 remains distinct from 3.1.

For updates, request `/catalog/v2.sqlite` on either catalog host. Both hosts serve the same bytes. Decode the base64 `X-Catalog-Signature` and verify it against the raw file **before opening SQLite**. Use Swift `CatalogDatabase.verifySignature(for:signature:)` from `ModelCatalogUpdates` or Rust `model_catalog::updates::verify_database_signature`. The helpers authenticate the file and check its format. The client must read and compare the signed `catalog.catalog_version` against both the bundled and last accepted versions. HTTP headers aid caching and diagnostics.

Keep the detached signature with the immutable file, recheck on reopen and switch to a newer snapshot only after validation. Keep the last good snapshot on failure. Existing v1 clients can continue using their original signed JSON feeds during migration. [Publishing and recovery](publishing.md) describes the rollout.

The current Swift updater requests the v2 route for both apps. Its cache and
the Rust IPC envelope store the 64 signature bytes followed by the unchanged
database. Both readers authenticate that envelope before deserializing the
database in memory, read-only. They use the same [native query](../Sources/ModelCatalogUpdates/native.sql)
to adapt the rows to each host's typed decoder. Hancho retains only its
in-process chat fields. The release tests compare both decoded inventories
with the signed-feed candidates, including every file of a split download.
