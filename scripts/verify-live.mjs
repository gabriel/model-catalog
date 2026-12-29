import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { readBundle } from './bundle.mjs';
import { databaseFile, digest, planFile, signedFiles } from '../worker/snapshot.mjs';

const bundle = readBundle();
const publicKey = await crypto.subtle.importKey('raw',
  readFileSync(new URL('../Sources/ModelCatalogUpdates/catalog-key.bin', import.meta.url)), 'Ed25519', false, ['verify']);
const version = String(JSON.parse(bundle['supported-models.json']).catalog_version);
const routes = {
  'getfritz.app': { catalog: 'fritz.html', 'supported-models.json': 'supported-models.json', 'catalog/native-v1.json': 'fritz-v1.json' },
  'hancho.app': { catalog: 'hancho.html', 'models.json': 'models.json', 'hancho-catalog.css': 'hancho-catalog.css', 'catalog/native-v1.json': 'hancho-v1.json' },
  'fritz.rel.me': { 'supported-models.json': 'supported-models.json' },
};
async function checkQueries(request, origin, file, revision) {
  const snapshot = await digest(bundle[planFile]);
  const sections = [...bundle[file].matchAll(/<section id="(local|remote)" data-catalog-location data-initial="([\d,]*)"/g)];
  assert.equal(sections.length, file === 'hancho.html' ? 1 : 2);
  for (const [, area, initial] of sections) {
    const body = {
      snapshot, area, column: area === 'local' ? 'Score' : 'Released', direction: -1,
      source: area === 'local' && file === 'fritz.html' ? 'Local' : '',
    };
    const response = await request(origin + '/catalog/query', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200, origin);
    assert.equal(response.headers.get('X-Catalog-Version'), version, origin);
    assert.equal(response.headers.get('X-Catalog-Revision'), revision, origin);
    assert.equal(response.headers.get('X-Catalog-Database'), await digest(bundle[databaseFile]), origin);
    assert.equal(response.headers.get('X-Catalog-Snapshot'), snapshot, origin);
    assert.match(response.headers.get('Cache-Control'), /\bno-store\b/);
    const { rows, total } = await response.json();
    assert.equal(rows.length, total);
    assert.equal(rows.map(([n]) => n).join(','), initial, origin + ' ' + area);
  }
}

export async function check(request = fetch, key = publicKey, sha = process.env.GITHUB_SHA) {
  const revisions = new Set();
  for (const [domain, paths] of Object.entries(routes)) {
    const assets = paths.catalog ? {
      'catalog.css': 'catalog.css', 'catalog.mjs': 'catalog.mjs', 'catalog/v2.sqlite': databaseFile,
    } : {};
    for (const [path, file] of Object.entries({ ...paths, ...assets })) {
      const hash = await digest(bundle[file]);
      const url = new URL(`https://${domain}/${path}`);
      url.searchParams.set('v', hash);
      url.searchParams.set('check', process.env.GITHUB_SHA ?? String(Date.now()));
      const html = file.endsWith('.html');
      const headers = html ? { Accept: 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip' } : {};
      const response = await request(url.href, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      assert.equal(response.status, 200, url.href);
      if (html) {
        assert.match(response.headers.get('Cache-Control') ?? '', /\bno-transform\b/, url.href);
        assert.equal(response.headers.get('Content-Encoding'), 'gzip', url.href);
      }
      assert.equal(response.headers.get('X-Catalog-Version'), version, url.href);
      const revision = response.headers.get('X-Catalog-Revision');
      assert.match(revision, /^[0-9a-f]{40}$/, url.href);
      if (sha) assert.equal(revision, sha, url.href);
      revisions.add(revision);
      const bytes = await response.arrayBuffer();
      assert.equal(await digest(bytes), hash, url.href);
      if (html) await checkQueries(request, url.origin, file, revision);
      if (file === databaseFile) assert.equal(response.headers.get('Content-Type'), 'application/vnd.sqlite3');
      if (signedFiles.includes(file)) {
        const signature = Buffer.from(response.headers.get('X-Catalog-Signature') ?? '', 'base64');
        assert.ok(await crypto.subtle.verify('Ed25519', key, signature, bytes), url.href);
      }
      if (path.endsWith('.json') || file === databaseFile) {
        const conditional = await request(url.href, {
          headers: { 'If-None-Match': response.headers.get('ETag') }, signal: AbortSignal.timeout(15000),
        });
        assert.equal(conditional.status, 304, url.href);
      }
    }
  }
  assert.equal(revisions.size, 1, 'The two sites serve different revisions');
  console.log(`Both catalogs, SQLite queries, assets and feeds match version ${version} at ${[...revisions][0]}`);
}

if (import.meta.main) for (let attempt = 0; ; attempt++) {
  try {
    await check();
    break;
  } catch (error) {
    if (attempt === 4) throw error;
    console.warn(`Waiting for both sites to reflect the release (${error.message})`);
    await pause(10000);
  }
}
