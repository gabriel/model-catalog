-- Project the authenticated catalog into the two native decoders. Keep the
-- single and split inventories separate until all artifact paths are checked.
WITH pins AS (
    SELECT p.key AS position, json_type(p.value,'$.shards') IS NOT NULL AS split,
           CASE ?2 WHEN 'fritz' THEN p.value ELSE
             json_set((SELECT json_group_object(f.value, json(p.value -> f.value))
                       FROM json_each(?3) f WHERE p.value -> f.value IS NOT NULL),
                      '$.context', json_extract(p.value,'$.limit.context')) END AS pin
    FROM json_each(?1,'$.local_chat.models') p
    WHERE ?2='fritz' OR (
        json_extract(p.value,'$.category')='llm'
        AND json_extract(p.value,'$.ollama_tag') IS NULL
        AND json_extract(p.value,'$.status') IS NOT 'unavailable'
        AND json_extract(p.value,'$.runtime_verified') IS NOT 0)
    ORDER BY p.key
), inventory AS (
    SELECT json_object(
        'models', json_group_array(json(pin)) FILTER (WHERE NOT split),
        'split_models', json_group_array(json(pin)) FILTER (WHERE split)
    ) AS body FROM pins
)
SELECT json_set(CASE ?2 WHEN 'fritz' THEN json_set(?1,'$.local_chat',json(body)) ELSE
                json_set(body,'$.checkpoints',json((SELECT json_group_array(json(pin))
                    FROM (SELECT pin FROM checkpoint_inventory ORDER BY id)))) END,
                '$.native_schema',1,'$.native_feed',?2,'$.catalog_version',catalog_version)
FROM inventory, catalog WHERE schema_version=2 AND catalog_version>0
