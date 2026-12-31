-- Temporary read-only adapter for existing Swift, Rust and web clients.
-- Keep v1 field names, optional fields and array order outside the v2 file.
-- json_patch({}, ...) omits absent values, preserving zero and false.
WITH
rates AS (
    SELECT provider_id, model_id, kind, threshold_tokens,
           json_patch('{}', json_object(
               'input', input, 'output', output, 'cache_read', cache_read, 'cache_write', cache_write,
               'reasoning', reasoning, 'input_audio', input_audio, 'output_audio', output_audio
           )) AS body
    FROM prices WHERE provider_id IN (SELECT id FROM providers WHERE kind <> 'discovery')
),
costs AS (
    SELECT provider_id, model_id,
           json_patch(json(max(body) FILTER (WHERE kind='base')), json_object(
               'tiers', json(nullif(json_group_array(json_set(body, '$.tier',
                    json_object('type','context','size',threshold_tokens))) FILTER (WHERE kind='context'), '[]')),
               'context_over_200k', json(CASE WHEN count(*) FILTER (WHERE kind='context') = 1
                    THEN max(body) FILTER (WHERE threshold_tokens >= 200000) END)
           )) AS cost,
           max(body) FILTER (WHERE kind='audio') AS audio_cost
    FROM (SELECT * FROM rates ORDER BY provider_id, model_id, threshold_tokens)
    GROUP BY provider_id, model_id
),
remote AS (
    SELECT m.rowid AS position, m.provider_id, m.id, json_patch('{}', json_object(
        'id', m.id, 'name', name, 'description', description, 'family', family, 'creator', creator,
        'type', type, 'canonical_model_id', canonical_model_id, 'status', status, 'access', access,
        'unlisted', json(CASE WHEN unlisted THEN 'true' END),
        'catalog_only', json(CASE WHEN catalog_only THEN 'true' END),
        'limit', json_object('context', context_tokens, 'input', input_tokens, 'output', output_tokens),
        'modalities', json(CASE WHEN input_modalities IS NOT NULL OR output_modalities IS NOT NULL
            THEN json_object('input', json(input_modalities), 'output', json(output_modalities)) END),
        'attachment', json(CASE attachment WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'reasoning', json(CASE reasoning WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'tool_call', json(CASE tool_call WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'structured_output', json(CASE structured_output WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'temperature', json(CASE temperature WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'open_weights', json(CASE open_weights WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'reasoning_options', json(reasoning_options), 'knowledge', knowledge,
        'release_date', release_date, 'release_date_basis', release_date_basis,
        'release_date_source_url', release_date_source_url, 'provider_listed_at', provider_listed_at,
        'last_updated', last_updated, 'source_url', source_url, 'description_source_url', description_source_url,
        'cost_source_url', cost_source_url, 'weights_url', weights_url, 'weight_variants', json(weight_variants),
        'api_method', api_method, 'interleaved', json(interleaved), 'experimental', json(experimental),
        'cost', json(c.cost), 'audio_cost', json(c.audio_cost)
    )) AS body
    FROM remote_models m LEFT JOIN costs c ON c.provider_id=m.provider_id AND c.model_id=m.id
    WHERE m.provider_id IN (SELECT id FROM providers WHERE kind <> 'discovery')
    ORDER BY m.rowid
),
profiles AS (
    -- The first clients require defaultReasoning even for an empty list.
    SELECT model_id, json_set(json_patch('{}', json_object(
        'displayName', display_name, 'status', status, 'reasoningEfforts', json(reasoning_efforts),
        'speeds', json(speeds), 'defaultSpeed', default_speed, 'source', source_url,
        'status_source_url', status_source_url, 'limit', json(CASE WHEN limit_source_url IS NOT NULL
            THEN json_object('context',context_tokens,'output',output_tokens,'source_url',limit_source_url) END)
    )), '$.defaultReasoning', default_reasoning) AS body
    FROM request_profiles WHERE provider_id='openai' ORDER BY rowid
),
files AS (
    SELECT model_id, json_group_array(json_patch('{}', json_object(
        'file', filename, 'size', size_bytes, 'sha256', sha256, 'source_file', source_path, 'url', url
    ))) AS parts
    FROM (SELECT * FROM artifacts ORDER BY model_id, ordinal) GROUP BY model_id
),
hardware AS (
    SELECT model_id, json_group_array(json(body)) AS runs FROM (
        SELECT model_id, json_patch(json_object(
            'weights_sha256', weights_sha256, 'chip', chip, 'memory_gb', memory_gb,
            'verified_at', verified_at, 'context_tokens', context_tokens,
            'measurements', json_group_array(json_object(
                'app', harness, 'kv_cache', kv_cache, 'start_available_gib', start_available_gib,
                'minimum_available_gib', minimum_available_gib
            ))
        ), json_object('machine_id', machine_id)) AS body
        -- On older snapshots the fallback is the only machine_id column.
        -- When present, the real column comes first and SQLite renames the duplicate.
        FROM (SELECT rowid AS position, *, NULL AS machine_id FROM hardware_measurements ORDER BY rowid)
        GROUP BY model_id, machine_id, chip, memory_gb, verified_at, context_tokens ORDER BY min(position)
    ) GROUP BY model_id
),
kingy AS (
    SELECT model_id, json_object(
        'edition', edition, 'file_sha256', file_sha256, 'measurements', json_group_array(json_object(
            'file', filename, 'hardware', hardware, 'tested', tested, 'score', score,
            'tokens_per_second', tokens_per_second
        ))
    ) AS body FROM (SELECT * FROM benchmark_runs WHERE benchmark='kingy' ORDER BY rowid) GROUP BY model_id
),
scores AS (
    SELECT model_id, benchmark, json_object(
        'model', configuration, 'score', score, 'as_of', as_of, 'slug', slug
    ) AS body FROM benchmark_scores
),
local AS (
    SELECT m.rowid AS position, d.id, d.task, f.parts, json_patch('{}', json_object(
        'id', d.id, 'name', d.name, 'display_name', d.display_name, 'family', d.family,
        'category', CASE d.task WHEN 'chat' THEN 'llm' ELSE 'decision' END,
        'description', d.description, 'repository', d.repository, 'revision', d.revision,
        'repository_created', d.repository_created, 'ollama_tag', d.ollama_tag,
        'ollama_library_id', d.ollama_library_id, 'license_url', d.license_url,
        'weights_url', d.weights_url, 'guidance_url', d.guidance_url, 'release_date', d.release_date,
        'release_date_basis', d.release_date_basis, 'release_date_source_url', d.release_date_source_url,
        'archived', json(CASE WHEN d.archived THEN 'true' END), 'status', d.status,
        'memory_gb', d.memory_gb, 'size', d.size_bytes,
        'limit', json_object('context',d.context_tokens,'input',d.input_tokens,'source_url',d.limit_source_url),
        'kv_cache_estimate', json(CASE WHEN d.kv_tokens IS NOT NULL THEN json_object(
            'tokens', d.kv_tokens, 'standard_bytes', d.kv_standard_bytes, 'quantized_bytes', d.kv_quantized_bytes) END),
        'local_evaluation', json((SELECT json_object('suite',suite,'passed',json(passed))
                                  FROM evaluations WHERE model_id=d.id ORDER BY rowid DESC LIMIT 1))
    )) AS body
    FROM local_models m JOIN downloads d ON d.id=m.id JOIN files f ON f.model_id=m.id
),
chat AS (
    SELECT json_patch(l.body, json_object(
        'file', c.entry_file, 'sha256', c.entry_sha256,
        'source_file', CASE WHEN c.file_count=1 THEN json_extract(l.parts,'$[0].source_file') END,
        'shards', json(CASE WHEN c.file_count>1 THEN l.parts END),
        'architecture', c.architecture, 'quantization', c.quantization,
        'disk_backed_weight_bytes', c.disk_backed_weight_bytes,
        'quantized_kv_cache_recommended_through_gb', c.quantized_kv_cache_recommended_through_gb,
        'disable_thinking', json(CASE WHEN c.disable_thinking THEN 'true' ELSE 'false' END),
        'abliterated', json(CASE WHEN c.abliterated THEN 'true' END),
        'capabilities', json((SELECT json_group_array(label) FROM (
            SELECT CASE c.tool_mode WHEN 'native' THEN 'Native tools' ELSE 'Emulated tools' END AS label
            UNION ALL SELECT upper(substr(value,1,1)) || substr(value,2) FROM json_each(c.capabilities)
        ))),
        'reasoning_options', json(c.reasoning_options),
        'runtime_verified', json(CASE c.runtime_verified WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
        'capability_tests', json(CASE WHEN t.model_id IS NOT NULL THEN json_object(
            'reasoning_control', json(CASE t.reasoning_control WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
            'structured_output', json(CASE t.structured_output WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
            'tool_selection', json(CASE t.tool_selection WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
            'tool_arguments', json(CASE t.tool_arguments WHEN 1 THEN 'true' WHEN 0 THEN 'false' END),
            'tool_result', json(CASE t.tool_result WHEN 1 THEN 'true' WHEN 0 THEN 'false' END)
        ) END),
        'hardware_verifications', json(h.runs),
        'benchmark_score', json((SELECT json_object('points',cast(score AS INTEGER),'configuration',configuration,
            'source_url',source_url) FROM benchmark_scores WHERE model_id=c.id AND benchmark='intelligence_index')),
        'model_specs', json_object(
            'version', c.version, 'edition', c.edition, 'parameters_b', c.parameters_b,
            'active_parameters_b', c.active_parameters_b,
            'hugging_face_downloads', json(CASE WHEN c.repository_downloads IS NOT NULL
                THEN json_object('all_time',c.repository_downloads,'as_of',c.downloads_as_of) END),
            'catalog_score', json(CASE WHEN ranking.model_id IS NOT NULL THEN json_object(
                'points', ranking.points, 'source', ranking.source, 'configuration', ranking.configuration,
                'as_of', ranking.as_of, 'source_url', ranking.source_url) END),
            'base_eci', json((SELECT body FROM scores WHERE model_id=c.id AND benchmark='base_eci')),
            'artificial_analysis', json((SELECT body FROM scores WHERE model_id=c.id AND benchmark='artificial_analysis')),
            'kingy', json(k.body)
        )
    )) AS body
    FROM local l JOIN chat_downloads c ON c.id=l.id
    LEFT JOIN catalog_scores ranking ON ranking.model_id=l.id
    LEFT JOIN capability_tests t ON t.model_id=l.id
    LEFT JOIN hardware h ON h.model_id=l.id
    LEFT JOIN kingy k ON k.model_id=l.id
    ORDER BY l.position
),
decisions AS (
    SELECT json_patch(l.body, json_object(
        'files', json(l.parts), 'engine', nullif(d.engine,'ollaya'),
        'entry_file', CASE WHEN d.engine<>'ollaya' THEN json_extract(l.parts,'$[0].file') END,
        'engine_revision', d.engine_revision, 'source_revision', d.source_revision,
        'compiler_sha256', d.compiler_sha256, 'typed_mapping_revision', d.typed_mapping_revision,
        'max_prompt_tokens', d.max_prompt_tokens, 'memory_basis', d.memory_basis,
        'qualification', d.qualification
    )) AS body
    FROM local l JOIN decision_models d ON d.model_id=l.id ORDER BY l.position
),
variants AS (
    SELECT rowid AS position, model_id, tag, json_patch('{}', json_object(
        'tag',tag,'download_sizes',json(download_sizes),'context_window',context_window,
        'inputs',json(inputs),'format',format
    )) AS body FROM ollama_variants ORDER BY rowid
),
listings AS (
    SELECT json_patch('{}',json_object(
        'id',id,'name',name,'family',family,'description',description,'capabilities',json(capabilities),
        'reasoning_options',json(reasoning_options),'release_date',release_date,
        'release_date_source_url',release_date_source_url,'release_date_basis',release_date_basis,
        'weights_url',weights_url,'weight_variants',json(weight_variants),'variants_source_url',variants_source_url,
        'reference_variant',json((SELECT body FROM variants WHERE model_id=o.id AND tag=o.reference_tag)),
        'variants',json(CASE WHEN variants_source_url IS NOT NULL THEN
            (SELECT json_group_array(json(body)) FROM (SELECT body FROM variants WHERE model_id=o.id ORDER BY position)) END)
    )) AS body FROM ollama_listings o ORDER BY rowid
)
SELECT json_object(
    'schema_version', 1, 'catalog_version', catalog_version, 'generated_at', generated_at,
    'verification_contract', (SELECT description FROM verification_contracts WHERE id='provider_chat'),
    'providers', json((SELECT json_group_array(json_object(
        'id',p.id,'adapter',p.adapter,'models',json((SELECT json_group_array(json_object(
            'id',model_id,'display_name',display_name,'verified_at',verified_at,
            'capabilities',json_object('text',json(CASE text WHEN 1 THEN 'true' ELSE 'false' END),
                                       'tools',json(CASE tools WHEN 1 THEN 'true' ELSE 'false' END))
        )) FROM (SELECT * FROM provider_verifications WHERE provider_id=p.id AND contract_id='provider_chat' ORDER BY rowid)))
    )) FROM (SELECT * FROM providers WHERE adapter IS NOT NULL ORDER BY rowid) p)),
    'model_info', json_object(
        'source', metadata_source, 'imported_at', imported_at, 'currency', currency, 'unit', price_unit,
        'providers', json((SELECT json_group_object(p.id,json_patch('{}',json_object(
            'source',p.source_url,'models',json((SELECT json_group_object(id,json(body)) FROM (SELECT * FROM remote WHERE provider_id=p.id ORDER BY position)))
        ))) FROM (SELECT * FROM providers WHERE kind='inference' ORDER BY rowid) p))
    ),
    'reviewed_openai', json((SELECT json_object(
        'schemaVersion',1,'revision',revision,'reviewedAt',reviewed_at,
        'models',json((SELECT json_group_object(model_id,json(body)) FROM profiles))
    ) FROM review_sets WHERE provider_id='openai')),
    'remote_decision', json((SELECT json_group_object(p.id,json_set(r.body,'$.provider_name',p.name,
        '$.limit.input',json_extract(r.body,'$.limit.input'))) FROM providers p JOIN remote r ON p.id=r.provider_id
        WHERE p.kind='decision')),
    'local_chat', json_object('models',json((SELECT json_group_array(json(body)) FROM chat))),
    'local_decision', json_object('models',json((SELECT json_group_array(json(body)) FROM decisions))),
    'ollama_local', json_object('source',ollama_source,'models',json((SELECT json_group_array(json(body)) FROM listings)))
) AS catalog FROM catalog
