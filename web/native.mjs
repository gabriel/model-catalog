import v1 from '../native-v1.json' with { type: 'json' };

// This policy belongs to the first updating clients. It never limits the
// records stored in the database, displayed on the sites or offered in v2.
export const eligibleSQL = `
    WITH compatible AS (
      SELECT model_id, quantization,
             CASE WHEN quantization GLOB 'UD-*' THEN substr(quantization,4) ELSE quantization END AS base
      FROM chat_models
      WHERE architecture IN (SELECT value FROM json_each($policy,'$.architectures'))
    )
    SELECT l.id, l.task, d.file_count, coalesce(card.hancho, 0) AS hancho
    FROM local_models l JOIN downloads d ON d.id=l.id
    LEFT JOIN compatible c ON c.model_id=l.id
    LEFT JOIN decision_models m ON m.model_id=l.id
    LEFT JOIN cards card ON card.kind='pin' AND card.id=l.id
    WHERE l.id NOT IN (SELECT value FROM json_each($policy,'$.excluded_model_ids'))
      AND (m.engine IN ('ollaya','bosun','pplx')
        OR (d.file_count IN (1,2) AND c.base IN (SELECT value FROM json_each($policy,'$.quantizations')))
        OR (d.file_count=2 AND c.quantization IN (SELECT value FROM json_each($policy,'$.split_quantizations'))))
    ORDER BY l.rowid`;

export function nativeFeeds(db, catalog, chat, formats = v1, sql = eligibleSQL) {
  const eligible = db.all(sql, { $policy: JSON.stringify(formats) });
  const byId = models => new Map(models.map(pin => [pin.id, pin]));
  const pins = byId([...catalog.local_chat.models, ...catalog.local_decision.models]);
  const ggufs = byId(chat);
  const local = { ...catalog.local_chat, models: [], split_models: [] };
  const decisions = { ...catalog.local_decision, models: [] };
  const hancho = { native_schema: 1, native_feed: 'hancho', catalog_version: catalog.catalog_version,
    models: [], split_models: [] };
  for (const row of eligible) {
    const group = row.task === 'decision' ? decisions : local;
    const key = row.task === 'chat' && row.file_count === 2 ? 'split_models' : 'models';
    group[key].push(pins.get(row.id));
    if (row.hancho) hancho[key].push(ggufs.get(row.id));
  }
  const fritz = { ...catalog, native_schema: 1, native_feed: 'fritz', local_chat: local, local_decision: decisions };
  return { fritz, hancho };
}
