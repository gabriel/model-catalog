import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { getPlatformProxy } from 'wrangler';
import worker from './index.mjs';
import { currentKey, databaseFile, digest, publishURL } from './snapshot.mjs';
import { encodeBundle, readBundle } from '../scripts/bundle.mjs';

const original = readBundle();
const signing = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
const signingSecret = Buffer.from(await crypto.subtle.exportKey('pkcs8', signing.privateKey)).toString('base64');
const issuer = 'https://token.actions.githubusercontent.com';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(publicKey), kid: 'ci', alg: 'RS256' };
const revision = 'a'.repeat(40);
const claims = {
  repository: 'gabriel/model-catalog', repository_id: '1512028762', repository_owner_id: '2669',
  ref: 'refs/heads/main', event_name: 'push', run_number: '4', sha: revision, workflow_sha: revision,
  workflow_ref: 'gabriel/model-catalog/.github/workflows/catalog.yml@refs/heads/main',
};

async function release(bundle, overrides = {}, signedBody = bundle, encode = encodeBundle) {
  const body = encode(bundle);
  const hash = await digest(encode(signedBody));
  const token = await new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: 'RS256', kid: 'ci' })
    .setIssuer(issuer).setAudience(`${publishURL}#${hash}`).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  return new Request(publishURL, { method: 'PUT', body, headers: {
    Authorization: `Bearer ${token}`, 'Content-Length': String(Buffer.byteLength(body)), 'X-Catalog-Digest': hash,
  } });
}

async function store(t) {
  const { env, dispose } = await getPlatformProxy({ persist: false, remoteBindings: false });
  t.after(dispose);
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), issuer + '/.well-known/jwks');
    return Response.json({ keys: [jwk] });
  });
  return { CATALOG: env.CATALOG, CATALOG_SIGNING_KEY: signingSecret };
}

test('publication requires this repository, workflow, branch, audience and payload', async t => {
  const env = await store(t);
  const publish = req => worker.fetch(req, env);
  assert.equal((await publish(new Request(publishURL, { method: 'PUT' }))).status, 401);
  for (const override of [{ repository_id: '42' }, { repository_owner_id: '0' }, { ref: 'refs/heads/other' },
    { event_name: 'pull_request' }, { workflow_ref: 'untrusted' }, { workflow_sha: 'b'.repeat(40) }]) {
    assert.equal((await publish(await release({}, override))).status, 403);
  }
  assert.equal((await publish(await release({ changed: true }, {}, {}))).status, 400);
  assert.equal((await publish(await release({ 'fritz.html': 'partial' }))).status, 400);
  assert.equal(await env.CATALOG.get(currentKey), null);
});

test('HTML keeps its tested bytes on browser navigations and negotiates compression', async t => {
  const env = await store(t);
  assert.equal((await worker.fetch(await release(original), env)).status, 200);
  for (const host of ['getfritz.app', 'hancho.app']) {
    const get = (encoding, extra = {}) => worker.fetch(new Request(`https://${host}/catalog`, {
      headers: { Accept: 'text/html', 'Accept-Encoding': encoding, ...extra },
    }), env);
    const plain = await get('gzip;q=0, identity');
    assert.equal(plain.headers.get('Content-Encoding'), null);
    assert.match(plain.headers.get('Cache-Control'), /\bno-transform\b/);
    assert.equal(plain.headers.get('Vary'), 'Accept-Encoding');
    const compressed = await get('br, gzip, deflate');
    assert.equal(compressed.headers.get('Content-Encoding'), 'gzip');
    assert.equal(compressed.headers.get('ETag'), 'W/' + plain.headers.get('ETag'));
    // Workers applies the requested encoding at the network boundary.
    assert.equal(await compressed.text(), await plain.text());
    const cached = await get('gzip', { 'If-None-Match': compressed.headers.get('ETag') });
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get('ETag'), compressed.headers.get('ETag'));
  }
});

test('both sites switch together, retain old assets and survive interrupted or stale publishes', async t => {
  const env = await store(t);
  const publish = async (bundle, overrides) => worker.fetch(await release(bundle, overrides), env);
  const get = (path, init) => worker.fetch(new Request(`https://${path}`, init), env);
  const first = await publish(original);
  assert.equal(first.status, 200);
  const initial = await first.json();
  assert.equal((await publish(original)).status, 200);
  const next = { ...original, 'catalog.css': '/* next */' };
  const newRevision = 'b'.repeat(40);
  const update = { run_number: '5', sha: newRevision, workflow_sha: newRevision };
  const stale = { ...original, 'supported-models.json': original['supported-models.json'].replace('Apple M2 Pro', 'Other Mac') };
  assert.equal((await publish(stale, update)).status, 409);
  const put = env.CATALOG.put.bind(env.CATALOG);
  const failing = { ...env, CATALOG: {
    get: env.CATALOG.get.bind(env.CATALOG),
    put: (key, ...args) => {
      if (key.endsWith('/hancho.html')) throw new Error('interrupted write');
      return put(key, ...args);
    },
  } };
  await assert.rejects(worker.fetch(await release(next, update), failing), /interrupted write/);
  assert.equal((await get('getfritz.app/catalog')).headers.get('X-Catalog-Revision'), revision);
  assert.equal((await get('hancho.app/catalog')).headers.get('X-Catalog-Revision'), revision);
  assert.equal((await publish(next, update)).status, 200);
  assert.equal((await publish(original)).status, 409);
  for (const [path, file] of [
    ['getfritz.app/catalog', 'fritz.html'], ['hancho.app/catalog/', 'hancho.html'],
    ['getfritz.app/supported-models.json', 'supported-models.json'],
    ['fritz.rel.me/supported-models.json', 'supported-models.json'], ['hancho.app/models.json', 'models.json'],
  ]) {
    const response = await get(path);
    assert.equal(response.headers.get('X-Catalog-Revision'), newRevision);
    assert.equal(await response.text(), original[file]);
    assert.equal(response.headers.get('etag'), `"${await digest(original[file])}"`);
    assert.equal((await get(path, { method: 'POST' })).status, 405);
  }
  assert.equal(await (await get('hancho.app/catalog.css')).text(), next['catalog.css']);
  assert.equal(await (await get('hancho.app/catalog.css?v=' + initial.files['catalog.css'])).text(), original['catalog.css']);
  for (const path of ['hancho.app/supported-models.json', 'getfritz.app/models.json', 'getfritz.app/updates/private',
    'getfritz.app/appcast.xml', 'hancho.app/download', 'hancho.app/catalog/hidden']) {
    assert.equal((await get(path)).status, 404);
  }
});

test('native snapshots verify independently, are app-specific and never switch without signatures', async t => {
  const env = await store(t);
  const publish = async (bundle, secret) => worker.fetch(await release(bundle), { ...env, CATALOG_SIGNING_KEY: secret });
  assert.equal((await publish(original, 'bad key')).status, 503);
  assert.equal(await env.CATALOG.get(currentKey), null);
  assert.equal((await publish({ ...original, 'hancho-v1.json': original['fritz-v1.json'] }, signingSecret)).status, 400);
  assert.equal((await publish(original, signingSecret)).status, 200);
  for (const [host, app] of [['getfritz.app', 'fritz'], ['hancho.app', 'hancho']]) {
    const url = `https://${host}/catalog/native-v1.json`;
    const response = await worker.fetch(new Request(url), env);
    assert.equal(response.status, 200);
    const signature = Buffer.from(response.headers.get('X-Catalog-Signature'), 'base64');
    const bytes = await response.arrayBuffer();
    assert.ok(await crypto.subtle.verify('Ed25519', signing.publicKey, signature, bytes));
    assert.equal(JSON.parse(new TextDecoder().decode(bytes)).native_feed, app);
    new Uint8Array(bytes)[0] ^= 1;
    assert.equal(await crypto.subtle.verify('Ed25519', signing.publicKey, signature, bytes), false);
    const cached = await worker.fetch(new Request(url, { headers: { 'If-None-Match': response.headers.get('etag') } }), env);
    assert.equal(cached.status, 304);
  }
});

test('both sites serve identical signed SQLite bytes and reject an incomplete database release', async t => {
  const env = await store(t);
  const publish = async (bundle, overrides) => worker.fetch(await release(bundle, overrides), env);
  const bytes = original[databaseFile];
  for (const invalid of [undefined, Buffer.from('not a database'), bytes.subarray(0, -1)]) {
    assert.equal((await publish({ ...original, [databaseFile]: invalid })).status, 400);
  }
  for (const offset of [60, 68]) {
    const changed = Buffer.from(bytes);
    changed.writeUInt32BE(1, offset);
    assert.equal((await publish({ ...original, [databaseFile]: changed })).status, 400);
  }
  assert.equal(await env.CATALOG.get(currentKey), null);
  const snapshot = await (await publish(original)).json();
  const hash = await digest(bytes);
  assert.equal(snapshot.files[databaseFile], hash);
  const signature = Buffer.from(snapshot.signatures[databaseFile], 'base64');
  assert.ok(await crypto.subtle.verify('Ed25519', signing.publicKey, signature, bytes));
  for (const host of ['getfritz.app', 'hancho.app']) {
    const request = init => worker.fetch(new Request(`https://${host}/catalog/v2.sqlite`, init), env);
    const response = await request();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Type'), 'application/vnd.sqlite3');
    assert.match(response.headers.get('Content-Disposition'), /attachment; filename="catalog-v2.sqlite"/);
    assert.equal(response.headers.get('X-Catalog-Version'), String(snapshot.version));
    assert.equal(response.headers.get('X-Catalog-Signature'), signature.toString('base64'));
    assert.equal(response.headers.get('ETag'), `"${hash}"`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    const head = await request({ method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    const cached = await request({ headers: { 'If-None-Match': `"${hash}"` } });
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get('X-Catalog-Signature'), signature.toString('base64'));
    assert.equal((await request({ method: 'POST' })).status, 405);
  }
  const changed = Buffer.from(bytes);
  changed[changed.length - 1] ^= 1;
  assert.ok(!await crypto.subtle.verify('Ed25519', signing.publicKey, signature, changed));
  assert.equal((await publish({ ...original, [databaseFile]: changed }, { run_number: '5' })).status, 409);
  delete snapshot.signatures[databaseFile];
  await env.CATALOG.put(currentKey, JSON.stringify(snapshot));
  const unsigned = await worker.fetch(new Request('https://hancho.app/catalog/v2.sqlite'), env);
  assert.equal(unsigned.status, 503);
  assert.equal(unsigned.headers.get('Cache-Control'), 'no-store');
});

test('the Worker can serve a v1-only release during the rollout', async t => {
  const env = await store(t);
  const version = JSON.parse(original['supported-models.json']).catalog_version;
  async function legacyRelease(number, run) {
    const legacy = { ...original };
    delete legacy[databaseFile];
    for (const file of ['supported-models.json', 'fritz-v1.json', 'hancho-v1.json']) {
      const feed = JSON.parse(legacy[file]);
      feed.catalog_version = number;
      legacy[file] = JSON.stringify(feed);
    }
    for (const file of ['fritz.html', 'hancho.html']) {
      legacy[file] = legacy[file].replace(`>Version ${version}</span>`, `>Version ${number}</span>`);
    }
    return release(legacy, { run_number: String(run) }, legacy, JSON.stringify);
  }
  // Another v1 release may land before migration. No version number selects the upload format.
  assert.equal((await worker.fetch(await legacyRelease(version + 1, 4), env)).status, 200);
  await env.CATALOG.delete(currentKey);
  assert.equal((await worker.fetch(await legacyRelease(version - 1, 4), env)).status, 200);
  const get = path => worker.fetch(new Request('https://getfritz.app/catalog/' + path), env);
  assert.equal((await get('native-v1.json')).status, 200);
  assert.equal((await get('v2.sqlite')).status, 503);
  assert.equal((await worker.fetch(await release(original, { run_number: '5' }), env)).status, 200);
  assert.equal((await get('v2.sqlite')).status, 200);
  assert.equal((await worker.fetch(await legacyRelease(version + 1, 6), env)).status, 409);
  const retained = await get('v2.sqlite');
  assert.equal(retained.status, 200);
  assert.equal(retained.headers.get('X-Catalog-Version'), String(version));
});
