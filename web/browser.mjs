import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { testDeployment } from '../scripts/workerd.mjs';
import { site as catalogData } from './render.mjs';
import { readBundle } from '../scripts/bundle.mjs';

const bundle = readBundle();
let browser, worker;
before(async () => {
  worker = await testDeployment(bundle);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});
after(async () => {
  try { await browser?.close(); } finally { await worker?.dispose(); }
});

async function settled(page) {
  await page.waitForFunction(() => !document.querySelector('[data-catalog-location][aria-busy="true"]'));
  const failures = await page.locator('.catalog-status').allTextContents();
  assert.ok(failures.every(text => !text.includes('Could not update') && !text.includes('new catalog')), failures.join(', '));
}

// The homepages supply only the logos. Test both catalogs with their own
// release assets, without network access, accounts or downloads.
async function catalog(t, site) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const origin = site === 'hancho' ? 'https://hancho.app' : 'https://getfritz.app';
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const options = { method: request.method(), headers: { 'Accept-Encoding': 'identity' } };
    if (request.method() === 'POST') {
      options.headers['Content-Type'] = request.headers()['content-type'];
      options.headers.Origin = origin;
      options.body = request.postData();
    }
    const response = await worker.dispatchFetch(url.href, options);
    const headers = Object.fromEntries(response.headers);
    delete headers['content-encoding'];
    delete headers['content-length'];
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  await page.goto(origin + '/catalog');
  await page.locator('.local-controls').waitFor();
  await settled(page);
  const download = page.getByRole('link', { name: 'Download the full catalog (SQLite)' });
  assert.equal(await download.getAttribute('href'), '/catalog/v2.sqlite');
  assert.equal(await download.getAttribute('download'), 'catalog-v2.sqlite');
  assert.equal(await page.getByRole('link', { name: /as JSON/ }).getAttribute('href'),
    site === 'hancho' ? '/models.json' : '/supported-models.json');
  return page;
}

async function preview(page, name, width) {
  await page.setViewportSize({ width, height: 850 });
  // The resize observer schedules the column update for the following frame.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const main = page.locator('main');
  await main.evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.waitForFunction(() => {
    const headers = document.querySelectorAll('#local thead th:not([hidden])');
    const span = document.querySelector('#local .model-detail td, #local .group-heading th');
    return !span || span.colSpan === headers.length;
  });
  await page.screenshot({ path: `.build/catalog-previews/${name}.png` });
  const measurements = await page.evaluate(() => {
    const table = document.querySelector('#local table');
    const model = table.querySelector('.variants, [data-model-id]:not([hidden])');
    const width = node => Math.round(node.getBoundingClientRect().width);
    const controls = document.querySelector('#local .local-controls');
    const bounds = controls.getBoundingClientRect();
    const outside = [...controls.querySelectorAll('button, select, input')].filter(node => {
      const box = node.getBoundingClientRect();
      return box.width && (box.left < bounds.left - 1 || box.right > bounds.right + 1);
    });
    return {
      overflows: document.documentElement.scrollWidth > window.innerWidth,
      clippedControls: outside.map(node => node.name || node.className),
      headings: [...table.tHead.rows[0].cells].map(width),
      row: [...model.cells].map(width),
      rowHeight: model.offsetHeight,
      spans: [...table.querySelectorAll('.model-detail td, .group-heading th')].map(cell => cell.colSpan),
      table: width(table),
    };
  });
  assert.deepEqual(measurements.clippedControls, [], name);
  assert.equal(measurements.overflows, false, name);
  assert.deepEqual(measurements.headings, measurements.row);
  assert.ok(measurements.row[0] >= 120, name + ' leaves room for the model name');
  assert.ok(measurements.row[1] > 0, name);
  assert.ok(measurements.rowHeight < 125, name + ' keeps the summary compact');
  const visible = measurements.row.filter(Boolean);
  assert.ok(Math.abs(visible.reduce((sum, value) => sum + value, 0) - measurements.table) < 5, name);
  for (const span of measurements.spans) assert.equal(span, visible.length, name);
}

function initialCards(area, site) {
  const hancho = site === 'hancho';
  const cards = new Map(catalogData.cards(area, hancho).map(card => [card.n, card]));
  return catalogData.initial(area, hancho).split(',').map(n => cards.get(Number(n)));
}

const choices = menu => menu.evaluate(node => [...node.options].slice(1).map(option => option.value));

for (const site of ['hancho', 'fritz']) {
  test(site + ' offers featured families from its own downloads and searches beyond them', async t => {
    const page = await catalog(t, site);
    const local = page.locator('#local');
    const menu = local.locator('[name=creator]');
    const rows = local.locator('tr[data-model-id]');
    const full = initialCards('local', site);
    const families = new Set(full.map(card => card.family));
    const featured = await choices(menu);
    assert.ok(featured.includes('qwen') && featured.includes('mistral'));
    assert.ok(featured.every(key => families.has(key)) && featured.length < families.size);
    const subset = full.filter(card => featured.includes(card.family));
    assert.equal(await rows.count(), subset.length);
    const qwen = local.locator('.featured-groups button[value=qwen]');
    await qwen.click();
    await settled(page);
    assert.equal(await qwen.getAttribute('aria-pressed'), 'true');
    assert.equal(await rows.count(), full.filter(card => card.family === 'qwen').length);
    await qwen.click();
    await settled(page);
    assert.equal(await menu.inputValue(), '');
    await local.locator('button[value=families]').click();
    await settled(page);
    assert.equal(await local.locator('tr.family').count(), featured.length);
    await local.locator('.shuffle').click();
    await settled(page);
    const pick = Number(await local.locator('tr.selected').getAttribute('data-row'));
    assert.ok(subset.some(card => card.n === pick));
    await page.setViewportSize({ width: 320, height: 800 });
    await local.getByRole('button', { name: 'Show All', exact: true }).click();
    await settled(page);
    assert.deepEqual(new Set(await choices(menu)), families);
    assert.equal(await local.locator('tr.family').count(), families.size);
    await local.getByRole('button', { name: 'Show Featured' }).click();
    await settled(page);
    const other = full.find(card => !featured.includes(card.family));
    await local.locator('[name=query]').fill(other.id);
    await settled(page);
    assert.equal(await local.locator('tr[data-row="' + other.n + '"]').count(), 1);
    await local.locator('[name=query]').clear();
    await settled(page);
    assert.deepEqual(await choices(menu), featured);
    assert.equal(await rows.count(), subset.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  test(site + ' shares one disclosure, sort, keyboard selection and visible families', async t => {
    const page = await catalog(t, site);
    const local = page.locator('#local');
    const rows = local.locator('tr[data-model-id]');
    const active = local.locator('tr.selected');
    const details = local.locator('.model-detail');
    const query = local.locator('[name=query]');
    const id = row => row.getAttribute('data-model-id');
    const count = await rows.count();
    const qwen = 'qwen4-35b-a3b-iq3_xxs';
    const model = local.locator(`[data-model-id="${qwen}"]`);
    const scores = new Map(catalogData.cards('local', site === 'hancho').map(card => [card.n, card.score]));
    const scoreOrder = async direction => {
      const ids = await rows.evaluateAll(items => items.map(row => Number(row.dataset.row)));
      const values = ids.map(id => scores.get(id));
      const known = values.filter(value => value != null);
      assert.ok(known.length && known.length < values.length);
      known.sort((a, b) => direction * (a - b));
      assert.deepEqual(values, known.concat(Array(values.length - known.length).fill(null)));
    };
    assert.equal(await local.locator('.sort-menu').inputValue(), 'Score');
    assert.ok(await local.getByRole('link', { name: 'Artificial Analysis', exact: true }).isVisible());
    assert.equal(await local.locator('th[data-label=Score], td.score').count(), 0);
    const base = local.locator('.base-scores');
    await base.locator('summary').click();
    assert.equal(await base.locator('li').filter({ hasText: 'Qwen4 35B A3B' }).count(), 1);
    await base.locator('summary').click();
    await scoreOrder(-1);
    assert.equal(await local.locator('.local-toolbar h2').textContent(), 'Local Models');
    assert.equal(await page.locator('link[href^="/styles.css"]').count(), 0);
    const surfaces = () => page.locator('body, header, .local-controls, #local thead th:first-child')
      .evaluateAll(nodes => [...new Set(nodes.map(node => getComputedStyle(node).backgroundColor))]);
    await page.locator('.theme button[data-theme=light]').click();
    assert.deepEqual(await surfaces(), ['rgb(255, 255, 255)']);
    assert.ok(await local.locator('.local-options select').evaluateAll(nodes =>
      nodes.every(node => getComputedStyle(node).backgroundImage !== 'none')), 'dropdown arrows');
    await page.screenshot({ path: `.build/catalog-previews/${site}-header.png` });
    const variants = local.locator('.variants').first();
    const file = local.locator('.variants + tr[data-model-id]').first();
    assert.ok(await file.isHidden());
    assert.equal(await variants.locator('.popularity').textContent(), await file.locator('.popularity').textContent());
    assert.equal(await variants.locator('.download').textContent(), '');
    await variants.locator('button').click();
    assert.ok(await file.isVisible());
    assert.equal(await file.locator('.identity').evaluate(node => node.firstChild.data), await file.getAttribute('data-quant'));
    await preview(page, site + '-list', 1440);
    await local.locator('tr.variants, tr[data-model-id]:visible').nth(25).evaluate(row => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const toolbar = await local.locator('.local-controls').boundingBox();
    const heading = await local.locator('thead th').first().boundingBox();
    assert.ok(Math.abs(toolbar.y) < 1);
    assert.ok(Math.abs(heading.y - toolbar.height) < 1);
    await local.locator('.reverse').click();
    await settled(page);
    assert.ok(await local.locator('.reverse.ascending').isVisible());
    await scoreOrder(1);
    assert.ok((await local.locator('tr.variants, tr[data-model-id]:visible').first().boundingBox()).y >= toolbar.height);
    await local.locator('.reverse').click();
    await settled(page);
    await model.locator('.popularity').click();
    assert.equal(await id(active), qwen);
    assert.equal(await details.locator('.benchmarks li').count(), 2);
    assert.doesNotMatch(await details.textContent(), /Artificial Analysis|catalog_score/);
    assert.match(await details.textContent(), /IQ3_XXS/);
    await preview(page, site + '-expanded', 1440);
    await preview(page, site + '-narrow', 940);
    await local.locator('.sort-menu').selectOption('Released');
    await settled(page);
    assert.ok(await local.locator('th[data-label=Released]').isVisible());
    assert.equal(await id(active), qwen);
    await local.locator('.sort-menu').selectOption('Score');
    await settled(page);
    await active.locator('button').focus();
    await page.keyboard.press('ArrowDown');
    assert.notEqual(await id(active), qwen);
    assert.equal(await details.count(), 1);
    await page.keyboard.press('ArrowUp');
    assert.equal(await id(active), qwen);
    await page.keyboard.press('Escape');
    assert.equal(await details.count(), 0);
    await page.keyboard.press('Enter');
    await local.locator('button[value=families]').click();
    await settled(page);
    assert.equal(await id(active), qwen);
    const version = local.locator('.family:has-text("Qwen") + .series button').first();
    await version.click();
    assert.equal(await version.getAttribute('aria-expanded'), 'false');
    await version.click();
    assert.equal(await version.getAttribute('aria-expanded'), 'true');
    const group = local.locator('.group-heading').getByRole('button', { name: 'Qwen', exact: true });
    await group.click();
    assert.equal(await details.count(), 0);
    assert.equal(await local.locator('tr[data-creator=Qwen]').count(), 0);
    await page.reload();
    await settled(page);
    assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await local.getByRole('button', { name: 'Show Only Qwen', exact: true }).click();
    await settled(page);
    assert.equal(await model.count(), 1);
    assert.equal(await details.count(), 0);
    assert.equal(await local.locator('.group-heading').count(), 0);
    await local.locator('.shuffle').click();
    await settled(page);
    const first = await id(active);
    await local.locator('.shuffle').click();
    await settled(page);
    assert.notEqual(await id(active), first);
    assert.equal(await active.getAttribute('data-creator'), 'Qwen');
    await local.locator('.show-all').click();
    await settled(page);
    assert.equal(await details.count(), 0);
    await local.locator('.expand-all').click();
    assert.equal(await rows.count(), count);
    await page.locator('.theme button[data-theme=dark]').click();
    assert.deepEqual(await surfaces(), ['rgb(0, 0, 0)']);
    await preview(page, site + '-families', 1100);
    await preview(page, site + '-grouped-phone', 390);
    await local.locator('.more').click();
    await preview(page, site + '-filters', 320);
    await local.locator('.more').click();
    await page.setViewportSize({ width: 1100, height: 850 });
    await local.locator('button[value=list]').click();
    await settled(page);
    await query.fill('M2 Pro');
    await settled(page);
    assert.equal(await model.count(), 1);
    await query.press('ArrowDown');
    assert.equal(await details.count(), 1);
    await query.fill('no-such-model-123456');
    await settled(page);
    assert.equal(await rows.count(), 0);
    assert.equal(await details.count(), 0);
    assert.ok(await local.locator('.shuffle').isDisabled());
    await local.locator('.no-matches button').click();
    await model.waitFor();
    await query.fill(qwen);
    await settled(page);
    await local.locator('.shuffle').click();
    await settled(page);
    assert.ok(await local.locator('.shuffle').isDisabled());
    await preview(page, site + '-mobile', 390);
    await preview(page, site + '-small', 320);
    await local.locator('.sort-menu').selectOption('Released');
    await settled(page);
    assert.ok(await model.locator('.compact-metrics').isVisible());
    assert.match(await model.locator('.compact-metrics').textContent(), /^Released 2026-12-04/);
  });
}

test('local comparisons, manual RAM estimates, archive and filters use the same rows', async t => {
  const page = await catalog(t, 'hancho');
  const local = page.locator('#local');
  const rows = local.locator('[data-model-id]');
  const menu = local.locator('.sort-menu');
  const values = column => rows.locator(`[data-label="${column}"]`).evaluateAll(cells => cells.map(cell => cell.dataset.value));
  await menu.selectOption('Version');
  await settled(page);
  const versions = await rows.evaluateAll(elements => elements.map(row => row.dataset.version ?? null));
  const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  assert.deepEqual(versions, versions.filter(Boolean).sort((a, b) => compare.compare(b, a)).concat(versions.filter(v => !v)));
  for (const column of ['Size', 'Active', 'Popularity', 'Est. RAM', 'Download']) {
    await menu.selectOption({ label: column });
    await settled(page);
    const sorted = (await values(column)).map(Number).sort((a, b) => a - b);
    if (column === 'Popularity') sorted.reverse();
    assert.deepEqual((await values(column)).map(Number), sorted);
    await local.locator('.reverse').click();
    await settled(page);
    assert.deepEqual((await values(column)).map(Number), sorted.reverse());
  }
  await local.locator('[name=ram]').selectOption('32');
  await settled(page);
  await local.locator('.runnable').click();
  await settled(page);
  assert.ok(await local.locator('.runnable').evaluate(node =>
    getComputedStyle(node).backgroundColor === getComputedStyle(document.body).color),
    'Runnable stays legible when enabled');
  await menu.selectOption({ label: 'For This Mac' });
  await settled(page);
  assert.equal(await local.locator('.group-heading').count(), 2);
  const families = await values('Family');
  assert.equal(new Set(families.slice(0, 3)).size, 3);
  assert.ok((await values('Est. RAM')).every(memory => Number(memory) < 24));
  assert.ok((await values('Mac RAM')).every(memory => Number(memory) <= 32));
  await preview(page, 'hancho-recommendations', 900);
  await local.locator('.runnable').click();
  await settled(page);
  await local.locator('[name=archive]').click();
  await settled(page);
  assert.equal(await local.locator('h2').textContent(), 'Archived Models');
  assert.ok(await rows.count() > 0);
  assert.equal(await local.locator('[data-model-id]:not([data-archived])').count(), 0);
  await local.locator('[name=archive]').click();
  await settled(page);
  await local.locator('.more').click();
  await local.locator('[name=memory]').fill('16');
  await settled(page);
  await local.locator('[value="Reasoning"]').check();
  await settled(page);
  await local.locator('[value="Native tools"]').check();
  await settled(page);
  assert.ok(await rows.count() > 0);
  assert.ok((await values('Est. RAM')).every(memory => Number(memory) <= 16));
  assert.equal(await local.locator('[data-model-id]:not([data-capabilities*="Reasoning"][data-capabilities*="Native tools"])').count(), 0);
});

test('Fritz can browse all providers without refetching or restricting search to featured listings', async t => {
  const page = await catalog(t, 'fritz');
  await page.locator('a[href="#remote"]').click();
  const remote = page.locator('#remote');
  const menu = remote.locator('[name=provider]');
  const search = remote.locator('[name=query]');
  const full = initialCards('remote', 'fritz');
  const providers = new Set(full.map(card => card.provider));
  const featured = await choices(menu);
  const subset = full.filter(card => featured.includes(card.provider));
  const check = async (cards, label) => {
    const count = cards.length.toLocaleString('en-US');
    assert.equal(await remote.locator('.catalog-status').textContent(), count + ' models ' + label + ' providers');
    const first = await remote.locator('tr[data-row]').evaluateAll(rows => rows.slice(0, 10).map(row => +row.dataset.row));
    assert.deepEqual(first, cards.slice(0, 10).map(card => card.n));
  };
  const summary = featured.length + ' of ' + providers.size;
  assert.ok(featured.includes('River.ai') && featured.includes('OpenAI') && featured.length < providers.size);
  await check(subset, summary);
  await page.screenshot({ path: '.build/catalog-previews/fritz-featured-providers.png' });
  const requests = [];
  page.on('request', request => { if (request.url().endsWith('/catalog/query')) requests.push(request.url()); });
  await page.setViewportSize({ width: 390, height: 850 });
  await remote.getByRole('button', { name: 'Show All', exact: true }).click();
  await check(full, providers.size);
  assert.deepEqual(new Set(await choices(menu)), providers);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await remote.getByRole('button', { name: 'Show Featured' }).click();
  await check(subset, summary);
  assert.deepEqual(requests, []);
  const other = full.find(card => !featured.includes(card.provider));
  await search.fill(other.provider);
  await settled(page);
  assert.ok((await choices(menu)).includes(other.provider));
  assert.ok((await remote.locator('td[data-label=Provider]').allTextContents()).includes(other.provider));
  await menu.selectOption(other.provider);
  await settled(page);
  await search.clear();
  await settled(page);
  assert.equal(await menu.inputValue(), other.provider);
  assert.equal(await remote.locator('td[data-label=Provider]').first().textContent(), other.provider);
  await menu.selectOption('');
  await settled(page);
  await check(subset, summary);
});

test('Fritz keeps managed Ollama downloads, library records and remote providers distinct', async t => {
  const page = await catalog(t, 'fritz');
  const local = page.locator('#local');
  const remote = page.locator('#remote');
  const pin = local.locator('[data-model-id="qwen4-35b-a3b-ollama-q4_k_m"]');
  assert.equal(await pin.count(), 1);
  assert.equal(await local.locator('[data-library]').count(), 0);
  await local.locator('[name=ram]').selectOption('32');
  await settled(page);
  await local.locator('.runnable').click();
  await settled(page);
  await local.locator('.more').click();
  await local.locator('[name=abliterated]').check();
  await settled(page);
  await local.locator('button[value=Ollama]').click();
  await settled(page);
  assert.ok(await local.locator('.runnable').isDisabled());
  assert.ok(await local.locator('[name=abliterated]').isDisabled());
  assert.equal(await local.locator('[name=abliterated]').isChecked(), false);
  assert.equal(await pin.count(), 1);
  assert.ok(await local.locator('[data-library]').count() > 0);
  await local.locator('[name=type]').selectOption('Embedding');
  await settled(page);
  assert.ok(await local.locator('[data-type=Embedding]').count() > 0);
  assert.equal(await local.locator('[data-model-id]:not([data-type=Embedding])').count(), 0);
  await page.locator('a[href="#remote"]').click();
  assert.equal(await remote.locator('th[aria-sort=descending]').textContent(), 'Released');
  await remote.locator('.more').click();
  await remote.locator('[name=capability]').selectOption('Vision');
  await settled(page);
  assert.ok(await remote.locator('[data-model-id]').count() > 0);
  assert.equal(await remote.locator('[data-model-id]:not([data-capabilities*="Vision"])').count(), 0);
  await remote.locator('[name=capability]').selectOption('');
  await settled(page);
  await remote.locator('th[data-label="Input"] button').click();
  await settled(page);
  assert.equal(await remote.locator('td[data-label="Input"]').first().getAttribute('data-value'), '0');
  await page.setViewportSize({ width: 390, height: 850 });
  await remote.getByRole('combobox', { name: 'Sort models' }).selectOption('Input:-1');
  await settled(page);
  assert.ok(Number(await remote.locator('td[data-label="Input"]').first().getAttribute('data-value')) > 0);
  await remote.locator('[name=provider]').selectOption('OpenAI');
  await settled(page);
  await remote.locator('[name=query]').fill('gpt-6-luna');
  await settled(page);
  const luna = remote.locator('[data-model-id="gpt-6-luna"]');
  assert.equal(await luna.count(), 1);
  assert.equal(await luna.locator('[data-label="Provider"]').textContent(), 'OpenAI');
  await page.goBack();
  await local.waitFor();
  assert.equal(await local.locator('[name=type]').inputValue(), 'Embedding');
});

test('Fritz shows a catalog-only local pin and separates River listings from verified routes', async t => {
  const page = await catalog(t, 'fritz');
  const local = page.locator('#local');
  await local.locator('[name=query]').fill('Kimi Linear');
  await settled(page);
  const pin = local.locator('[data-model-id][data-creator="Kimi"][data-capabilities*="Unverified chat"]').first();
  if (!await pin.isVisible()) await local.locator('tr.variants button').first().click();
  await pin.waitFor();
  assert.doesNotMatch(await pin.getAttribute('data-capabilities'), /Verified chat/);
  await page.screenshot({ path: '.build/catalog-previews/fritz-kimi.png' });
  await page.locator('a[href="#remote"]').click();
  const remote = page.locator('#remote');
  const provider = remote.locator('[name=provider]');
  await remote.locator('.featured-groups button[value="River.ai"]').click();
  await settled(page);
  assert.equal(await provider.inputValue(), 'River.ai');
  const cards = catalogData.cards('remote', false).filter(c => c.provider_id === 'river');
  assert.ok(cards.length > 0);
  assert.equal(await remote.locator('tr[data-model-id]').count(), cards.length);
  const kimi = cards.find(c => c.id.startsWith('moonshotai/Kimi'));
  const row = remote.locator(`[data-model-id="${kimi.id}"]`);
  assert.equal(await row.locator('[data-label="Provider"]').textContent(), 'River.ai');
  assert.equal(await row.locator('[data-label="Input"]').getAttribute('data-value'), String(kimi.input));
  assert.equal(await row.locator('[data-label="Context"]').getAttribute('data-value'), String(kimi.context));
  assert.match(await row.locator('.identity').innerText(), /Catalog only/);
  await page.screenshot({ path: '.build/catalog-previews/fritz-river.png' });
  await page.setViewportSize({ width: 390, height: 850 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await row.locator('summary').first().click();
  assert.match(await row.locator('.metadata').innerText(), /No verified app support/);
  await page.screenshot({ path: '.build/catalog-previews/fritz-river-mobile.png' });
  await row.locator('summary').last().click();
  assert.equal(JSON.parse(await row.locator('pre').textContent()).provider_id, 'river');
  await remote.locator('button[value="Verified chat"]').click();
  await settled(page);
  assert.equal(await remote.locator('tr[data-model-id]').count(), 0);
  await provider.selectOption('');
  await settled(page);
  assert.ok(await remote.locator('tr[data-model-id]').count());
  assert.equal(await remote.locator('tr[data-model-id]:not([data-capabilities*="Verified chat"])').count(), 0);
});

test('a failed query keeps the embedded rows usable and a newer release requires reloading', async t => {
  const page = await catalog(t, 'hancho');
  const section = page.locator('#local');
  const rows = section.locator('tr[data-model-id]');
  const count = await rows.count();
  const query = section.locator('[name=query]');
  const retry = section.getByRole('button', { name: 'Try again' });
  const route = '**/catalog/query';
  const offline = request => request.abort('internetdisconnected');
  await section.locator('button[value=families]').click();
  await settled(page);
  await page.route(route, offline);
  await page.reload();
  await retry.waitFor();
  assert.equal(await rows.count(), count);
  await section.locator('tr[data-model-id]:visible').first().locator('button').click();
  assert.equal(await section.locator('.model-detail').count(), 1);
  await page.unroute(route, offline);
  await retry.click();
  await settled(page);
  assert.ok(await section.locator('.group-heading').count() > 0);
  assert.equal(await section.locator('.model-detail').count(), 1);

  const stale = request => request.fulfill({ status: 409, body: 'Catalog updated' });
  await page.route(route, stale);
  await query.fill('changed release');
  const reload = section.getByRole('button', { name: 'Reload catalog' });
  await reload.waitFor();
  assert.equal(await rows.count(), count);
  assert.equal(await section.locator('.model-detail').count(), 1);
  await page.unroute(route, stale);
  await Promise.all([page.waitForEvent('load'), reload.click()]);
  await settled(page);
  assert.equal(await rows.count(), count);
  assert.equal(await reload.count(), 0);
});
