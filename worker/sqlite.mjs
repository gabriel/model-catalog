import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { openSite } from '../web/site.mjs';
import { databaseFile, digest, objectKey } from './snapshot.mjs';

// Wrangler provides the precompiled module. Never compile downloaded code or
// let a request name a file, change the database or submit a SQL statement.
export function sqliteRuntime(wasm, sql) {
  function engine() {
    return initSqlJs({
      useOldExtensionFunctions: false,
      instantiateWasm(imports, done) {
        const instance = new WebAssembly.Instance(wasm, imports);
        done(instance, wasm);
        return instance.exports;
      },
    });
  }

  function open(SQL, bytes, hash, validate = false) {
    const db = new SQL.Database(bytes);
    try {
      if (validate) {
        db.exec('PRAGMA trusted_schema=OFF');
        if (db.exec('PRAGMA integrity_check')[0]?.values[0][0] !== 'ok' ||
            db.exec('PRAGMA foreign_key_check').length) throw new Error('Invalid SQLite snapshot');
      }
      return openSite({
        exec: statement => db.exec(statement),
        run: (statement, args) => db.run(statement, args),
        all(statement, args) {
          const [result] = db.exec(statement, args);
          return result?.values.map(row => Object.fromEntries(result.columns.map((key, i) => [key, row[i]]))) ?? [];
        },
        close: () => db.close(),
      }, sql, hash);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  // Reuse only a fully opened, read-only database, never a pending R2 stream
  // or a request promise. No await between selecting an instance and using it.
  let current;
  return {
    async render(bytes, hashes) {
      const site = open(await engine(), bytes, hashes[databaseFile], true);
      try {
        return site.render(hashes);
      } finally {
        site.close();
      }
    },
    async read(bucket, snapshot, use) {
      const hash = snapshot.files[databaseFile];
      if (!snapshot.signatures?.[databaseFile] || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('No published database');
      if (current?.hash !== hash) {
        const file = await bucket.get(objectKey(hash, databaseFile));
        if (!file || file.size > 8 * 1024 * 1024) throw new Error('No SQLite snapshot');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (await digest(bytes) !== hash) throw new Error('Invalid SQLite object');
        const SQL = await engine();
        if (current?.hash !== hash) {
          const next = open(SQL, bytes, hash);
          current?.close();
          current = next;
        }
      }
      if (current.version !== snapshot.version) throw new Error('Wrong catalog version');
      return use(current);
    },
    close() {
      current?.close();
      current = undefined;
    },
  };
}
