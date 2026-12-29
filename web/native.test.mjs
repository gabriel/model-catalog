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
