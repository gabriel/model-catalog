import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { readBundle } from './bundle.mjs';
import { digest } from '../worker/snapshot.mjs';

const bundle = readBundle();
const version = String(JSON.parse(bundle['supported-models.json']).catalog_version);
const routes = {
  'getfritz.app': { catalog: 'fritz.html', 'supported-models.json': 'supported-models.json' },
  'hancho.app': { catalog: 'hancho.html', 'models.json': 'models.json', 'hancho-catalog.css': 'hancho-catalog.css' },
  'fritz.rel.me': { 'supported-models.json': 'supported-models.json' },
};
async function check() {
  const revisions = new Set();
  for (const [domain, paths] of Object.entries(routes)) {
    const assets = paths.catalog ? { 'catalog.css': 'catalog.css', 'catalog.mjs': 'catalog.mjs' } : {};
    for (const [path, file] of Object.entries({ ...paths, ...assets })) {
      const hash = await digest(bundle[file]);
      const url = new URL(`https://${domain}/${path}`);
      url.searchParams.set('v', hash);
      url.searchParams.set('check', process.env.GITHUB_SHA ?? String(Date.now()));
      const html = file.endsWith('.html');
      const headers = html ? { Accept: 'text/html,application/xhtml+xml', 'Accept-Encoding': 'gzip' } : {};
      const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
      assert.equal(response.status, 200, url.href);
      if (html) {
        assert.match(response.headers.get('Cache-Control') ?? '', /\bno-transform\b/, url.href);
        assert.equal(response.headers.get('Content-Encoding'), 'gzip', url.href);
      }
      assert.equal(response.headers.get('X-Catalog-Version'), version, url.href);
      const revision = response.headers.get('X-Catalog-Revision');
      assert.match(revision, /^[0-9a-f]{40}$/, url.href);
      if (process.env.GITHUB_SHA) assert.equal(revision, process.env.GITHUB_SHA, url.href);
      revisions.add(revision);
      assert.equal(await digest(await response.text()), hash, url.href);
      if (path.endsWith('.json')) {
        const conditional = await fetch(url, {
          headers: { 'If-None-Match': response.headers.get('ETag') }, signal: AbortSignal.timeout(15000),
        });
        assert.equal(conditional.status, 304, url.href);
      }
    }
  }
  assert.equal(revisions.size, 1, 'The two sites serve different revisions');
  console.log(`Both catalogs, assets and feeds match version ${version} at ${[...revisions][0]}`);
}

for (let attempt = 0; ; attempt++) {
  try {
    await check();
    break;
  } catch (error) {
    if (attempt === 4) throw error;
    console.warn(`Waiting for both sites to reflect the release (${error.message})`);
    await pause(10000);
  }
}
