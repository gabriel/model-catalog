// The authenticated release includes a compact source for both immutable
// HTML objects. Limit decompressed bytes even for an authenticated upload.
export async function unpackPages(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '';
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > 16 * 1024 * 1024) throw new Error('Oversized pages');
    text += decoder.decode(chunk, { stream: true });
  }
  const pages = JSON.parse(text + decoder.decode());
  if (Object.keys(pages).length !== 2 || typeof pages['fritz.html'] !== 'string' ||
      typeof pages['hancho.html'] !== 'string') throw new Error('Invalid pages');
  return pages;
}

export function checkPages(site, pages, hashes) {
  for (const name of ['fritz.html', 'hancho.html']) {
    const html = pages[name];
    const hancho = name === 'hancho.html';
    if (!html.includes(`data-snapshot="${site.hash}"`)) throw new Error('Mismatched page snapshot');
    for (const asset of ['catalog.css', 'catalog.mjs', ...(hancho ? ['hancho-catalog.css'] : [])]) {
      if (!html.includes(`"/${asset}?v=${hashes[asset]}"`)) throw new Error('Mismatched page asset');
    }
    for (const area of hancho ? ['local'] : ['local', 'remote']) {
      if (!html.includes(`id="${area}" data-catalog-location data-initial="${site.initial(area, hancho)}"`)) {
        throw new Error('Mismatched initial ordering');
      }
    }
  }
}
