import { publish } from './publish.mjs';
import { parameters, InvalidQuery } from '../web/query.mjs';
import { currentKey, databaseFile, digest, generatedFiles, signedFiles, objectKey, planFile, publishURL, stylesAndScript } from './snapshot.mjs';

const types = {
  html: 'text/html', json: 'application/json', mjs: 'text/javascript', css: 'text/css',
};

function fileFor(host, path) {
  const fritz = host === 'getfritz.app';
  if (host === 'fritz.rel.me' && path === '/supported-models.json') return 'supported-models.json';
  if (!fritz && host !== 'hancho.app') return null;
  if (path === '/catalog/v2.sqlite') return databaseFile;
  if (path === '/catalog/native-v1.json') return fritz ? 'fritz-v1.json' : 'hancho-v1.json';
  if (['/catalog', '/catalog/', '/catalog.html'].includes(path)) return fritz ? 'fritz.html' : 'hancho.html';
  if (path === '/catalog.css' || path === '/catalog.mjs') return path.slice(1);
  if (fritz && path === '/supported-models.json') return 'supported-models.json';
  if (!fritz && (path === '/models.json' || path === '/hancho-catalog.css')) return path.slice(1);
  return null;
}

const unavailable = () => new Response('Catalog unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });

async function query(request, bucket, sqlite, site) {
  const fail = (status, text) => new Response(text, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415, 'Expected JSON');
  // Only the browser's own site may submit filters. Never reflect inputs in errors or URLs.
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail(403, 'Wrong site');
  const limit = 32768;
  if (Number(request.headers.get('Content-Length')) > limit) return fail(413, 'Filters too large');
  // A streamed body need not have a Content-Length. Enforce the same byte
  // limit before parsing anything or opening the database.
  const body = new Uint8Array(limit);
  let length = 0;
  for await (const chunk of request.body ?? []) {
    if (length + chunk.byteLength > limit) return fail(413, 'Filters too large');
    body.set(chunk, length);
    length += chunk.byteLength;
  }
  let input, params;
  try {
    input = JSON.parse(new TextDecoder().decode(body.subarray(0, length)));
    params = parameters(site, input);
    if (typeof input.snapshot !== 'string' || !/^[a-f0-9]{64}$/.test(input.snapshot)) throw new InvalidQuery();
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof InvalidQuery) return fail(400, 'Invalid filters');
    throw error;
  }
  const current = await bucket.get(currentKey);
  if (!current) return unavailable();
  const snapshot = await current.json();
  const hash = snapshot.files[databaseFile];
  if (!hash) return unavailable();
  const key = snapshot.files[planFile] ?? hash;
  if (input.snapshot !== key) return fail(409, 'Catalog updated');
  try {
    const result = await sqlite.read(bucket, snapshot, db => db.query(params));
    return Response.json(result, { headers: {
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'X-Catalog-Version': String(snapshot.version), 'X-Catalog-Revision': snapshot.revision,
      'X-Catalog-Database': hash, 'X-Catalog-Snapshot': key,
    } });
  } catch (error) {
    if (error instanceof InvalidQuery) return fail(400, 'Invalid filters');
    return unavailable();
  }
}

export function createWorker(sqlite) {
  return { async fetch(request, env) {
    const url = new URL(request.url);
    if (url.href === publishURL) return publish(request, env.CATALOG, env.CATALOG_SIGNING_KEY, sqlite);
    if (url.pathname === '/catalog/query' && ['getfritz.app', 'hancho.app'].includes(url.hostname)) {
      return query(request, env.CATALOG, sqlite, url.hostname === 'hancho.app' ? 'hancho' : 'fritz');
    }
    const file = fileFor(url.hostname, url.pathname);
    if (!file) return new Response('Not found', { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const current = await env.CATALOG.get(currentKey);
    if (!current) return unavailable();
    const snapshot = await current.json();
    const version = url.searchParams.get('v');
    const immutable = stylesAndScript.includes(file) && /^[a-f0-9]{64}$/.test(version);
    const hash = immutable ? version : snapshot.files[file];
    if (!hash || (signedFiles.includes(file) && !snapshot.signatures?.[file])) {
      return unavailable();
    }
    const key = objectKey(hash, file);
    const etag = `"${hash}"`;
    const headers = {
      'Content-Type': file === databaseFile ? 'application/vnd.sqlite3' : types[file.split('.').pop()] + '; charset=utf-8',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300, must-revalidate',
      'X-Catalog-Version': String(snapshot.version), 'X-Catalog-Revision': snapshot.revision,
      'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, X-Catalog-Version, X-Catalog-Revision',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      ETag: etag,
    };
    if (snapshot.files[databaseFile]) headers['X-Catalog-Database'] = snapshot.files[databaseFile];
    if (signedFiles.includes(file)) {
      headers['X-Catalog-Signature'] = snapshot.signatures[file];
      headers['Access-Control-Expose-Headers'] += ', X-Catalog-Signature';
      headers['Cache-Control'] = 'private, no-cache, must-revalidate';
    }
    if (file === databaseFile) {
      headers['Content-Disposition'] = `attachment; filename="${databaseFile}"`;
      headers['Cache-Control'] += ', no-transform';
    }
    if (file.endsWith('.html')) {
      // Browser navigations can otherwise receive an injected script blocked by
      // our CSP, changing the page after we computed the hash. Workers can gzip
      // the original HTML even when the edge must leave the response alone.
      headers['Cache-Control'] += ', no-transform';
      headers.Vary = 'Accept-Encoding';
      const accepted = request.cf?.clientAcceptEncoding ?? request.headers.get('Accept-Encoding') ?? '';
      if (accepted.split(',').some(value => value.trim().toLowerCase() === 'gzip')) {
        headers['Content-Encoding'] = 'gzip';
        headers.ETag = 'W/' + etag;
      }
    }
    const validators = request.headers.get('If-None-Match')?.split(',').map(tag => tag.trim().replace(/^W\//, ''));
    if (validators?.includes('*') || validators?.includes(etag)) {
      if (hash !== snapshot.files[file] && !await env.CATALOG.head(key)) return new Response('Not found', { status: 404 });
      return new Response(null, { status: 304, headers });
    }
    const head = request.method === 'HEAD';
    const object = head ? await env.CATALOG.head(key) : await env.CATALOG.get(key);
    if (object) return new Response(head ? null : object.body, { headers });
    // HTML and compatibility feeds are immutable render caches. Only serve a
    // reconstruction from this exact release if it matches the tested hash.
    if (!snapshot.files[databaseFile] || !generatedFiles.includes(file)) {
      return new Response('Not found', { status: 404 });
    }
    try {
      const body = await sqlite.restore(env.CATALOG, snapshot, file);
      if (await digest(body) !== hash) return unavailable();
      return new Response(head ? null : body, { headers });
    } catch {
      return unavailable();
    }
  } };
}
