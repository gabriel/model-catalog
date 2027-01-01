import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { compile, database } from '../scripts/database.mjs';
import { readBundle } from '../scripts/bundle.mjs';
import { databaseFile } from '../worker/snapshot.mjs';

const bundle = readBundle();
const legacy = JSON.parse(bundle['supported-models.json']);

test('the bundled, downloadable and backwards-compatible snapshots represent one release', t => {
  const db = new DatabaseSync(database, { readOnly: true });
  t.after(() => db.close());
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  assert.deepEqual(bundle[databaseFile], readFileSync(database));
  for (const site of ['fritz', 'hancho']) {
    assert.match(bundle[site + '.html'], /href="\/catalog\/v2.sqlite" download="catalog-v2.sqlite"/);
  }
  assert.equal(get('PRAGMA application_id').application_id, 0x4d434154);
  assert.equal(get('PRAGMA user_version').user_version, 2);
  assert.equal(get('PRAGMA integrity_check').integrity_check, 'ok');
  assert.equal(get('PRAGMA foreign_key_check'), undefined);
  assert.equal(get('SELECT catalog_version FROM catalog WHERE schema_version=2').catalog_version, legacy.catalog_version);
  assert.throws(() => db.exec('DELETE FROM catalog'), /readonly/);
  assert.equal(legacy.schema_version, 1);
  assert.doesNotMatch(JSON.stringify(legacy), /"minimum_\w+_(?:version|runtime)"/);
  assert.doesNotMatch(legacy.verification_contract, /REL|Fritz|Hancho/i);
  assert.match(legacy.verification_contract, /generation.*tool-call.*adapter/);
  assert.equal(get('SELECT count(*) AS n FROM provider_verifications').n,
    legacy.providers.reduce((n, p) => n + p.models.length, 0));
  const discovered = db.prepare("SELECT id, adapter FROM providers WHERE kind='discovery'").all();
  for (const { id, adapter } of discovered) {
    assert.equal(adapter, null);
    assert.ok(!Object.hasOwn(legacy.model_info.providers, id));
    assert.ok(!legacy.providers.some(p => p.id === id));
  }
  const routes = get(`SELECT count(*) AS n FROM remote_models m JOIN providers p ON m.provider_id=p.id
    WHERE p.kind='discovery' AND m.catalog_only=1`).n;
  assert.ok(discovered.some(p => p.id === 'river'));
  assert.ok(discovered.some(p => p.id === 'mistral'));
  assert.equal(get('SELECT count(*) AS n FROM remote_models').n, routes + Object.keys(legacy.remote_decision).length
    + Object.values(legacy.model_info.providers).reduce((n, p) => n + Object.keys(p.models).length, 0));
  assert.equal(get('SELECT count(*) AS n FROM request_profiles').n, Object.keys(legacy.reviewed_openai.models).length);
  assert.equal(get('SELECT count(*) AS n FROM ollama_listings').n, legacy.ollama_local.models.length);
  assert.equal(get("SELECT input FROM prices WHERE provider_id='openai' AND model_id='gpt-6-luna' AND kind='base'").input, 0.1);
  assert.equal(get("SELECT threshold_tokens FROM prices WHERE provider_id='openai' AND model_id='gpt-5.4' AND kind='context'").threshold_tokens, 272000);
  assert.equal(get("SELECT output FROM prices WHERE provider_id='jev' AND model_id='jev-latest'").output, 0);
  assert.equal(get("SELECT default_reasoning FROM request_profiles WHERE provider_id='openai' AND model_id='gpt-4.1'").default_reasoning, null);
  assert.equal(get(`SELECT count(*) AS n FROM hardware_measurements WHERE harness='Hancho'
                   AND model_id='qwen4-35b-a3b-iq3_xxs' AND verified_at='2026-12-25'`).n, 2);
});

test('direct discovery prices retain model and rate sources, context tiers and unbilled output', t => {
  const db = new DatabaseSync(database, { readOnly: true });
  t.after(() => db.close());
  const rows = db.prepare(`SELECT m.provider_id, m.id, m.source_url, m.cost_source_url,
      p.kind, p.threshold_tokens, p.input, p.output
    FROM providers v JOIN remote_models m ON v.id=m.provider_id
    LEFT JOIN prices p ON p.provider_id=m.provider_id AND p.model_id=m.id
    WHERE v.kind='discovery' AND v.source_url <> 'https://models.dev/api.json' AND m.unlisted=0`).all();
  for (const row of rows) {
    const label = row.provider_id + '/' + row.id;
    assert.match(row.source_url, /^https:\/\//, label);
    assert.match(row.cost_source_url, /^https:\/\//, label);
    assert.equal(typeof row.input, 'number', label);
    assert.equal(typeof row.output, 'number', label);
  }
  assert.ok(rows.some(r => r.provider_id === 'claude-on-aws' && r.id === 'claude-haiku-5-5'
    && r.kind === 'context' && r.threshold_tokens === 100000));
  assert.ok(rows.some(r => r.provider_id === 'voyageai' && r.id === 'voyage-4'
    && r.kind === 'base' && r.input > 0 && r.output === 0));
});

test('chat outcomes resolve to the exact machine, test, artifacts and passing measurements', t => {
  const db = new DatabaseSync(database, { readOnly: true });
  t.after(() => db.close());
  const first = '20261230-hancho-mac-01';
  const trials = db.prepare(`SELECT r.*, t.expected, m.id AS machine_id, m.chip, m.memory_bytes
    FROM chat_test_results r JOIN chat_test_runs b ON b.id=r.run_id
    JOIN test_machines m ON m.id=b.machine_id JOIN chat_tests t ON t.id=b.test_id
    ORDER BY r.tested_at`).all();
  const observed = trials.filter(row => [first, first + '-recheck', first + '-recheck2'].includes(row.run_id));
  const pins = new Map(legacy.local_chat.models.map(model => [model.id, model]));
  const omitted = db.prepare('SELECT * FROM chat_test_exclusions WHERE run_id=?').all(first);
  const initial = observed.filter(row => row.run_id === first);
  assert.equal(initial.filter(row => row.load_method === 'catalog').length, 147);
  assert.equal(initial.filter(row => row.load_method === 'file').length, 135);
  assert.equal(omitted.length, 22);
  if (legacy.catalog_version === 58) {
    assert.deepEqual(new Set([...initial, ...omitted].map(row => row.model_id)), new Set(pins.keys()));
  }
  for (const entry of omitted) {
    assert.equal(entry.reason, 'larger_than_memory');
    assert.equal(entry.entry_sha256, pins.get(entry.model_id).sha256);
    assert.ok(!observed.some(row => row.model_id === entry.model_id));
  }
  assert.ok(observed.some(row => row.status === 'pass'));
  assert.ok(observed.some(row => row.status === 'mismatch'));
  const crash = observed.find(row => row.model_id === 'ollama-rnj-1-latest-e0785291058c');
  assert.equal(crash.status, 'load_crash');
  assert.equal(crash.crash_signal, 'SIGABRT');
  for (const key of ['load_ns', 'peak_pressure', 'memory_samples', 'ttft_ns', 'answer']) assert.equal(crash[key], null);
  assert.ok(observed.some(row => row.run_id !== first && row.status === 'pass'));
  const previous = new Map();
  for (const row of observed) {
    const pin = pins.get(row.model_id);
    if (row.run_id !== first) {
      const before = previous.get(row.model_id);
      assert.equal(before.status, 'memory');
      assert.equal(before.file_sha256s, row.file_sha256s);
      assert.ok(Date.parse(before.tested_at) < Date.parse(row.tested_at));
    }
    previous.set(row.model_id, row);
    assert.equal(row.machine_id, 'hancho-mac-01');
    assert.equal(row.chip, 'Apple M2 Pro');
    assert.equal(row.memory_bytes, 32 * 2 ** 30);
    assert.equal(row.expected, '42');
    assert.deepEqual(JSON.parse(row.file_sha256s), (pin.shards ?? [pin]).map(f => f.sha256));
  }
  // The compact display groups attempts across machines with the same chip
  // and RAM. Only a pass with the lowest available memory can represent them.
  const key = (...parts) => JSON.stringify(parts);
  const passes = new Map();
  for (const row of trials.filter(r => r.status === 'pass')) {
    const group = key(row.model_id, row.chip, row.memory_bytes / 2 ** 30, row.tested_at.slice(0, 10),
      row.context_tokens, row.kv_cache);
    if (!passes.has(group)) passes.set(group, []);
    passes.get(group).push(row);
  }
  const gib = bytes => Number((bytes / 2 ** 30).toFixed(2));
  for (const pin of pins.values()) {
    for (const run of pin.hardware_verifications ?? []) {
      if (!run.machine_id) continue; // Older measurements predate the chat reports.
      assert.equal(run.weights_sha256, pin.sha256);
      for (const sample of run.measurements) {
        assert.equal(sample.app, 'Hancho');
        const group = key(pin.id, run.chip, run.memory_gb, run.verified_at, run.context_tokens, sample.kv_cache);
        const rows = passes.get(group);
        assert.ok(rows, group);
        assert.equal(sample.minimum_available_gib, Math.min(...rows.map(r => gib(r.min_available_bytes))), group);
        assert.ok(rows.some(r => r.machine_id === run.machine_id && gib(r.min_available_bytes) === sample.minimum_available_gib
          && gib(r.start_available_bytes) === sample.start_available_gib), group);
        passes.delete(group);
      }
    }
  }
  assert.deepEqual([...passes.keys()], []);
});

test('all manifest identities, file order, sizes and model selection survive the migration', t => {
  const db = new DatabaseSync(database, { readOnly: true });
  t.after(() => db.close());
  const entries = [...legacy.local_chat.models, ...legacy.local_decision.models];
  const byId = new Map(entries.map(model => [model.id, model]));
  const downloads = db.prepare('SELECT * FROM downloads').all();
  assert.equal(downloads.length, entries.length);
  const files = db.prepare('SELECT * FROM download_files WHERE model_id=? ORDER BY ordinal');
  for (const model of downloads) {
    const pin = byId.get(model.id);
    assert.ok(pin && byId.delete(model.id));
    const parts = pin.shards ?? pin.files ?? [pin];
    assert.equal(model.entry_file, parts[0].file);
    assert.equal(model.entry_sha256, parts[0].sha256);
    assert.equal(model.size_bytes, pin.size);
    assert.equal(model.file_count, parts.length);
    const rows = files.all(model.id);
    assert.equal(rows.length, parts.length);
    for (const [i, row] of rows.entries()) {
      const part = parts[i];
      const url = pin.ollama_tag ? `https://registry.ollama.ai/v2/${pin.repository}/blobs/sha256:${part.sha256}`
        : part.url ?? `https://huggingface.co/${pin.repository}/resolve/${pin.revision}/${part.source_file ?? part.file}`;
      assert.deepEqual({ ...row }, { model_id: pin.id, ordinal: i + 1, filename: part.file, size_bytes: part.size,
        sha256: part.sha256, url });
    }
  }
  assert.equal(byId.size, 0);
  const chat = db.prepare(`SELECT id FROM chat_downloads WHERE source='hugging_face'
    AND status IS NOT 'unavailable' AND runtime_verified IS NOT 0 ORDER BY id`).all().map(m => m.id);
  assert.deepEqual(chat.sort(), JSON.parse(bundle['models.json']).map(m => m.id).sort());
});

test('a bad input cannot replace a working SQLite file', t => {
  const temp = mkdtempSync(join(tmpdir(), 'catalog-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const data = join(temp, 'data');
  cpSync(new URL('../catalog/data', import.meta.url), data, { recursive: true });
  const output = join(temp, 'snapshot.sqlite');
  compile(data, output);
  const working = readFileSync(output);
  assert.deepEqual(working, bundle[databaseFile]);
  function reject(table, change, reason) {
    const path = join(data, table + '.jsonl');
    const source = readFileSync(path, 'utf8');
    const rows = source.trim().split('\n').map(line => JSON.parse(line));
    change(rows);
    writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    assert.throws(() => compile(data, output), reason);
    assert.deepEqual(readFileSync(output), working);
    writeFileSync(path, source);
  }
  reject('catalog', rows => rows[0].minimum_example_version = '1', /Unknown field/);
  reject('remote_models', rows => rows.push(rows[0]), /UNIQUE constraint/);
  reject('request_profiles', rows => rows[0].default_speed = 'other', /Unknown request default/);
  reject('artifacts', rows => rows[0].filename = '../unsafe.gguf', /CHECK constraint/);
  reject('artifacts', rows => rows.splice(rows.findIndex(row => row.ordinal === 2 && row.model_id === 'qwen4-35b-a3b-ud-q4_k_xl'), 1),
    /Incomplete split GGUF/);
  reject('hardware_measurements', rows => rows[0].weights_sha256 = 'a'.repeat(64), /FOREIGN KEY constraint/);
  reject('chat_test_results', rows => rows[0].file_sha256s.push('a'.repeat(64)), /every file in order/);
  reject('chat_test_results', rows => rows.find(r => r.status === 'pass').answer = '41', /Invalid chat test outcome/);
  reject('chat_test_results', rows => rows.find(r => r.status === 'load_crash').load_ns = 1, /CHECK constraint/);
  reject('chat_test_results', rows => rows.find(r => r.status === 'load_crash').crash_signal = 'SIGKILL', /CHECK constraint/);
  reject('chat_test_results', rows => {
    const row = rows.find(r => r.resource === 'metal');
    row.metal_limit_bytes = row.required_metal_bytes;
  }, /CHECK constraint/);
  reject('chat_test_results', rows => delete rows.find(r => r.resource === 'system').metal_limit_bytes, /CHECK constraint/);
  reject('chat_test_results', rows => rows[0].min_available_bytes = rows[0].start_available_bytes + 1, /CHECK constraint/);
  reject('chat_test_exclusions', rows => rows[0].entry_sha256 = '0'.repeat(64), /FOREIGN KEY constraint/);
  reject('chat_test_runs', rows => rows[0].machine_id = 'missing-machine', /FOREIGN KEY constraint/);
  reject('test_machines', rows => rows[0].cpu_cores++, /CHECK constraint/);
  reject('hardware_measurements', rows => rows.find(r => r.machine_id).chip = 'Other chip', /does not match the machine/);
  const index = rows => rows.find(row => row.model_id === 'qwen4-35b-a3b-iq3_xxs' && row.benchmark === 'artificial_analysis');
  reject('benchmark_scores', rows => delete index(rows).slug, /Invalid Artificial Analysis/);
  reject('benchmark_scores', rows => index(rows).slug = '../other', /Invalid Artificial Analysis/);
  reject('benchmarks', rows => rows.find(b => b.id === 'artificial_analysis').source_url = 'file:///tmp/',
    /Invalid catalog score attribution/);
  reject('benchmark_scores', rows => index(rows).score = 101, /Invalid Artificial Analysis/);
  reject('benchmark_scores', rows => index(rows).score += 1, /Conflicting Artificial Analysis/);
  reject('benchmark_scores', rows => index(rows).configuration = 'Different effort', /Conflicting Artificial Analysis/);
});
