import { publish } from './publish.mjs';
import { currentKey, databaseFile, signedFiles, objectKey, publishURL, stylesAndScript } from './snapshot.mjs';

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.href === publishURL) return publish(request, env.CATALOG, env.CATALOG_SIGNING_KEY);
    const file = fileFor(url.hostname, url.pathname);
    if (!file) return new Response('Not found', { status: 404 });
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const current = await env.CATALOG.get(currentKey);
    if (!current) return new Response('Catalog unavailable', { status: 503 });
    const snapshot = await current.json();
    const version = url.searchParams.get('v');
    const immutable = stylesAndScript.includes(file) && /^[a-f0-9]{64}$/.test(version);
    const hash = immutable ? version : snapshot.files[file];
    if (!hash || (signedFiles.includes(file) && !snapshot.signatures?.[file])) {
      return new Response('Catalog unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const key = objectKey(hash, file);
    const etag = `"${hash}"`;
    const headers = {
      'Content-Type': file === databaseFile ? 'application/vnd.sqlite3' : types[file.split('.').pop()] + '; charset=utf-8',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=300, must-revalidate',
      'X-Catalog-Version': String(snapshot.version), 'X-Catalog-Revision': snapshot.revision,
      'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'ETag, X-Catalog-Version, X-Catalog-Revision',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      ETag: etag,
    };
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
    if (!object) return new Response('Not found', { status: 404 });
    return new Response(head ? null : object.body, { headers });
  },
};
