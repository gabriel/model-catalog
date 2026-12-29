import { createRemoteJWKSet, jwtVerify } from 'jose';
import { bytes, currentKey, databaseFile, digest, generatedFiles, hashes, inputs, nativeFiles, objectKey, pagesFile, planFile, publishURL, signedFiles, stylesAndScript } from './snapshot.mjs';

const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`));
const repo = 'gabriel/model-catalog';
const main = 'refs/heads/main';
const workflow = `${repo}/.github/workflows/catalog.yml@${main}`;
const error = (message, status) => new Response(message, { status, headers: { 'Cache-Control': 'no-store' } });

// GitHub signs the content digest as part of the audience. The credential can
// publish only this exact build, only from the reviewed branch and workflow.
async function identity(token, hash) {
  const { payload } = await jwtVerify(token, keys, {
    issuer, audience: `${publishURL}#${hash}`, algorithms: ['RS256'],
    requiredClaims: ['exp', 'iat', 'sha', 'run_number'], maxTokenAge: '10m', clockTolerance: 5,
  });
  const run = Number(payload.run_number);
  if (payload.repository !== repo || payload.repository_id !== '1512028762'
    || payload.repository_owner_id !== '2669' || payload.ref !== main
    || payload.workflow_ref !== workflow || payload.workflow_sha !== payload.sha
    || !['push', 'workflow_dispatch'].includes(payload.event_name)
    || !/^[a-f0-9]{40}$/.test(payload.sha) || !Number.isSafeInteger(run) || run <= 0) return null;
  return { revision: payload.sha, run };
}

// The tested producer checks integrity, foreign keys and the catalog row.
// Reject malformed/truncated uploads before signing or storing any bytes.
function decode(encoded) {
  const binary = atob(encoded);
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  return data;
}

function decodeDatabase(encoded) {
  const data = decode(encoded);
  const header = new DataView(data.buffer);
  if (data.length < 4096 || data.length > 8 * 1024 * 1024
    || new TextDecoder().decode(data.subarray(0, 16)) !== 'SQLite format 3\0'
    || header.getUint16(16) !== 4096 || header.getUint32(28) * 4096 !== data.length
    || header.getUint32(60) !== 2 || header.getUint32(68) !== 0x4d434154) throw new Error();
  return data;
}

// The shared database is signed once. V1 JSON retains its app-specific audience.
async function signNative(bundle, secret) {
  const pkcs8 = Uint8Array.from(atob(secret), byte => byte.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, 'Ed25519', false, ['sign']);
  const signatures = {};
  for (const file of signedFiles) {
    if (!Object.hasOwn(bundle, file)) continue;
    const signature = await crypto.subtle.sign('Ed25519', key, bytes(bundle[file]));
    signatures[file] = btoa(String.fromCharCode(...new Uint8Array(signature)));
  }
  return signatures;
}

export async function publish(request, bucket, signingKey, sqlite) {
  if (request.method !== 'PUT') return error('Method not allowed', 405);
  const token = /^Bearer ([^\s]+)$/.exec(request.headers.get('Authorization'))?.[1];
  const hash = request.headers.get('X-Catalog-Digest');
  if (!token || !/^[a-f0-9]{64}$/.test(hash)) return error('Missing credentials', 401);
  const producer = await identity(token, hash).catch(() => null);
  if (!producer) return error('Unauthorized publication', 403);
  const length = Number(request.headers.get('Content-Length'));
  if (!(length > 0 && length <= 16 * 1024 * 1024)) return error('Invalid upload size', 413);
  const body = await request.text();
  if (await digest(body) !== hash) return error('Digest mismatch', 400);

  const current = await bucket.get(currentKey);
  const active = current && await current.json();
  if (active?.run === producer.run && active.digest === hash) return Response.json(active);
  if (active && active.run >= producer.run) return error('Outdated catalog', 409);

  let bundle, version, tested;
  try {
    // A previous producer can still finish before the first plan is activated.
    const upload = JSON.parse(body);
    const legacy = !Object.hasOwn(upload, 'format');
    if (!legacy && (![2, 3].includes(upload.format) || Object.keys(upload).length !== 3)) throw new Error();
    const planned = upload.format === 3;
    if (!planned && active?.files[planFile]) return error('Cannot remove the published site plan', 409);
    bundle = legacy ? upload : upload.files;
    const required = legacy ? [...stylesAndScript, ...generatedFiles] : planned ? [...inputs, planFile, pagesFile] : inputs;
    if (Object.keys(bundle).length !== required.length ||
      required.some(file => typeof bundle[file] !== 'string' || !bundle[file])) throw new Error();
    if (legacy && active?.files[databaseFile]) return error('Cannot remove the published SQLite catalog', 409);
    if (!legacy) {
      tested = upload.expected;
      if (Object.keys(tested).length !== generatedFiles.length ||
          generatedFiles.some(name => !/^[a-f0-9]{64}$/.test(tested[name]))) throw new Error();
      bundle[databaseFile] = decodeDatabase(bundle[databaseFile]);
      if (planned) {
        bundle[pagesFile] = decode(bundle[pagesFile]);
        if (bytes(bundle[planFile]).length > 8 * 1024 * 1024 || bundle[pagesFile].length > 8 * 1024 * 1024) {
          return error('Website inputs too large', 413);
        }
      }
      const sources = await hashes(bundle);
      const rendered = await sqlite.render(bundle, sources);
      Object.assign(bundle, rendered);
    }
    version = JSON.parse(bundle['supported-models.json']).catalog_version;
    for (const file of nativeFiles) {
      const feed = JSON.parse(bundle[file]);
      if (feed.native_schema !== 1 || feed.catalog_version !== version ||
          file !== `${feed.native_feed}-v1.json` || new TextEncoder().encode(bundle[file]).length > 8 * 1024 * 1024 ||
          !(feed.native_feed === 'hancho' ? feed.models : feed.local_chat?.models)?.length) throw new Error();
    }
    if (!Number.isSafeInteger(version) || version < 1 || !JSON.parse(bundle['models.json']).length ||
      !['fritz.html', 'hancho.html'].every(name => bundle[name].includes(`>Version ${version}</span>`))) throw new Error();
  } catch {
    return error('Invalid catalog snapshot', 400);
  }

  if (active && active.version > version) return error('Outdated catalog', 409);

  const snapshot = { ...producer, version, digest: hash, files: await hashes(bundle) };
  const full = 'supported-models.json';
  if (active?.version === version && active.files[full] !== snapshot.files[full]) {
    return error('Increase the catalog version before changing model data', 409);
  }
  if (active?.version === version && signedFiles.some(name =>
    active.files[name] && active.files[name] !== snapshot.files[name])) {
    return error('Increase the catalog version before changing a native feed', 409);
  }
  if (tested && generatedFiles.some(name => snapshot.files[name] !== tested[name])) {
    return error('SQLite rendering differs from the tested release', 400);
  }
  try {
    snapshot.signatures = await signNative(bundle, signingKey);
  } catch {
    return error('Catalog signing unavailable', 503);
  }
  // Stage immutable objects first. A failed or superseded run cannot expose a partial pair.
  await Promise.all(Object.entries(bundle).map(([name, data]) => bucket.put(objectKey(snapshot.files[name], name), data)));
  const metadata = JSON.stringify(snapshot);
  await bucket.put(`history/${snapshot.revision}.json`, metadata);
  const onlyIf = current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' };
  if (!await bucket.put(currentKey, metadata, { onlyIf })) return error('Concurrent publication', 409);
  return Response.json(snapshot);
}
