import fields from '../Sources/ModelCatalogUpdates/chat-fields.json' with { type: 'json' };
import { describe, discoveryRow, labels, renderPage } from './pages.mjs';
import formats from '../native-v1.json' with { type: 'json' };
import { eligibleSQL, nativeFeeds } from './native.mjs';
import { headings, parameters, queryCards, querySQL } from './query.mjs';
import { generatedFiles } from '../worker/snapshot.mjs';

// serde_json emits object keys in order. The Worker must produce exactly the
// native reader's representation, including the order inside nested objects.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export function openSite(db, sql, hash) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;');
  const [{ catalog_version: version }] = db.all('SELECT catalog_version FROM catalog WHERE schema_version=2');
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('Invalid SQLite release');
  const catalog = JSON.parse(db.all(sql.projection)[0].catalog);
  if (catalog.catalog_version !== version) throw new Error('Wrong projection version');
  // CI derives the labels once. A published query never depends on the
  // presentation code that happened to ship with the serving Worker.
  const rows = sql.labels ? null : describe(catalog);
  if (rows && db.all("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_test_results'").length) {
    const pins = new Map(rows.filter(row => row.kind === 'pin').map(row => [row.id, row]));
    const checks = db.all(`SELECT r.model_id, r.run_id, r.load_method, r.status, r.tested_at, b.machine_id, b.test_id, m.chip, m.memory_bytes
      FROM chat_test_results r JOIN chat_test_runs b ON b.id=r.run_id JOIN test_machines m ON m.id=b.machine_id
      UNION ALL
      SELECT e.model_id, e.run_id, 'file', e.reason, NULL, b.machine_id, b.test_id, m.chip, m.memory_bytes
      FROM chat_test_exclusions e JOIN chat_test_runs b ON b.id=e.run_id JOIN test_machines m ON m.id=b.machine_id
      ORDER BY tested_at DESC`);
    for (const check of checks) {
      const pin = pins.get(check.model_id);
      (pin.chatChecks ??= []).push(check);
    }
  }
  if (rows) {
    // Discovery routes live in v2. The legacy app projection stays bounded.
    const discovery = db.all(`SELECT r.rowid AS route, r.provider_id AS provider, p.name AS providerLabel,
        r.id, r.name, r.description, r.type, r.canonical_model_id, r.reasoning, r.tool_call,
        r.structured_output, r.attachment, r.input_modalities, r.output_modalities, r.output_tokens,
        r.cost_source_url
      FROM remote_models r JOIN providers p ON p.id=r.provider_id WHERE p.kind='discovery' ORDER BY r.rowid`);
    // Some directories use an existing display name (e.g. Amazon Bedrock).
    // Keep the provider selector unambiguous even for identical model IDs.
    const owners = new Map(rows.filter(r => r.provider).map(r => [r.providerLabel, r.provider]));
    for (const record of discovery) {
      const row = discoveryRow(record);
      const owner = owners.get(row.providerLabel);
      if (owner && owner !== row.provider) {
        row.providerLabel = `${row.providerLabel} (${row.provider})`;
        row.providerAlias = row.providerLabel;
      }
      owners.set(row.providerLabel, row.provider);
      rows.push(row);
    }
  }
  const entries = sql.labels ?? rows.map(labels);
  db.run(sql.index, [JSON.stringify(entries)]);
  db.exec('CREATE UNIQUE INDEX temp.card_key ON cards(n); CREATE INDEX temp.card_location ON cards(area,archived,hancho); PRAGMA query_only=ON;');
  const cards = (area, hancho) => db.all(`SELECT * FROM cards WHERE area=? AND (?=0 OR hancho)
    ORDER BY ${area === 'local' ? 'score' : 'released'} DESC NULLS LAST, model, n`, [area, Number(hancho)]);
  const options = (area, hancho) => {
    const args = [area, Number(hancho)];
    const where = 'WHERE area=? AND (?=0 OR hancho)';
    const choices = select => db.all(select, args);
    const capabilities = choices(`SELECT DISTINCT tag.value AS tag FROM cards, json_each(cards.tags) tag
      ${where} ORDER BY tag COLLATE NOCASE`).map(r => r.tag);
    if (area === 'local') {
      const families = choices(`SELECT family, min(creator) AS label FROM cards ${where}
        GROUP BY family ORDER BY family`).map(r => [r.family, r.label]);
      return { capabilities, families };
    }
    const creators = choices(`SELECT DISTINCT creator FROM cards ${where} ORDER BY creator COLLATE NOCASE`).map(r => r.creator);
    const providers = choices(`SELECT DISTINCT provider FROM cards ${where} ORDER BY provider COLLATE NOCASE`).map(r => r.provider);
    const types = choices(`SELECT DISTINCT type FROM cards ${where} ORDER BY type COLLATE NOCASE`).map(r => r.type);
    return { capabilities, creators, providers, types };
  };

  const site = {
    version, hash, rows, catalog, cards, options,
    plan: () => JSON.stringify({
      database: hash, projection: sql.projection, index: sql.index, labels: entries,
      query: querySQL, headings, eligible: eligibleSQL, formats, fields,
    }),
    query: params => queryCards(db, params, sql.query, sql.headings),
    initial(area, hancho) {
      const result = site.query(parameters(hancho ? 'hancho' : 'fritz', {
        area, column: area === 'local' ? 'Score' : 'Released', direction: -1,
        source: area === 'local' && !hancho ? 'Local' : '',
      }));
      return result.rows.map(([n]) => n).join(',');
    },
    page: (hancho, assets) => renderPage(site, hancho, assets),
    close: () => db.close(),
    // Resolve the exact set and order from the pinned release, without
    // exposing provider metadata to the native local-only reader.
    chat() {
      const pins = new Map(catalog.local_chat.models.map(pin => [pin.id, pin]));
      return db.all('SELECT id FROM cards WHERE hancho ORDER BY n').map(({ id }) => {
        const model = pins.get(id);
        const pin = { context: model.limit.context };
        for (const field of sql.fields ?? fields) if (Object.hasOwn(model, field)) pin[field] = model[field];
        return canonical(pin);
      });
    },
    hanchoFeed(chat) {
      const byId = new Map(chat.map(model => [model.id, model]));
      return db.all('SELECT id FROM cards WHERE hancho ORDER BY recommended, bytes, n').map(({ id }) => {
        const model = byId.get(id);
        return { ...model, bytes: model.size, memory: model.memory_gb, tokens: model.context };
      });
    },
    native: (chat = site.chat(), policy = sql.formats) => nativeFeeds(db, catalog, chat, policy, sql.eligible),
    renderFile(file, assets, chat, feeds) {
      switch (file) {
        case 'fritz.html': return site.page(false, assets);
        case 'hancho.html': return site.page(true, assets);
        case 'supported-models.json': return JSON.stringify(catalog, null, 2) + '\n';
        case 'models.json': return JSON.stringify(site.hanchoFeed(chat ?? site.chat()), null, 2) + '\n';
        case 'fritz-v1.json':
        case 'hancho-v1.json': {
          const native = feeds ?? site.native(chat);
          return JSON.stringify(file === 'fritz-v1.json' ? native.fritz : native.hancho) + '\n';
        }
        default: throw new Error('Unknown catalog output');
      }
    },
    render(assets, chat = site.chat(), pages) {
      const feeds = site.native(chat);
      return Object.fromEntries(generatedFiles.map(file => [file, pages?.[file] ?? site.renderFile(file, assets, chat, feeds)]));
    },
  };
  return site;
}
