import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { readBundle } from '../scripts/bundle.mjs';

const bundle = readBundle();
let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true }); });
after(async () => browser?.close());

// Serve only the release candidates. The homepages supply the logos, fonts and
// Fritz site styles independently. No network, accounts or downloads are needed.
async function catalog(t, site) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    const name = path === 'catalog' ? site + '.html' : path;
    if (!Object.hasOwn(bundle, name)) return route.abort();
    const contentType = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript';
    return route.fulfill({
      contentType: contentType + '; charset=utf-8', body: bundle[name],
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'" },
    });
  });
  await page.goto(`https://${site}.test/catalog`);
  await page.locator('.local-controls').waitFor();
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
    const model = table.querySelector('[data-model-id]');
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
  assert.ok(measurements.row[1] > 0 && measurements.row[2] > 0, name);
  assert.ok(measurements.rowHeight < 125, name + ' keeps the summary compact');
  const visible = measurements.row.filter(Boolean);
  assert.ok(Math.abs(visible.reduce((sum, value) => sum + value, 0) - measurements.table) < 5, name);
  for (const span of measurements.spans) assert.equal(span, visible.length, name);
}

for (const site of ['hancho', 'fritz']) {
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
    assert.equal(await local.locator('th[aria-sort=descending]').textContent(), 'Score');
    await preview(page, site + '-list', 1440);
    await rows.nth(25).evaluate(row => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const toolbar = await local.locator('.local-controls').boundingBox();
    const heading = await local.locator('thead th').first().boundingBox();
    assert.ok(Math.abs(toolbar.y) < 1);
    assert.ok(Math.abs(heading.y - toolbar.height) < 1);
    await local.locator('th[data-label=Score] button').click();
    assert.equal(await local.locator('th[aria-sort=ascending]').textContent(), 'Score');
    assert.ok((await rows.first().boundingBox()).y >= toolbar.height);
    await local.locator('th[data-label=Score] button').click();
    await model.locator('.score').click();
    assert.equal(await id(active), qwen);
    assert.equal(await details.locator('.benchmarks li').count(), 2);
    assert.match(await details.textContent(), /Artificial Analysis Intelligence Index for Qwen4 35B A3B/);
    assert.match(await details.textContent(), /IQ3_XXS/);
    await preview(page, site + '-expanded', 1440);
    await preview(page, site + '-narrow', 940);
    await local.locator('.sort-menu').selectOption('Released');
    assert.ok(await local.locator('th[data-label=Released]').isVisible());
    assert.equal(await id(active), qwen);
    await local.locator('.sort-menu').selectOption('Score');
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
    assert.equal(await id(active), qwen);
    const group = local.locator('.group-heading').getByRole('button', { name: 'Qwen', exact: true });
    await group.click();
    assert.equal(await details.count(), 0);
    assert.equal(await local.locator('tr[data-creator=Qwen]').count(), 0);
    await page.reload();
    assert.equal(await group.getAttribute('aria-expanded'), 'false');
    await local.getByRole('button', { name: 'Show Only Qwen', exact: true }).click();
    assert.equal(await model.count(), 1);
    assert.equal(await details.count(), 0);
    assert.equal(await local.locator('.group-heading').count(), 0);
    await local.locator('.shuffle').click();
    const first = await id(active);
    await local.locator('.shuffle').click();
    assert.notEqual(await id(active), first);
    assert.equal(await active.getAttribute('data-creator'), 'Qwen');
    await local.locator('.show-all').click();
    assert.equal(await details.count(), 0);
    await local.locator('.expand-all').click();
    assert.equal(await rows.count(), count);
    await page.locator('.theme button[data-theme=dark]').click();
    await preview(page, site + '-families', 1100);
    await preview(page, site + '-grouped-phone', 390);
    await local.locator('.more').click();
    await preview(page, site + '-filters', 320);
    await local.locator('.more').click();
    await page.setViewportSize({ width: 1100, height: 850 });
    await local.locator('button[value=list]').click();
    await query.fill('M2 Pro');
    assert.equal(await model.count(), 1);
    await query.press('ArrowDown');
    assert.equal(await details.count(), 1);
    await query.fill('no-such-model-123456');
    assert.equal(await rows.count(), 0);
    assert.equal(await details.count(), 0);
    assert.ok(await local.locator('.shuffle').isDisabled());
    await local.locator('.no-matches button').click();
    await model.waitFor();
    await query.fill(qwen);
    await local.locator('.shuffle').click();
    assert.ok(await local.locator('.shuffle').isDisabled());
    await preview(page, site + '-mobile', 390);
    await preview(page, site + '-small', 320);
    await local.locator('.sort-menu').selectOption('Released');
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
  const versions = await rows.evaluateAll(elements => elements.map(row => row.dataset.version ?? null));
  const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  assert.deepEqual(versions, versions.filter(Boolean).sort((a, b) => compare.compare(b, a)).concat(versions.filter(v => !v)));
  for (const column of ['Size', 'Active', 'Popularity', 'Est. RAM', 'Download']) {
    await menu.selectOption({ label: column });
    const sorted = (await values(column)).map(Number).sort((a, b) => a - b);
    if (column === 'Popularity') sorted.reverse();
    assert.deepEqual((await values(column)).map(Number), sorted);
    await local.locator('.reverse').click();
    assert.deepEqual((await values(column)).map(Number), sorted.reverse());
  }
  await local.locator('[name=ram]').selectOption('32');
  await local.locator('.runnable').click();
  await menu.selectOption({ label: 'For This Mac' });
  assert.equal(await local.locator('.group-heading').count(), 2);
  const families = await values('Family');
  assert.equal(new Set(families.slice(0, 3)).size, 3);
  assert.ok((await values('Est. RAM')).every(memory => Number(memory) < 24));
  assert.ok((await values('Mac RAM')).every(memory => Number(memory) <= 32));
  await preview(page, 'hancho-recommendations', 900);
  await local.locator('.runnable').click();
  await local.locator('[name=archive]').click();
  assert.equal(await page.locator('h1').textContent(), 'Archived Models');
  assert.ok(await rows.count() > 0);
  assert.equal(await local.locator('[data-model-id]:not([data-archived])').count(), 0);
  await local.locator('[name=archive]').click();
  await local.locator('.more').click();
  await local.locator('[name=memory]').fill('16');
  await local.locator('[value="Reasoning"]').check();
  await local.locator('[value="Native tools"]').check();
  assert.ok(await rows.count() > 0);
  assert.ok((await values('Est. RAM')).every(memory => Number(memory) <= 16));
  assert.equal(await local.locator('[data-model-id]:not([data-capabilities*="Reasoning"][data-capabilities*="Native tools"])').count(), 0);
});

test('Fritz keeps managed Ollama downloads, library records and remote providers distinct', async t => {
  const page = await catalog(t, 'fritz');
  const local = page.locator('#local');
  const remote = page.locator('#remote');
  const pin = local.locator('[data-model-id="qwen4-35b-a3b-ollama-q4_k_m"]');
  assert.equal(await pin.count(), 1);
  assert.equal(await local.locator('[data-library]').count(), 0);
  await local.locator('[name=ram]').selectOption('32');
  await local.locator('.runnable').click();
  await local.locator('.more').click();
  await local.locator('[name=abliterated]').check();
  await local.locator('button[value=Ollama]').click();
  assert.ok(await local.locator('.runnable').isDisabled());
  assert.ok(await local.locator('[name=abliterated]').isDisabled());
  assert.equal(await local.locator('[name=abliterated]').isChecked(), false);
  assert.equal(await pin.count(), 1);
  assert.ok(await local.locator('[data-library]').count() > 0);
  await local.locator('[name=type]').selectOption('Embedding');
  assert.ok(await local.locator('[data-type=Embedding]').count() > 0);
  assert.equal(await local.locator('[data-model-id]:not([data-type=Embedding])').count(), 0);
  await page.locator('a[href="#remote"]').click();
  assert.equal(await remote.locator('th[aria-sort=descending]').textContent(), 'Released');
  await remote.locator('.more').click();
  await remote.locator('[name=capability]').selectOption('Vision');
  assert.ok(await remote.locator('[data-model-id]').count() > 0);
  assert.equal(await remote.locator('[data-model-id]:not([data-capabilities*="Vision"])').count(), 0);
  await remote.locator('[name=capability]').selectOption('');
  await remote.locator('[name=query]').fill('gpt-6-luna');
  assert.ok(await remote.locator('[data-model-id="gpt-6-luna"]').count() > 0);
  await page.goBack();
  await local.waitFor();
  assert.equal(await local.locator('[name=type]').inputValue(), 'Embedding');
});
