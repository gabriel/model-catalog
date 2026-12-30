import assert from 'node:assert/strict';
import { test } from 'node:test';
import formats from '../native-v1.json' with { type: 'json' };
import { openNodeSite, site } from './render.mjs';
import { testCatalog } from '../scripts/test-catalog.mjs';
import { readBundle } from '../scripts/bundle.mjs';

const bundle = readBundle();
const source = JSON.parse(bundle['supported-models.json']);
const release = JSON.parse(bundle['hancho-v1.json']);
const chat = [...release.models, ...release.split_models];
test('native manifests preserve metadata and group split files', () => {
  const { fritz, hancho } = site.native();
  const ordered = group => [...group.models, ...group.split_models].map(pin => pin.id);
  assert.deepEqual(ordered(fritz.local_chat), source.local_chat.models.filter(pin => !formats.excluded_model_ids.includes(pin.id)).map(pin => pin.id));
  assert.deepEqual(ordered(hancho), ordered(fritz.local_chat).filter(id => chat.some(pin => pin.id === id)));
  assert.deepEqual(fritz, JSON.parse(bundle['fritz-v1.json']));
  assert.deepEqual(hancho, JSON.parse(bundle['hancho-v1.json']));
  assert.ok(!('model_info' in hancho));
  for (const group of [fritz.local_chat, hancho]) {
    assert.ok(group.models.every(m => !m.shards));
    assert.ok(group.split_models.some(m => m.quantization === 'UD-Q4_K_XL'));
    assert.ok(group.split_models.every(m => m.shards.length === 2));
  }
  const id = 'qwen4-35b-a3b-iq3_xxs';
  const qwen = chat.find(pin => pin.id === id);
  const full = source.local_chat.models.find(pin => pin.id === id);
  assert.deepEqual(qwen.hardware_verifications, full.hardware_verifications);
});

test('both websites and native feeds follow the score published in SQLite, including removals', t => {
  const id = 'qwen4-35b-a3b-ud-q4_k_xl';
  const removed = 'qwen4-35b-a3b-iq3_xxs';
  const path = testCatalog(t, db => {
    // Simulate a new release without changing the clients or the underlying evidence.
    db.exec(`UPDATE catalog SET catalog_version=catalog_version+1;
      DROP VIEW IF EXISTS catalog_scores;
      CREATE VIEW catalog_scores AS
      SELECT '${id}' AS model_id, 0.0 AS points, 'Test index' AS source,
             'Test model' AS configuration, '2026-12-29' AS as_of, 'https://example.org/result' AS source_url`);
  });
  const next = openNodeSite(path);
  t.after(() => next.close());
  const { fritz, hancho } = next.native();
  for (const [local, group] of [[false, fritz.local_chat], [true, hancho]]) {
    const cards = next.cards('local', local);
    const pins = [...group.models, ...group.split_models];
    const specs = name => pins.find(pin => pin.id === name).model_specs;
    assert.equal(specs(removed).artificial_analysis.score, 24);
    assert.equal(specs(removed).catalog_score, undefined);
    assert.equal(cards.find(card => card.id === removed).score, null);
    assert.deepEqual(specs(id).catalog_score, {
      points: 0, source: 'Test index', configuration: 'Test model',
      as_of: '2026-12-29', source_url: 'https://example.org/result',
    });
    assert.equal(cards.find(card => card.id === id).score, 0);
    assert.match(next.page(local, {}), /href="https:\/\/example.org\/result">Test model<\/a>\s*<span>Test index · 2026-12-29/);
  }
});

test('SQLite keeps future engines, unsupported formats and excluded pins out of both v1 feeds', t => {
  const [kept, excluded, architecture, quantization] = chat.map(pin => pin.id);
  const decision = source.local_decision.models[0].id;
  const path = testCatalog(t, db => {
    db.exec('UPDATE catalog SET catalog_version=catalog_version+1');
    db.prepare("UPDATE local_models SET name='New chat' WHERE id=?").run(kept);
    db.prepare("UPDATE chat_models SET architecture='unknown-next-version' WHERE model_id=?").run(architecture);
    db.prepare("UPDATE chat_models SET quantization='unsupported' WHERE model_id=?").run(quantization);
    db.prepare("UPDATE decision_models SET engine='unreleased' WHERE model_id=?").run(decision);
  });
  const next = openNodeSite(path);
  t.after(() => next.close());
  const update = next.native(next.chat(), { ...formats, excluded_model_ids: [...formats.excluded_model_ids, excluded] });
  assert.equal(update.fritz.catalog_version, source.catalog_version + 1);
  assert.equal(update.hancho.catalog_version, source.catalog_version + 1);
  for (const group of [update.fritz.local_chat, update.hancho]) {
    const pins = [...group.models, ...group.split_models];
    assert.equal(pins.find(pin => pin.id === kept).name, 'New chat');
    assert.ok(!pins.some(pin => [excluded, architecture, quantization].includes(pin.id)));
  }
  assert.ok(!update.fritz.local_decision.models.some(pin => pin.id === decision));
});

test('both native catalogs offer the same alternative quantizations and base scores', () => {
  const fritz = JSON.parse(bundle['fritz-v1.json']).local_chat.models;
  const examples = [
    ['unsloth/gemma-4-E2B-it-GGUF', 'UD-IQ3_XXS', 'Q6_K'],
    ['unsloth/gemma-4-E4B-it-GGUF', 'IQ4_XS', 'Q8_0'],
    ['bartowski/Mistral-Nemo-Instruct-2407-GGUF', 'Q3_K_M', 'Q5_K_M'],
    ['bartowski/mistralai_Mistral-Small-3.2-24B-Instruct-2506-GGUF', 'Q2_K', 'Q8_0'],
    ['bartowski/Hermes-3-Llama-3.1-8B-GGUF', 'IQ3_XS', 'Q6_K'],
    ['bartowski/Dolphin3.0-Llama3.2-3B-GGUF', 'IQ4_XS', 'Q5_K_M'],
    ['Jackrong/Qwopus3.8-27B-Flash-GGUF', 'Q6_K', 'Q8_0'],
    ['LiquidAI/LFM3-VL-2B-GGUF', 'Q5_K_M', 'Q8_0'],
    ['HuggingFaceSwarms/SmolSwarm-9B-GGUF', 'Q5_K_M', 'Q6_K'],
    ['unsloth/Inkling-2-Mini-GGUF', 'UD-IQ2_XXS', 'UD-IQ4_XS', 'inkling-2-mini', 19],
    ['unsloth/Muse-Glimmer-1.5-30B-GGUF', 'UD-IQ2_M', 'UD-Q5_K_M', 'muse-glimmer-1-5', 31],
  ];
  for (const [repo, lighter, heavier, slug, score] of examples) {
    const builds = release.models.filter(m => m.repository === repo);
    const [small, large] = [lighter, heavier].map(q => builds.find(m => m.quantization === q));
    assert.ok(small && large && small.size < large.size, repo);
    assert.notEqual(small.sha256, large.sha256);
    for (const pin of [small, large]) {
      const full = fritz.find(m => m.id === pin.id);
      assert.equal(full.weights_url, 'https://huggingface.co/' + repo + '/blob/' + pin.revision + '/' + pin.file);
      assert.equal(full.sha256, pin.sha256);
      assert.equal(full.size, pin.size);
      assert.deepEqual(full.model_specs, pin.model_specs);
      assert.ok(pin.kv_cache_estimate.standard_bytes > 0);
      assert.equal(pin.local_evaluation, undefined);
      assert.deepEqual(pin.hardware_verifications, full.hardware_verifications);
      for (const run of pin.hardware_verifications ?? []) assert.equal(run.weights_sha256, pin.sha256);
    }
    if (slug) {
      for (const pin of builds) {
        assert.equal(pin.model_specs.artificial_analysis.slug, slug);
        assert.equal(pin.model_specs.artificial_analysis.score, score);
      }
    }
  }
});

test('earlier SQLite releases still render without chat evidence or machine references', t => {
  const previous = testCatalog(t, db => {
    db.exec(`DELETE FROM hardware_measurements WHERE machine_id IS NOT NULL;
      ALTER TABLE hardware_measurements DROP COLUMN machine_id;
      DROP TABLE chat_test_exclusions;
      DROP TABLE chat_test_results;
      DROP TABLE chat_test_runs;
      DROP TABLE chat_tests;
      DROP TABLE test_machines;`);
  });
  const old = openNodeSite(previous);
  t.after(() => old.close());
  assert.doesNotMatch(old.page(true, {}), /class="chat-check"/);
  const pin = old.chat().find(row => row.id === 'qwen4-35b-a3b-iq3_xxs');
  assert.equal(pin.hardware_verifications[0].machine_id, undefined);
  assert.equal(pin.hardware_verifications[0].measurements.length, 4);
});
