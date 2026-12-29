// Compile the real Wrangler entry point with its SQL and Wasm modules, and
// run it against an isolated R2 bucket. No external requests or live routes.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { issuer, jwk, signingSecret, release } from './test-release.mjs';

// Exercise the candidate upload and verifier against the Worker in production,
// even when its source differs from the revision that built the website.
const publisher = process.env.CATALOG_PUBLISHER_DIR ?? '.';

function manifest() {
  const root = mkdtempSync(join(tmpdir(), 'catalog-worker-'));
  try {
    execFileSync('node_modules/.bin/wrangler', ['deploy', '--dry-run', '--outdir', root], {
      cwd: publisher,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    const modules = {};
    for (const name of readdirSync(root)) {
      if (!/\.(js|sql|wasm)$/.test(name)) continue;
      const type = name.endsWith('.sql') ? 'text' : name.endsWith('.wasm') ? 'wasm' : 'esm';
      modules[name] = { type, contents: readFileSync(join(root, name)) };
    }
    return { mainModule: 'index.js', modulesRoot: root, modules };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export async function testDeployment(bundle) {
  const config = JSON.parse(readFileSync(join(publisher, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const instance = new Miniflare({
    cf: false, enableDevRegistry: false, logRequests: false, telemetry: { enabled: false },
    workers: [{
      config: {
        name: config.name, compatibilityDate: config.compatibility_date, manifest: manifest(),
        env: {
          CATALOG_SIGNING_KEY: { type: 'text', value: signingSecret },
          CATALOG: { type: 'r2', name: 'test-catalog' },
        },
      },
      dev: { outboundService: { type: 'fetcher', handler(request) {
        if (request.url !== issuer + '/.well-known/jwks') throw new Error('Unexpected outbound request');
        return Response.json({ keys: [jwk] });
      } } },
    }],
  });
  try {
    const request = await release(bundle);
    const response = await instance.dispatchFetch(request.url, {
      method: request.method, headers: Object.fromEntries(request.headers), body: await request.text(),
    });
    if (!response.ok) throw new Error(`Worker publication failed (${response.status}): ${await response.text()}`);
    return instance;
  } catch (error) {
    await instance.dispose();
    throw error;
  }
}
