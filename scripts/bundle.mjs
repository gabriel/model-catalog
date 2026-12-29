import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from './database.mjs';
import { databaseFile, files, generatedFiles, stylesAndScript } from '../worker/snapshot.mjs';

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

// The Worker renders the six release candidates from SQLite. Bind their
// tested hashes to the upload without sending any HTML or JSON documents.
export function encodeBundle(bundle) {
  const files = Object.fromEntries(stylesAndScript.map(name => [name, bundle[name]]));
  files[databaseFile] = bundle[databaseFile]?.toString('base64');
  const expected = Object.fromEntries(generatedFiles.map(name => [
    name, typeof bundle[name] === 'string' ? createHash('sha256').update(bundle[name]).digest('hex') : null,
  ]));
  return JSON.stringify({ format: 2, files, expected });
}
