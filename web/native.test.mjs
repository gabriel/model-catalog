import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nativeFeeds } from './native.mjs';
import { readBundle } from '../scripts/bundle.mjs';

const bundle = readBundle();
const source = JSON.parse(bundle['supported-models.json']);
const release = JSON.parse(bundle['hancho-v1.json']);
const chat = [...release.models, ...release.split_models];
test('native manifests preserve metadata and explicitly exclude future engines', () => {
  const { fritz, hancho } = nativeFeeds(source, chat);
  const ordered = group => [...group.models, ...group.split_models].map(pin => pin.id);
  assert.deepEqual(ordered(fritz.local_chat), source.local_chat.models.map(pin => pin.id));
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
  const changes = [{ id: 'new', description: 'New chat' }, { id: 'future', minimum_native_runtime: 2 },
    { id: 'unknown', architecture: 'unknown-next-version' }, { id: 'unknown-quant', quantization: 'unsupported' }];
  const next = structuredClone(source);
  next.catalog_version++;
  next.local_chat.models.push(...changes.map(change => ({ ...full, ...change })));
  const update = nativeFeeds(next, [...chat, ...changes.map(change => ({ ...qwen, ...change }))]);
  assert.equal(update.fritz.catalog_version, next.catalog_version);
  assert.equal(update.hancho.catalog_version, next.catalog_version);
  for (const models of [update.fritz.local_chat.models, update.hancho.models]) {
    assert.deepEqual(models.filter(m => changes.some(change => m.id === change.id)).map(m => m.id), ['new']);
  }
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
      assert.equal(pin.hardware_verifications, undefined);
    }
    if (slug) {
      for (const pin of builds) {
        assert.equal(pin.model_specs.artificial_analysis.slug, slug);
        assert.equal(pin.model_specs.artificial_analysis.score, score);
      }
    }
  }
});
