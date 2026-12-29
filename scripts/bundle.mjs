import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from './database.mjs';
import { databaseFile, files } from '../worker/snapshot.mjs';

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

// Only the authenticated upload uses base64. Storage, digests, signatures,
// ETags and downloads use the original SQLite bytes.
export function encodeBundle(bundle) {
  return JSON.stringify({
    format: 2,
    files: { ...bundle, [databaseFile]: bundle[databaseFile]?.toString('base64') },
  });
}
