// The same file list and digest algorithm are used by the build, deploy job and Worker.
export const stylesAndScript = ['catalog.css', 'catalog.mjs', 'hancho-catalog.css'];
export const nativeFiles = ['fritz-v1.json', 'hancho-v1.json'];
export const databaseFile = 'catalog-v2.sqlite';
export const planFile = 'site.json';
export const pagesFile = 'pages.json.gz';
export const signedFiles = [...nativeFiles, databaseFile];
export const generatedFiles = ['fritz.html', 'hancho.html', 'supported-models.json', 'models.json', ...nativeFiles];
export const inputs = [...stylesAndScript, databaseFile];
export const files = [...inputs, planFile, ...generatedFiles];
export const currentKey = 'current.json';
export const publishURL = 'https://getfritz.app/catalog/_publish';

export function bytes(body) {
  return typeof body === 'string' ? new TextEncoder().encode(body) : body;
}

export async function digest(body) {
  const hash = await crypto.subtle.digest('SHA-256', bytes(body));
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

export async function hashes(bundle) {
  const pairs = await Promise.all(Object.entries(bundle).map(async ([name, body]) => [name, await digest(body)]));
  return Object.fromEntries(pairs);
}

export function objectKey(hash, file) {
  return `files/${hash}/${file}`;
}
