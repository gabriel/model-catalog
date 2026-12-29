-- A per-snapshot, in-memory index for the two websites. Only presentation
-- labels (names, tags, parsed quantization and search text) come from the
-- renderer. Membership, availability, prices and evidence come from main.
CREATE TEMP TABLE cards AS
WITH
labels AS MATERIALIZED (
    SELECT key AS n, value ->> 'kind' AS kind, value ->> 'id' AS id,
           value ->> 'provider' AS provider_id, value ->> 'providerLabel' AS provider,
           value ->> 'model' AS model, value ->> 'creator' AS creator,
           value ->> 'family' AS family, value ->> 'type' AS type,
           value ->> 'search' AS search, value -> 'tags' AS tags,
           value ->> 'tagLabel' AS tag_label, value ->> 'version' AS version,
           value ->> 'size' AS size, value ->> 'active' AS active,
           value ->> 'quant' AS quant, value ->> 'grade' AS grade,
           value ->> 'firstBytes' AS first_bytes, value ->> 'lastBytes' AS last_bytes,
           value ->> 'window' AS window
    FROM json_each(?)
),
-- Fritz shows either an installable pin or its Ollama library entry.
pins AS MATERIALIZED (
    SELECT d.*, c.abliterated, c.disk_backed_weight_bytes, m.engine, r.verified,
           h.all_time, coalesce(d.ollama_library_id, CASE WHEN d.ollama_tag IS NOT NULL
               THEN substr(d.repository, instr(d.repository, '/') + 1) END) AS library_id
    FROM downloads d
    LEFT JOIN chat_models c ON c.model_id=d.id
    LEFT JOIN decision_models m ON m.model_id=d.id
    LEFT JOIN runtime_checks r ON r.model_id=d.id
    LEFT JOIN repository_downloads h ON d.source='hugging_face' AND h.repository=d.repository
    WHERE coalesce(d.status, '') NOT IN ('deprecated','discontinued','retired','unavailable')
),
trials AS (
    SELECT model_id, (SELECT count(DISTINCT value) FROM json_each(passed)
                       WHERE value IN ('handoff', 'revision', 'departure')) AS checks
    FROM evaluations WHERE suite='2026-12-14'
),
ordered_runs AS (
    SELECT b.model_id, b.score, b.file_sha256 IS NOT NULL AS exact,
           row_number() OVER (PARTITION BY b.model_id ORDER BY b.score) AS position,
           count(*) OVER (PARTITION BY b.model_id) AS total
    FROM benchmark_runs b JOIN pins p ON p.id=b.model_id
    WHERE b.benchmark='kingy' AND b.edition GLOB 'v2-js0.3-*'
      AND (b.file_sha256 IS NULL OR b.file_sha256=p.entry_sha256)
),
-- Compute the median without requiring SQLite's optional percentile extension.
kingy AS (
    SELECT model_id, avg(score) FILTER (WHERE position IN ((total+1)/2,(total+2)/2)) AS measured,
           min(exact) AS exact
    FROM ordered_runs GROUP BY model_id
),
visible AS (
    SELECT l.*, CASE WHEN l.kind='remote' THEN 'remote' ELSE 'local' END AS area,
           coalesce(p.task='chat' AND p.source='hugging_face' AND p.verified IS NOT 0, 0) AS hancho,
           coalesce(p.archived, 0) AS archived, coalesce(p.abliterated, 0) AS abliterated,
           coalesce(p.task='chat' OR p.engine IN ('bosun','pplx'), 0) AS metal,
           (l.kind='library' OR p.ollama_tag IS NOT NULL) AS ollama,
           p.memory_gb AS recommended, p.all_time AS popularity, p.verified,
           coalesce(p.release_date, o.release_date, r.release_date) AS released,
           coalesce(p.context_tokens, p.input_tokens, l.window, nullif(r.context_tokens,0), r.input_tokens) AS context,
           coalesce(p.size_bytes, l.first_bytes) AS bytes,
           max(0, p.size_bytes - coalesce(p.disk_backed_weight_bytes,0)) / 1073741824.0 AS resident,
           CASE WHEN p.kv_tokens <= coalesce(p.context_tokens,p.input_tokens)
                THEN p.kv_standard_bytes / 1073741824.0 ELSE 0 END AS kv,
           coalesce(price.input,audio.input) AS input, coalesce(price.output,audio.output) AS output,
           price.cache_read, t.checks, k.measured, k.exact, e.score AS eci, a.score AS intelligence
    FROM labels l
    LEFT JOIN pins p ON l.kind='pin' AND p.id=l.id
    LEFT JOIN ollama_listings o ON o.id=CASE WHEN l.kind='library' THEN l.id ELSE p.library_id END
    LEFT JOIN remote_models r ON r.provider_id=l.provider_id AND r.id=l.id
    LEFT JOIN request_profiles u ON u.provider_id=r.provider_id AND u.model_id=r.id
    LEFT JOIN prices price ON price.provider_id=r.provider_id AND price.model_id=r.id AND price.kind='base'
    LEFT JOIN prices audio ON audio.provider_id=r.provider_id AND audio.model_id=r.id AND audio.kind='audio'
    LEFT JOIN trials t ON t.model_id=p.id AND p.task='chat'
    LEFT JOIN kingy k ON k.model_id=p.id
    LEFT JOIN benchmark_scores e ON e.model_id=p.id AND e.benchmark='base_eci'
    LEFT JOIN benchmark_scores a ON a.model_id=p.id AND a.benchmark='artificial_analysis' AND a.score BETWEEN 0 AND 100
    WHERE p.id IS NOT NULL
       OR (l.kind='library' AND o.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pins WHERE library_id=o.id))
       OR (l.kind='remote' AND r.unlisted=0 AND r.access IS NOT 'restricted'
           AND coalesce(r.status,'') NOT IN ('deprecated','discontinued','retired','unavailable')
           AND coalesce(u.status,'') NOT IN ('deprecated','discontinued','retired','unavailable'))
),
baselines AS (
    SELECT *, coalesce(resident+kv, last_bytes/1073741824.0) AS memory,
           CASE WHEN measured IS NOT NULL THEN measured
                WHEN eci IS NOT NULL THEN min(100,max(0,eci-60))
                WHEN size>0 THEN min(70,max(25,50+5*log2(size/4.0)))
                ELSE 50 END AS baseline
    FROM visible
)
SELECT *,
       CASE WHEN area!='local' OR type!='LLM' THEN NULL
            WHEN intelligence IS NOT NULL THEN intelligence
            WHEN exact THEN round(measured,1)
            ELSE round(CASE WHEN checks IS NULL THEN baseline ELSE 0.7*baseline+10*checks END,
                       measured IS NOT NULL) END AS score
FROM baselines;
