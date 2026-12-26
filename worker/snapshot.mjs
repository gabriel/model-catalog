// The same file list and digest algorithm are used by the build, deploy job and Worker.
export const stylesAndScript = ['catalog.css', 'catalog.mjs', 'hancho-catalog.css'];
export const nativeFiles = ['fritz-v1.json', 'hancho-v1.json'];
export const files = [...stylesAndScript, 'fritz.html', 'hancho.html', 'supported-models.json', 'models.json', ...nativeFiles];
export const currentKey = 'current.json';
export const publishURL = 'https://getfritz.app/catalog/_publish';

export async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

export async function hashes(bundle) {
  const pairs = await Promise.all(Object.entries(bundle).map(async ([name, body]) => [name, await digest(body)]));
  return Object.fromEntries(pairs);
}

export function objectKey(hash, file) {
  return `files/${hash}/${file}`;
}
