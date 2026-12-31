import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export const database = join(root, 'Sources/ModelCatalog/catalog-v2.sqlite');
const data = join(root, 'catalog/data');
const schema = join(root, 'catalog/schema.sql');
const projection = join(root, 'Sources/ModelCatalog/v1.sql');

function check(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid catalog database');
  if (!db.prepare('SELECT * FROM catalog').get()) throw new Error('Missing catalog version');
  const reject = (sql, message) => {
    const row = db.prepare(sql).get();
    if (row) throw new Error(message + ': ' + JSON.stringify(row));
  };
  reject(`SELECT l.id FROM local_models l LEFT JOIN downloads d ON d.id=l.id
          LEFT JOIN chat_models c ON c.model_id=l.id LEFT JOIN decision_models m ON m.model_id=l.id
          WHERE d.id IS NULL OR (c.model_id IS NOT NULL) <> (l.task='chat')
             OR (m.model_id IS NOT NULL) <> (l.task='decision')
             OR c.disk_backed_weight_bytes >= d.size_bytes
             OR d.file_count <> (SELECT max(ordinal) FROM artifacts WHERE model_id=l.id)`,
    'Missing model details, noncontiguous artifacts or invalid disk-backed size');
  const segment = value => /^[a-z0-9_-][a-z0-9._-]{0,254}$/i.test(value);
  reject(`SELECT c.id FROM checkpoints c JOIN local_models l ON c.id=l.id`, 'Duplicate model ID');
  for (const { id, repository } of db.prepare('SELECT * FROM checkpoints').iterate()) {
    const repo = repository.split('/');
    const parts = db.prepare('SELECT * FROM checkpoint_files WHERE model_id=? ORDER BY ordinal').all(id);
    const files = parts.map(part => part.file);
    const weights = files.filter(name => name.endsWith('.safetensors'));
    const filename = i => 'model-' + String(i + 1).padStart(5, '0') + '-of-' +
      String(weights.length).padStart(5, '0') + '.safetensors';
    if (!segment(id) || repo.length !== 2 || !repo.every(segment)
        || parts.some(({ ordinal, file }, i) => ordinal !== i + 1 || !segment(file) ||
          !(file.endsWith('.json') || file.endsWith('.safetensors')))
        || !['config.json', 'tokenizer.json', 'tokenizer_config.json'].every(name => files.includes(name))
        || !weights.length || files[0] !== weights[0]
        || (weights.length === 1 ? weights[0] !== 'model.safetensors'
          : !files.includes('model.safetensors.index.json') || weights.some((name, i) => name !== filename(i)))) {
      throw new Error('Invalid checkpoint or incomplete weight set for ' + id);
    }
  }
  for (const file of db.prepare(`SELECT a.*, d.source, d.repository, d.file_count, d.entry_file
        FROM artifacts a JOIN downloads d ON d.id=a.model_id`).iterate()) {
    const { model_id, source, filename, repository, url, source_path } = file;
    if (source === 'direct') {
      if (!url || !/^https:\/\/(huggingface\.co\/|ollaya\.dev\/blobs\/)/.test(url)) {
        throw new Error('Unsupported artifact origin for ' + model_id);
      }
      continue;
    }
    const repo = repository.split('/');
    if (url || repo.length !== 2 || !repo.every(segment) || !filename.endsWith('.gguf')
      || (source_path !== null && (!source_path.split('/').every(segment) || !source_path.endsWith('.gguf')))) {
      throw new Error('Invalid GGUF source for ' + model_id);
    }
    const split = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/;
    const part = split.exec(filename);
    if (part || file.file_count > 1) {
      if (!part || source !== 'hugging_face' || part[1] !== split.exec(file.entry_file)?.[1]
        || Number(part[2]) !== file.ordinal || Number(part[3]) !== file.file_count
        || source_path?.split('/').at(-1) !== filename) throw new Error('Incomplete split GGUF ' + model_id);
    }
  }
  reject(`SELECT p.provider_id,p.model_id FROM request_profiles p
          WHERE p.default_speed NOT IN (SELECT value FROM json_each(p.speeds))
             OR (p.default_reasoning IS NOT NULL AND p.default_reasoning NOT IN (SELECT value FROM json_each(p.reasoning_efforts)))`,
    'Unknown request default');
  reject(`SELECT m.provider_id, m.id FROM remote_models m JOIN providers p ON p.id=m.provider_id
          LEFT JOIN request_profiles r ON r.provider_id=m.provider_id AND r.model_id=m.id
          WHERE p.kind='discovery' AND (m.catalog_only=0 OR r.model_id IS NOT NULL
             OR m.api_method IS NOT NULL OR m.access IS NOT NULL)`, 'Invalid discovery route');
  reject(`SELECT v.provider_id,v.model_id FROM provider_verifications v
          JOIN providers p ON p.id=v.provider_id WHERE p.adapter IS NULL`, 'Missing verified adapter');
  reject(`SELECT model_id FROM benchmark_scores WHERE benchmark='artificial_analysis'
          AND (score NOT BETWEEN 0 AND 100 OR nullif(trim(slug),'') IS NULL OR slug GLOB '*[^a-z0-9-]*'
               OR trim(configuration)='' OR as_of IS NULL OR date(as_of) IS NOT as_of)`,
    'Invalid Artificial Analysis score or source');
  reject(`SELECT model_id FROM catalog_scores WHERE source_url NOT LIKE 'https://%' OR trim(source)=''`,
    'Invalid catalog score attribution');
  reject(`SELECT slug FROM benchmark_scores WHERE benchmark='artificial_analysis'
          GROUP BY slug HAVING count(DISTINCT configuration)>1 OR count(DISTINCT score)>1`,
    'Conflicting Artificial Analysis results for the same base model');
  reject(`SELECT r.model_id FROM chat_test_results r
          WHERE json(r.file_sha256s) <> (SELECT json_group_array(sha256) FROM
            (SELECT sha256 FROM artifacts WHERE model_id=r.model_id ORDER BY ordinal))`,
    'Chat test must identify every file in order');
  reject(`SELECT r.model_id FROM chat_test_results r
          JOIN chat_test_runs b ON b.id=r.run_id JOIN chat_tests t ON t.id=b.test_id
          JOIN test_machines m ON m.id=b.machine_id JOIN local_models l ON l.id=r.model_id
          WHERE (r.status IN ('pass','mismatch') AND (r.status='pass') <> (r.answer=t.expected))
             OR (r.load_method='file' AND b.import_catalog_version IS NULL)
             OR (r.load_method='catalog' AND l.source <> 'hugging_face')
             OR r.output_tokens > t.max_tokens OR r.start_available_bytes > m.memory_bytes
             OR r.context_tokens > l.context_tokens`, 'Invalid chat test outcome or measurement');
  reject(`SELECT e.model_id FROM chat_test_exclusions e
          JOIN chat_test_runs b ON b.id=e.run_id JOIN test_machines m ON m.id=b.machine_id
          JOIN chat_downloads d ON d.id=e.model_id LEFT JOIN chat_test_results r USING(run_id,model_id)
          WHERE b.import_catalog_version IS NULL OR d.file_count <> 1 OR d.source <> 'ollama'
             OR d.entry_sha256 <> e.entry_sha256 OR d.size_bytes <= m.memory_bytes
             OR coalesce(d.disk_backed_weight_bytes,0) > 0 OR r.model_id IS NOT NULL`,
    'Invalid chat test exclusion');
  reject(`SELECT h.model_id FROM hardware_measurements h JOIN test_machines m ON m.id=h.machine_id
          WHERE h.chip <> m.chip OR h.memory_gb * 1073741824 <> m.memory_bytes`,
    'Hardware measurement does not match the machine');
  for (const [table, key] of [['runtime_checks', 'weights_sha256'], ['capability_tests', 'weights_sha256'],
    ['hardware_measurements', 'weights_sha256'], ['evaluations', 'entry_sha256'], ['benchmark_runs', 'file_sha256']]) {
    reject(`SELECT t.model_id FROM ${table} t JOIN artifacts a ON a.model_id=t.model_id AND a.ordinal=1
            WHERE t.${key} <> a.sha256`, 'Result must identify the tested entry file in ' + table);
  }
}

function bind(value) {
  if (typeof value === 'boolean') return Number(value);
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
    throw new Error('Number outside safe range');
  }
  return value;
}

function populate(db, directory) {
  db.exec('PRAGMA page_size=4096; PRAGMA foreign_keys=ON; BEGIN');
  db.exec(readFileSync(schema, 'utf8'));
  const files = new Set(readdirSync(directory).filter(file => file.endsWith('.jsonl')));
  for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY rowid").all()) {
    const file = name + '.jsonl';
    if (!files.delete(file)) throw new Error('Missing ' + file);
    const fields = new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(name).map(row => row.name));
    const statements = new Map();
    const lines = readFileSync(join(directory, file), 'utf8').trimEnd();
    if (!lines) continue;
    for (const [index, line] of lines.split('\n').entries()) {
      try {
        const record = JSON.parse(line);
        const keys = Object.keys(record);
        for (const key of keys) if (!fields.has(key)) throw new Error('Unknown field ' + key);
        const columns = keys.join(',');
        if (!statements.has(columns)) {
          statements.set(columns, db.prepare(`INSERT INTO ${name} (${columns}) VALUES (${keys.map(() => '?')})`));
        }
        statements.get(columns).run(...keys.map(key =>
          key === 'interleaved' ? JSON.stringify(record[key]) : bind(record[key])));
      } catch (error) {
        throw new Error(`${file}:${index + 1}: ${error.message}`, { cause: error });
      }
    }
  }
  if (files.size) throw new Error('Unexpected catalog files: ' + [...files]);
  check(db);
  db.exec('COMMIT');
}

function v1(db) {
  return db.prepare(readFileSync(projection, 'utf8')).get().catalog;
}

export function readV1() {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return JSON.parse(v1(db));
  } finally {
    db.close();
  }
}

// Never modify the bundled file in place. Hosts can continue reading an
// existing snapshot while a new, fully validated database is assembled.
export function compile(directory = data, output = database, verify = false) {
  const temp = mkdtempSync(join(dirname(output), '.catalog-'));
  const file = join(temp, 'catalog.sqlite');
  try {
    const db = new DatabaseSync(file);
    try {
      populate(db, directory);
    } finally {
      db.close();
    }
    if (verify) {
      if (!readFileSync(file).equals(readFileSync(output))) {
        throw new Error('Stale SQLite snapshot. Run npm run build:catalog with the Node version in mise.toml.');
      }
    } else {
      renameSync(file, output);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, directory, output] = process.argv.slice(2);
  if (mode === '--export-v1') {
    const db = new DatabaseSync(':memory:');
    try {
      populate(db, directory ?? data);
      process.stdout.write(v1(db));
    } finally {
      db.close();
    }
  } else if (mode === '--check' || mode === '--build') {
    compile(directory, output, mode === '--check');
  } else {
    throw new Error('Expected --build, --check or --export-v1');
  }
}
