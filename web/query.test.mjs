import assert from 'node:assert/strict';
import { test } from 'node:test';
import { site } from './render.mjs';
import { parameters } from './query.mjs';

const query = (area, filters, host = 'fritz') =>
  site.query(parameters(host, { area, column: 'Model', direction: 1, ...filters }));

test('all column sorts work in both directions and missing values sort last', () => {
  const common = { Model: 'model', Released: 'released', Context: 'context' };
  const headings = {
    local: { ...common, Score: 'score', Popularity: 'popularity', Family: 'family', Version: 'version',
      Size: 'size', Active: 'active', Quant: 'quant', Variant: 'grade', 'Mac RAM': 'recommended',
      'Est. RAM': 'memory', Download: 'bytes' },
    remote: { ...common, Provider: 'provider', Input: 'input', Output: 'output', 'Cache read': 'cache_read',
      Capabilities: 'tag_label' },
  };
  for (const [area, columns] of Object.entries(headings)) {
    const cards = site.cards(area, false).filter(card => !card.archived);
    const byNumber = new Map(cards.map(card => [card.n, card]));
    for (const [column, key] of Object.entries(columns)) {
      for (const direction of [1, -1]) {
        const { rows, total } = query(area, { column, direction });
        const values = rows.map(([n]) => byNumber.get(n)[key]);
        assert.equal(total, cards.length);
        assert.equal(new Set(rows.map(([n]) => n)).size, cards.length);
        const known = values.filter(value => value !== null);
        const missing = values.length - known.length;
        known.sort((a, b) => direction * (a < b ? -1 : a > b ? 1 : 0));
        assert.deepEqual(values, [...known, ...Array(missing).fill(null)], area + ' ' + column);
      }
    }
  }
});

test('provider, price, capabilities and literal search scope a route even when IDs match', () => {
  const rows = filters => query('remote', filters).rows.map(([n]) => site.rows[n]);
  const matches = rows({ query: 'GPT-6-LUNA' }).filter(r => r.id === 'gpt-6-luna');
  assert.ok(new Set(matches.map(r => r.providerLabel)).size > 1);
  for (const match of matches) {
    const filtered = rows({ query: match.id, provider: match.providerLabel, required: match.capabilities });
    assert.deepEqual(filtered.filter(r => r.id === match.id), [match]);
  }
  assert.equal(rows({ query: "%_' OR 1=1" }).length, 0);
  const cards = new Map(site.cards('remote', false).map(c => [c.n, c]));
  const prices = query('remote', { column: 'Input' }).rows.map(([n]) => cards.get(n).input);
  assert.equal(prices[0], 0);
  assert.equal(prices.at(-1), null);
});

test('discovery includes provider listings and grants no verification to matching model IDs', () => {
  const rows = filters => query('remote', filters).rows.map(([n]) => site.rows[n]);
  const providers = site.options('remote', false).providers;
  const routes = rows({});
  assert.equal(providers.length, new Set(routes.map(r => r.provider)).size);
  for (const row of routes.filter(r => r.id === 'global.amazon.ergo-1.0')) {
    const matches = rows({ provider: row.providerLabel, query: row.id });
    assert.deepEqual(matches.filter(other => other.id === row.id), [row]);
  }
  for (const [id, name] of [['mistral', 'Mistral'], ['deepseek', 'DeepSeek'], ['minimax', 'MiniMax (minimax.io)'],
    ['moonshotai', 'Moonshot AI'], ['river', 'River.ai'], ['ai21', 'AI21'],
    ['claude-on-aws', 'Claude Platform on AWS'], ['inworld', 'Inworld'], ['voyageai', 'Voyage AI']]) {
    assert.ok(providers.includes(name), name);
    const found = rows({ provider: name });
    assert.ok(found.length, name);
    assert.ok(found.every(row => row.provider === id && row.route), name);
    assert.equal(rows({ provider: name, required: ['Verified chat'] }).length, 0);
    assert.equal(rows({ provider: name, required: ['Verified tools'] }).length, 0);
  }
  for (const [tag, capability] of [['Verified chat', 'text'], ['Verified tools', 'tools']]) {
    const passes = rows({ required: [tag] });
    assert.ok(passes.length);
    const evidence = site.catalog.providers.flatMap(p => p.models.filter(m => m.capabilities[capability])
      .map(m => [p.id, m.id]));
    const expected = routes.filter(row => evidence.some(([provider, id]) => row.provider === provider && row.id === id));
    assert.deepEqual(passes, expected);
    const ids = new Set(passes.map(row => row.id));
    assert.ok(routes.some(row => row.route && ids.has(row.id) && !row.capabilities.includes(tag)));
  }
});

test('family grouping, memory fit and shuffle use the same filtered model set', () => {
  const filters = { column: 'For This Mac', ram: 32, runnable: true, grouped: true };
  const { rows, metal, picks } = query('local', filters, 'hancho');
  assert.equal(metal, 24);
  assert.equal(picks, 3);
  const groups = new Map();
  for (let i = 0; i < rows.length;) {
    const [n, , count] = rows[i];
    const family = site.rows[n].creator.toLowerCase();
    assert.ok(count > 0 && !groups.has(family));
    const group = rows.slice(i, i + count);
    assert.ok(group.every(([k, state, size]) =>
      site.rows[k].creator.toLowerCase() === family && state === 3 && size === count));
    groups.set(family, group);
    i += count;
  }
  const collapsed = [...groups.keys()];
  const selected = collapsed.find(family => groups.get(family).length > 1);
  const shuffle = groups.get(selected)[0][0];
  assert.equal(query('local', { ...filters, shuffle, collapsed }, 'hancho').total, 0);
  const candidates = query('local', { ...filters, shuffle, collapsed: collapsed.filter(k => k !== selected) }, 'hancho');
  assert.equal(candidates.total, 1);
  assert.notEqual(candidates.rows[0][0], shuffle);
  assert.equal(site.rows[candidates.rows[0][0]].creator.toLowerCase(), selected);
});

test('shuffle excludes folded major versions in Families view', () => {
  const filters = { grouped: true, shuffle: -1, query: 'qwen4-35b-a3b-iq3_xxs' };
  assert.equal(query('local', filters, 'hancho').total, 1);
  assert.equal(query('local', { ...filters, collapsed: ['qwen/4.x'] }, 'hancho').total, 0);
});

test('local discovery includes unverified GGUFs without changing Hancho or claiming a chat pass', () => {
  const chat = new Set(site.chat().map(pin => pin.id));
  for (const [family, name] of [['Mistral', 'Ministral'], ['DeepSeek', 'R1 Distill'],
    ['MiniMax', 'M2.7'], ['Kimi', 'Linear']]) {
    const filters = { creator: family.toLowerCase(), query: name, source: 'Local' };
    const pins = query('local', filters).rows.map(([n]) => site.rows[n]).filter(row => !row.metadata.ollama_tag);
    assert.ok(pins.length > 1, family);
    for (const { metadata: pin, capabilities } of pins) {
      assert.equal(pin.family, family);
      assert.ok(pin.model_specs.active_parameters_b <= pin.model_specs.parameters_b);
      assert.ok(pin.kv_cache_estimate.standard_bytes > 0);
      if (pin.runtime_verified === false) {
        assert.ok(capabilities.includes('Unverified chat'));
        assert.ok(!capabilities.includes('Verified chat'));
        assert.ok(!chat.has(pin.id));
      }
    }
    if (family === 'MiniMax' || family === 'Kimi') {
      assert.ok(pins.some(row => row.metadata.shards?.length === 2));
    }
  }
});
