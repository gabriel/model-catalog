import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { catalog, hanchoFeed, renderFritz, renderHancho } from './render.mjs';
import { database } from '../scripts/database.mjs';
import { hashes, databaseFile } from '../worker/snapshot.mjs';
import { nativeFeeds } from './native.mjs';

const chat = JSON.parse(execFileSync('cargo',
  ['run', '--quiet', '--locked', '--no-default-features', '--features', 'chat', '--bin', 'export-chat'],
  { maxBuffer: 8 * 1024 * 1024 }));
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const files = {
  'catalog.css': read('./catalog.css'),
  'catalog.mjs': read('./catalog.mjs'),
  'hancho-catalog.css': read('./hancho.css'),
};
const assets = await hashes(files);
files['fritz.html'] = renderFritz(assets);
files['hancho.html'] = renderHancho(chat, assets);
files['supported-models.json'] = JSON.stringify(catalog, null, 2) + '\n';
files['models.json'] = JSON.stringify(hanchoFeed(chat), null, 2) + '\n';
for (const [app, feed] of Object.entries(nativeFeeds(catalog, chat))) {
  files[`${app}-v1.json`] = JSON.stringify(feed) + '\n';
}
mkdirSync('dist', { recursive: true });
copyFileSync(database, 'dist/' + databaseFile);
for (const [name, value] of Object.entries(files)) writeFileSync(`dist/${name}`, value);
console.log(`Catalog ${catalog.catalog_version} · ${chat.length} in-process models`);
