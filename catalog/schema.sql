-- A read-only, single-file snapshot. The file format and the content release
-- advance independently. No client names, feature gates or minimum versions.
PRAGMA application_id = 0x4d434154;  -- MCAT
PRAGMA user_version = 2;

CREATE TABLE catalog (
    schema_version INTEGER PRIMARY KEY CHECK (schema_version = 2),
    catalog_version INTEGER NOT NULL CHECK (catalog_version BETWEEN 1 AND 9007199254740991),
    generated_at TEXT NOT NULL CHECK (datetime(generated_at) IS NOT NULL),
    metadata_source TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (currency = 'USD'),
    price_unit TEXT NOT NULL CHECK (price_unit = 'per_million_tokens'),
    ollama_source TEXT NOT NULL
) STRICT;

-- Providers scope model IDs. A listing, a reviewed request profile and a
-- successful verification are three different facts about the same route.
CREATE TABLE providers (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('inference', 'decision')),
    name TEXT,
    adapter TEXT,
    source_url TEXT
) STRICT;

CREATE TABLE remote_models (
    provider_id TEXT NOT NULL REFERENCES providers,
    id TEXT NOT NULL CHECK (length(id) > 0),
    name TEXT NOT NULL,
    description TEXT,
    family TEXT,
    creator TEXT,
    type TEXT,
    canonical_model_id TEXT,
    status TEXT,
    access TEXT,
    unlisted INTEGER NOT NULL DEFAULT 0 CHECK (unlisted IN (0, 1)),
    catalog_only INTEGER NOT NULL DEFAULT 0 CHECK (catalog_only IN (0, 1)),
    context_tokens INTEGER CHECK (context_tokens >= 0),
    input_tokens INTEGER CHECK (input_tokens >= 0),
    output_tokens INTEGER CHECK (output_tokens >= 0),
    input_modalities TEXT CHECK (json_type(input_modalities) = 'array'),
    output_modalities TEXT CHECK (json_type(output_modalities) = 'array'),
    attachment INTEGER CHECK (attachment IN (0, 1)),
    reasoning INTEGER CHECK (reasoning IN (0, 1)),
    tool_call INTEGER CHECK (tool_call IN (0, 1)),
    structured_output INTEGER CHECK (structured_output IN (0, 1)),
    temperature INTEGER CHECK (temperature IN (0, 1)),
    open_weights INTEGER CHECK (open_weights IN (0, 1)),
    reasoning_options TEXT CHECK (json_type(reasoning_options) = 'array'),
    knowledge TEXT,
    release_date TEXT,
    release_date_basis TEXT,
    release_date_source_url TEXT,
    provider_listed_at TEXT,
    last_updated TEXT,
    source_url TEXT,
    description_source_url TEXT,
    cost_source_url TEXT,
    weights_url TEXT,
    weight_variants TEXT CHECK (json_type(weight_variants) = 'array'),
    api_method TEXT,
    interleaved TEXT CHECK (json_type(interleaved) = 'object'),
    experimental TEXT CHECK (json_type(experimental) = 'object'),
    PRIMARY KEY (provider_id, id)
) STRICT;

-- A missing rate is unknown. Zero is a published price. Thresholds use
-- the provider's actual token counts, including non-200k boundaries.
CREATE TABLE prices (
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('base', 'context', 'audio')),
    threshold_tokens INTEGER NOT NULL DEFAULT 0,
    input REAL NOT NULL CHECK (input >= 0),
    output REAL NOT NULL CHECK (output >= 0),
    cache_read REAL CHECK (cache_read >= 0),
    cache_write REAL CHECK (cache_write >= 0),
    reasoning REAL CHECK (reasoning >= 0),
    input_audio REAL CHECK (input_audio >= 0),
    output_audio REAL CHECK (output_audio >= 0),
    PRIMARY KEY (provider_id, model_id, kind, threshold_tokens),
    FOREIGN KEY (provider_id, model_id) REFERENCES remote_models,
    CHECK (CASE kind WHEN 'context' THEN threshold_tokens > 0 ELSE threshold_tokens = 0 END)
) STRICT;

CREATE TABLE review_sets (
    provider_id TEXT PRIMARY KEY REFERENCES providers,
    revision INTEGER NOT NULL CHECK (revision > 0),
    reviewed_at TEXT NOT NULL
) STRICT;

CREATE TABLE request_profiles (
    provider_id TEXT NOT NULL REFERENCES review_sets,
    model_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'deprecated', 'retired')),
    reasoning_efforts TEXT NOT NULL CHECK (json_type(reasoning_efforts) = 'array'),
    default_reasoning TEXT,
    speeds TEXT NOT NULL CHECK (json_type(speeds) = 'array'),
    default_speed TEXT NOT NULL,
    source_url TEXT,
    status_source_url TEXT,
    context_tokens INTEGER,
    output_tokens INTEGER,
    limit_source_url TEXT,
    PRIMARY KEY (provider_id, model_id),
    FOREIGN KEY (provider_id, model_id) REFERENCES remote_models,
    CHECK ((default_reasoning IS NULL) = (json_array_length(reasoning_efforts) = 0))
) STRICT;

CREATE TABLE verification_contracts (
    id TEXT PRIMARY KEY,
    description TEXT NOT NULL
) STRICT;

CREATE TABLE provider_verifications (
    provider_id TEXT NOT NULL,
    model_id TEXT NOT NULL,
    contract_id TEXT NOT NULL REFERENCES verification_contracts CHECK (contract_id = 'provider_chat'),
    display_name TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    text INTEGER NOT NULL CHECK (text IN (0, 1)),
    tools INTEGER NOT NULL CHECK (tools IN (0, 1)),
    PRIMARY KEY (provider_id, model_id, contract_id),
    FOREIGN KEY (provider_id, model_id) REFERENCES remote_models
) STRICT;

-- Installable models have stable IDs. File identity, storage and release
-- metadata are independent of the runtime that chooses to offer a model.
CREATE TABLE local_models (
    id TEXT PRIMARY KEY COLLATE NOCASE
        CHECK (length(id) BETWEEN 1 AND 255 AND id NOT LIKE '.%' AND id NOT GLOB '*[^a-zA-Z0-9._-]*'),
    task TEXT NOT NULL CHECK (task IN ('chat', 'decision')),
    name TEXT NOT NULL,
    display_name TEXT,
    family TEXT NOT NULL,
    description TEXT,
    source TEXT NOT NULL CHECK (source IN ('hugging_face', 'ollama', 'direct')),
    repository TEXT,
    revision TEXT NOT NULL,
    repository_created TEXT,
    ollama_tag TEXT,
    ollama_library_id TEXT,
    license_url TEXT NOT NULL,
    weights_url TEXT,
    guidance_url TEXT,
    release_date TEXT,
    release_date_basis TEXT,
    release_date_source_url TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    status TEXT,
    memory_gb INTEGER NOT NULL CHECK (memory_gb > 0),
    context_tokens INTEGER CHECK (context_tokens BETWEEN 1 AND 4294967295),
    input_tokens INTEGER CHECK (input_tokens BETWEEN 1 AND 4294967295),
    limit_source_url TEXT,
    kv_tokens INTEGER CHECK (kv_tokens > 0),
    kv_standard_bytes INTEGER CHECK (kv_standard_bytes > 0),
    kv_quantized_bytes INTEGER CHECK (kv_quantized_bytes > 0),
    CHECK ((kv_tokens IS NULL) = (kv_standard_bytes IS NULL)),
    CHECK (kv_quantized_bytes IS NULL OR kv_tokens IS NOT NULL),
    CHECK ((source = 'ollama') = (ollama_tag IS NOT NULL)),
    CHECK ((task = 'decision') = (source = 'direct')),
    CHECK (task = 'decision' OR (repository IS NOT NULL AND context_tokens IS NOT NULL)),
    CHECK (length(revision) = CASE source WHEN 'ollama' THEN 64 ELSE 40 END AND revision NOT GLOB '*[^0-9a-f]*')
) STRICT;
CREATE INDEX local_by_family ON local_models(family, task);

-- Ordinal 1 is the entry point. A single GGUF, a split GGUF and a
-- decision model with companion files all use this same ordered manifest.
CREATE TABLE artifacts (
    model_id TEXT NOT NULL REFERENCES local_models,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
    filename TEXT NOT NULL UNIQUE COLLATE NOCASE
        CHECK (length(filename) BETWEEN 1 AND 255 AND filename NOT LIKE '.%' AND filename NOT GLOB '*[^a-zA-Z0-9._-]*'),
    source_path TEXT,
    url TEXT CHECK (url LIKE 'https://%'),
    size_bytes INTEGER NOT NULL CHECK (size_bytes BETWEEN 1 AND 9007199254740991),
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (model_id, ordinal),
    UNIQUE (model_id, sha256),
    CHECK ((source_path IS NULL) OR (url IS NULL))
) STRICT;
CREATE INDEX artifacts_by_digest ON artifacts(sha256);

CREATE TABLE chat_models (
    model_id TEXT PRIMARY KEY REFERENCES local_models,
    architecture TEXT NOT NULL,
    quantization TEXT NOT NULL,
    edition TEXT,
    version TEXT,
    parameters_b REAL CHECK (parameters_b > 0),
    active_parameters_b REAL CHECK (active_parameters_b > 0 AND active_parameters_b <= parameters_b),
    disk_backed_weight_bytes INTEGER CHECK (disk_backed_weight_bytes >= 0),
    quantized_kv_cache_recommended_through_gb INTEGER,
    disable_thinking INTEGER NOT NULL CHECK (disable_thinking IN (0, 1)),
    abliterated INTEGER NOT NULL DEFAULT 0 CHECK (abliterated IN (0, 1)),
    tool_mode TEXT NOT NULL CHECK (tool_mode IN ('native', 'emulated')),
    capabilities TEXT NOT NULL CHECK (json_type(capabilities) = 'array'),
    reasoning_options TEXT CHECK (json_type(reasoning_options) = 'array')
) STRICT;

CREATE TABLE decision_models (
    model_id TEXT PRIMARY KEY REFERENCES local_models,
    engine TEXT NOT NULL,
    engine_revision TEXT,
    source_revision TEXT,
    compiler_sha256 TEXT,
    typed_mapping_revision TEXT,
    max_prompt_tokens INTEGER,
    memory_basis TEXT,
    qualification TEXT
) STRICT;

CREATE TABLE repository_downloads (
    repository TEXT PRIMARY KEY,
    all_time INTEGER NOT NULL CHECK (all_time >= 0),
    as_of TEXT NOT NULL
) STRICT;

-- No test result is inherited by a different pin. In particular, a missing
-- chat check does not imply success and tool tests are separate evidence.
CREATE TABLE runtime_checks (
    model_id TEXT PRIMARY KEY REFERENCES chat_models,
    weights_sha256 TEXT NOT NULL,
    contract_id TEXT NOT NULL REFERENCES verification_contracts CHECK (contract_id = 'local_chat'),
    verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
    FOREIGN KEY (model_id, weights_sha256) REFERENCES artifacts(model_id, sha256)
) STRICT;

CREATE TABLE capability_tests (
    model_id TEXT PRIMARY KEY REFERENCES chat_models,
    weights_sha256 TEXT NOT NULL,
    contract_id TEXT NOT NULL REFERENCES verification_contracts CHECK (contract_id = 'local_tools'),
    reasoning_control INTEGER CHECK (reasoning_control IN (0, 1)),
    structured_output INTEGER CHECK (structured_output IN (0, 1)),
    tool_selection INTEGER CHECK (tool_selection IN (0, 1)),
    tool_arguments INTEGER CHECK (tool_arguments IN (0, 1)),
    tool_result INTEGER CHECK (tool_result IN (0, 1)),
    FOREIGN KEY (model_id, weights_sha256) REFERENCES artifacts(model_id, sha256)
) STRICT;

CREATE TABLE hardware_measurements (
    model_id TEXT NOT NULL REFERENCES chat_models,
    weights_sha256 TEXT NOT NULL,
    chip TEXT NOT NULL,
    memory_gb INTEGER NOT NULL CHECK (memory_gb > 0),
    verified_at TEXT NOT NULL,
    context_tokens INTEGER NOT NULL CHECK (context_tokens > 0),
    harness TEXT NOT NULL,
    kv_cache TEXT NOT NULL,
    start_available_gib REAL NOT NULL,
    minimum_available_gib REAL NOT NULL CHECK (minimum_available_gib BETWEEN 0 AND start_available_gib),
    PRIMARY KEY (model_id, chip, memory_gb, verified_at, context_tokens, harness, kv_cache),
    FOREIGN KEY (model_id, weights_sha256) REFERENCES artifacts(model_id, sha256)
) STRICT;

CREATE TABLE evaluations (
    model_id TEXT NOT NULL,
    entry_sha256 TEXT NOT NULL,
    suite TEXT NOT NULL,
    passed TEXT NOT NULL CHECK (json_type(passed) = 'array'),
    PRIMARY KEY (model_id, suite),
    FOREIGN KEY (model_id, entry_sha256) REFERENCES artifacts(model_id, sha256)
) STRICT;

-- Published base-model scores and measurements of specific builds have
-- different units and scopes. A comparison build has no matching digest.
CREATE TABLE benchmarks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    source_url TEXT NOT NULL,
    license_url TEXT,
    scope TEXT NOT NULL CHECK (scope IN ('base_model', 'build'))
) STRICT;

CREATE TABLE benchmark_scores (
    model_id TEXT NOT NULL REFERENCES chat_models,
    benchmark TEXT NOT NULL REFERENCES benchmarks,
    configuration TEXT NOT NULL,
    score REAL NOT NULL,
    as_of TEXT,
    slug TEXT,
    source_url TEXT,
    PRIMARY KEY (model_id, benchmark)
) STRICT;

-- The signed snapshot owns the ranking policy. Clients read these columns
-- and leave missing entries unscored, even when other evidence exists.
CREATE VIEW catalog_scores AS
SELECT s.model_id, s.score AS points, b.name AS source, s.configuration, s.as_of,
       b.source_url || s.slug AS source_url
FROM benchmark_scores s JOIN benchmarks b ON b.id=s.benchmark
WHERE s.benchmark='artificial_analysis' AND s.score BETWEEN 0 AND 100;

CREATE TABLE benchmark_runs (
    model_id TEXT NOT NULL REFERENCES chat_models,
    edition TEXT NOT NULL,
    benchmark TEXT NOT NULL REFERENCES benchmarks,
    file_sha256 TEXT,
    filename TEXT NOT NULL,
    hardware TEXT NOT NULL,
    tested TEXT NOT NULL,
    score REAL NOT NULL CHECK (score BETWEEN 0 AND 100),
    tokens_per_second REAL NOT NULL CHECK (tokens_per_second > 0),
    PRIMARY KEY (model_id, benchmark, edition, filename, hardware, tested),
    FOREIGN KEY (model_id, file_sha256) REFERENCES artifacts(model_id, sha256)
) STRICT;

-- Library listings describe discovery. Installation uses pinned artifacts.
CREATE TABLE ollama_listings (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    family TEXT NOT NULL,
    description TEXT,
    capabilities TEXT NOT NULL CHECK (json_type(capabilities) = 'array'),
    reasoning_options TEXT CHECK (json_type(reasoning_options) = 'array'),
    release_date TEXT,
    release_date_source_url TEXT,
    release_date_basis TEXT,
    weights_url TEXT,
    weight_variants TEXT CHECK (json_type(weight_variants) = 'array'),
    variants_source_url TEXT,
    reference_tag TEXT NOT NULL,
    FOREIGN KEY (id, reference_tag) REFERENCES ollama_variants(model_id, tag) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE ollama_variants (
    model_id TEXT NOT NULL REFERENCES ollama_listings,
    tag TEXT NOT NULL,
    download_sizes TEXT NOT NULL CHECK (json_type(download_sizes) = 'array'),
    context_window TEXT,
    inputs TEXT CHECK (json_type(inputs) = 'array'),
    format TEXT,
    PRIMARY KEY (model_id, tag)
) STRICT;

-- Convenience views deliberately include archived and unverified records.
CREATE VIEW download_files AS
SELECT a.model_id, a.ordinal, a.filename, a.size_bytes, a.sha256,
       CASE m.source
         WHEN 'hugging_face' THEN 'https://huggingface.co/' || m.repository || '/resolve/' ||
                                 m.revision || '/' || coalesce(a.source_path, a.filename)
         WHEN 'ollama' THEN 'https://registry.ollama.ai/v2/' || m.repository || '/blobs/sha256:' || a.sha256
         WHEN 'direct' THEN a.url
       END AS url
FROM artifacts a JOIN local_models m ON m.id = a.model_id;

CREATE VIEW downloads AS
SELECT m.*, a.filename AS entry_file, a.sha256 AS entry_sha256,
       totals.file_count, totals.size_bytes
FROM local_models AS m
JOIN artifacts AS a ON a.model_id = m.id AND a.ordinal = 1
JOIN (SELECT model_id, count(*) AS file_count, sum(size_bytes) AS size_bytes
      FROM artifacts GROUP BY model_id) AS totals ON totals.model_id = m.id;

CREATE VIEW chat_downloads AS
SELECT d.*, c.architecture, c.quantization, c.edition, c.version, c.parameters_b,
       c.active_parameters_b, c.disk_backed_weight_bytes, c.quantized_kv_cache_recommended_through_gb,
       c.disable_thinking, c.abliterated, c.tool_mode, c.capabilities, c.reasoning_options,
       r.verified AS runtime_verified, h.all_time AS repository_downloads, h.as_of AS downloads_as_of
FROM downloads AS d
JOIN chat_models AS c ON c.model_id = d.id
LEFT JOIN runtime_checks AS r ON r.model_id = d.id
LEFT JOIN repository_downloads AS h ON h.repository = d.repository AND d.source = 'hugging_face';
