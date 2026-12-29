// Alter a private copy to exercise catalog upgrades and evidence changes.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { database } from './database.mjs';

export function testCatalog(t, edit) {
  const directory = mkdtempSync(join(tmpdir(), 'catalog-release-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'test.sqlite');
  copyFileSync(database, path);
  const db = new DatabaseSync(path);
  try {
    edit(db);
  } finally {
    db.close();
  }
  return path;
}
