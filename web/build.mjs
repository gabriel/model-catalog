import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { site } from './render.mjs';
import { database } from '../scripts/database.mjs';
import { hashes, databaseFile, planFile } from '../worker/snapshot.mjs';

const chat = JSON.parse(execFileSync('cargo',
  ['run', '--quiet', '--locked', '--no-default-features', '--features', 'chat', '--bin', 'export-chat'],
  { maxBuffer: 8 * 1024 * 1024 }));
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const files = {
  [planFile]: site.plan(),
  'catalog.css': read('./catalog.css'),
  'catalog.mjs': read('./catalog.mjs'),
  'hancho-catalog.css': read('./hancho.css'),
};
const assets = await hashes(files);
assert.deepEqual(site.chat(), chat, 'SQL results must match the Rust chat export');
Object.assign(files, site.render(assets, chat));
site.close();
mkdirSync('dist', { recursive: true });
copyFileSync(database, 'dist/' + databaseFile);
for (const [name, value] of Object.entries(files)) writeFileSync(`dist/${name}`, value);
console.log(`Catalog ${site.version} · ${chat.length} in-process models`);
