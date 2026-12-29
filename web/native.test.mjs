import assert from 'node:assert/strict';
import { test } from 'node:test';
import formats from '../native-v1.json' with { type: 'json' };
import { nativeFeeds } from './native.mjs';
import { readBundle } from '../scripts/bundle.mjs';

const bundle = readBundle();
const source = JSON.parse(bundle['supported-models.json']);
const release = JSON.parse(bundle['hancho-v1.json']);
const chat = [...release.models, ...release.split_models];
test('native manifests preserve metadata and explicitly exclude future engines', () => {
  const { fritz, hancho } = nativeFeeds(source, chat);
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
  const changes = [{ id: 'new', description: 'New chat' }, { id: 'future' },
    { id: 'unknown', architecture: 'unknown-next-version' }, { id: 'unknown-quant', quantization: 'unsupported' }];
  const next = structuredClone(source);
  next.catalog_version++;
  next.local_chat.models.push(...changes.map(change => ({ ...full, ...change })));
  const update = nativeFeeds(next, [...chat, ...changes.map(change => ({ ...qwen, ...change }))],
    { ...formats, excluded_model_ids: ['future'] });
  assert.equal(update.fritz.catalog_version, next.catalog_version);
  assert.equal(update.hancho.catalog_version, next.catalog_version);
  for (const models of [update.fritz.local_chat.models, update.hancho.models]) {
    assert.deepEqual(models.filter(m => changes.some(change => m.id === change.id)).map(m => m.id), ['new']);
  }
});
