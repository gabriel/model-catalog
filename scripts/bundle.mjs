import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from './database.mjs';
import { databaseFile, files, generatedFiles, pagesFile, planFile, stylesAndScript } from '../worker/snapshot.mjs';

const path = name => new URL(`../dist/${name}`, import.meta.url);

export function readBundle() {
  const bundle = Object.fromEntries(files.map(name =>
    [name, readFileSync(path(name), name === databaseFile ? null : 'utf8')]));
  // Validate the exact release artifact before requesting a publishing token.
  if (!bundle[databaseFile].equals(readFileSync(database))) {
    throw new Error('Release database differs from the bundled snapshot');
  }
  const db = new DatabaseSync(path(databaseFile), { readOnly: true });
  try {
    const version = JSON.parse(bundle['supported-models.json']).catalog_version;
    if (db.prepare('SELECT catalog_version FROM catalog WHERE schema_version=2').get()?.catalog_version !== version) {
      throw new Error('SQLite catalog differs from the JSON release');
    }
  } finally {
    db.close();
  }
  return bundle;
}

// Keep the reviewed HTML together with its SQL and presentation labels.
// The Worker derives all four JSON files independently from SQLite.
export function encodeBundle(bundle) {
  const files = Object.fromEntries([...stylesAndScript, planFile].map(name => [name, bundle[name]]));
  const pages = { 'fritz.html': bundle['fritz.html'], 'hancho.html': bundle['hancho.html'] };
  files[pagesFile] = gzipSync(JSON.stringify(pages)).toString('base64');
  files[databaseFile] = bundle[databaseFile]?.toString('base64');
  const expected = Object.fromEntries(generatedFiles.map(name => [
    name, typeof bundle[name] === 'string' ? createHash('sha256').update(bundle[name]).digest('hex') : null,
  ]));
  return JSON.stringify({ format: 3, files, expected });
}
