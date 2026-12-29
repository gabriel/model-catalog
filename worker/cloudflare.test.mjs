import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBundle } from '../scripts/bundle.mjs';
import { revision, signing } from '../scripts/test-release.mjs';
import { check } from '../scripts/verify-live.mjs';
import { testDeployment } from '../scripts/workerd.mjs';
import { currentKey, databaseFile, digest, generatedFiles, objectKey } from './snapshot.mjs';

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
  const release = await (await bucket.get(currentKey)).json();
  const snapshot = await digest(bundle[databaseFile]);
  assert.equal(release.files[databaseFile], snapshot);
  const defaults = { snapshot, area: 'local', column: 'Score', direction: -1 };
  const hancho = 'https://hancho.app';
  const fritz = 'https://getfritz.app';
  const post = (site, filters, headers = {}) => request(site + '/catalog/query', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: site, ...headers },
    body: typeof filters === 'string' ? filters : JSON.stringify({ ...defaults, ...filters }),
  });

  // Invalid requests never get to submit expressions or choose a different site's table.
  assert.equal((await request(fritz + '/catalog/query')).status, 405);
  assert.equal((await post('https://fritz.rel.me', {})).status, 404);
  assert.equal((await post(hancho, {}, { Origin: fritz })).status, 403);
  assert.equal((await post(fritz, {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(fritz, ' '.repeat(32769))).status, 413);
  for (const filters of ['{', { area: 'remote', column: 'Model' }, { area: { toString: null } },
    { column: 'constructor' }, { sql: 'SELECT 1' }, { direction: 'ASC' }, { required: [{}] },
    { ram: -2 }, { query: 'a'.repeat(513) }, { archive: 'true' }, { column: 'For This Mac' }]) {
    assert.equal((await post(hancho, filters)).status, 400, JSON.stringify(filters));
  }
  assert.equal((await post(hancho, { snapshot: '0'.repeat(64) })).status, 409);

  // Fail closed on a damaged R2 object before any isolate has a warm database.
  const key = objectKey(snapshot, databaseFile);
  await bucket.put(key, 'damaged');
  assert.equal((await post(fritz, {})).status, 503);
  await bucket.put(key, bundle[databaseFile]);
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
  // pointer and database. Run the production verifier against all six misses.
  for (const file of generatedFiles) await bucket.delete(objectKey(release.files[file], file));
  await check(request, signing.publicKey, revision);
});
