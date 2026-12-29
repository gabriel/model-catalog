import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBundle } from '../scripts/bundle.mjs';
import { release, revision, signing } from '../scripts/test-release.mjs';
import { check } from '../scripts/verify-live.mjs';
import { testDeployment } from '../scripts/workerd.mjs';
import { currentKey, databaseFile, digest, generatedFiles, objectKey, planFile } from './snapshot.mjs';

test('the compiled Worker serves and queries the tested SQLite release on both hosts', async t => {
  const bundle = readBundle();
  const worker = await testDeployment(bundle);
  t.after(() => worker.dispose());
  const request = async (url, init) => {
    const response = await worker.dispatchFetch(url, init);
    // Miniflare moves this header after decompression. Production fetch keeps it.
    const encoding = response.headers.get('MF-Content-Encoding');
    if (encoding) response.headers.set('Content-Encoding', encoding);
    return response;
  };
  const bucket = await worker.getR2Bucket('CATALOG');
  const pointer = await (await bucket.get(currentKey)).json();
  const snapshot = await digest(bundle[planFile]);
  assert.equal(pointer.files[planFile], snapshot);
  assert.equal(pointer.files[databaseFile], await digest(bundle[databaseFile]));
  const defaults = { snapshot, area: 'local', column: 'Score', direction: -1 };
  const hancho = 'https://hancho.app';
  const fritz = 'https://getfritz.app';
  const post = (site, filters, headers = {}) => request(site + '/catalog/query', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site, ...headers },
    body: typeof filters === 'string' ? filters : JSON.stringify({ ...defaults, ...filters }),
  });

  // Fail closed on a damaged R2 object before any isolate has a warm database.
  for (const file of [databaseFile, planFile]) {
    const key = objectKey(pointer.files[file], file);
    await bucket.put(key, 'damaged');
    assert.equal((await post(fritz, {})).status, 503);
    await bucket.put(key, bundle[file]);
  }

  // Invalid requests never get to submit expressions or choose a different site's table.
  assert.equal((await request(fritz + '/catalog/query')).status, 405);
  assert.equal((await post('https://fritz.rel.me', {})).status, 404);
  assert.equal((await post(hancho, {}, { Origin: fritz })).status, 403);
  assert.equal((await post(fritz, {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(fritz, ' '.repeat(32769))).status, 413);
  for (const filters of ['{', { area: 'remote', column: 'Model' }, { area: { toString: null } },
    { column: 'constructor' }, { column: 'score desc' }, { sql: 'SELECT 1' }, { direction: 'ASC' }, { required: [{}] },
    { ram: -2 }, { query: 'a'.repeat(513) }, { archive: 'true' }, { column: 'For This Mac' }]) {
    assert.equal((await post(hancho, filters)).status, 400, JSON.stringify(filters));
  }
  assert.equal((await post(hancho, { snapshot: '0'.repeat(64) })).status, 409);

  await check(request, signing.publicKey, revision);

  for (const origin of [hancho, fritz]) {
    const response = await post(origin, { query: 'QWEN4-35B-A3B-IQ3_XXS' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal((await response.json()).total, 1);
    assert.equal((await (await post(origin, { query: "%_'" })).json()).total, 0);
  }

  // A cold HTML or JSON cache can be reconstructed solely from the release
  // pointer and its private objects. Run the production verifier against all six misses.
  for (const file of generatedFiles) await bucket.delete(objectKey(pointer.files[file], file));
  await check(request, signing.publicKey, revision);
});

test('one deployment switches templates, labels and query SQL with no change to native bytes', async t => {
  const bundle = readBundle();
  const worker = await testDeployment(bundle);
  t.after(() => worker.dispose());
  const bucket = await worker.getR2Bucket('CATALOG');
  const active = async () => (await bucket.get(currentKey)).json();
  const before = await active();
  const query = (snapshot, name, column = 'Score') => worker.dispatchFetch('https://hancho.app/catalog/query', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ snapshot, area: 'local', column, direction: -1, query: name }),
  });
  const marker = 'newsearchlabel';
  const old = before.files[planFile];
  assert.equal((await (await query(old, marker)).json()).total, 0);

  // A different CI renderer must be sufficient. Do not rebuild or restart the Worker.
  const next = { ...bundle };
  const plan = JSON.parse(next[planFile]);
  plan.labels.find(row => row.id === 'qwen4-35b-a3b-iq3_xxs').search += ' ' + marker;
  plan.headings.local['Catalog score'] = 'score';
  plan.query = plan.query.replace('instr(search,$q)', "instr(search,replace($q,'alias','newsearchlabel'))");
  next[planFile] = JSON.stringify(plan);
  const key = await digest(next[planFile]);
  for (const name of ['fritz.html', 'hancho.html']) {
    next[name] = next[name].replace(old, key).replace('</title>', ' revised</title>');
  }
  const sha = 'b'.repeat(40);
  const request = await release(next, { sha, workflow_sha: sha, run_number: '5' });
  const result = await worker.dispatchFetch(request.url, {
    method: request.method, headers: Object.fromEntries(request.headers), body: await request.text(),
  });
  assert.equal(result.status, 200, await result.text());
  const after = await active();
  assert.equal(after.revision, sha);
  assert.deepEqual(after.signatures, before.signatures);
  assert.equal(after.files[databaseFile], before.files[databaseFile]);
  assert.equal((await query(old, marker)).status, 409);
  for (const text of [marker, 'alias']) assert.equal((await (await query(key, text, 'Catalog score')).json()).total, 1);
  for (const [host, name] of [['getfritz.app', 'fritz.html'], ['hancho.app', 'hancho.html']]) {
    const get = path => worker.dispatchFetch('https://' + host + path);
    assert.equal((await get('/catalog/site.json')).status, 404);
    assert.equal((await get('/catalog/pages.json.gz')).status, 404);
    await bucket.delete(objectKey(after.files[name], name));
    assert.equal(await (await get('/catalog')).text(), next[name]);
  }
});
