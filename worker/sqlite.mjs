import initSqlJs from 'sql.js/dist/sql-wasm-browser.js';
import { openSite } from '../web/site.mjs';
import { checkPages, unpackPages } from './pages.mjs';
import { databaseFile, digest, objectKey, pagesFile, planFile } from './snapshot.mjs';

async function readObject(bucket, snapshot, file) {
  const hash = snapshot.files[file];
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid object hash');
  const object = await bucket.get(objectKey(hash, file));
  if (!object || object.size > 8 * 1024 * 1024) throw new Error('Missing catalog object');
  const bytes = new Uint8Array(await object.arrayBuffer());
  if (await digest(bytes) !== hash) throw new Error('Invalid catalog object');
  return bytes;
}

// Only authenticated releases can supply a plan. Query parameters from
// visitors remain bound values and can never select an object or supply SQL.
function readPlan(text, hash) {
  const plan = JSON.parse(text);
  if (plan.database !== hash || !Array.isArray(plan.labels) || !plan.labels.length ||
      !Array.isArray(plan.fields) || !plan.formats || !plan.query.includes('/* order */') ||
      !plan.headings?.local || !plan.headings.remote || !plan.index || !plan.projection || !plan.eligible) throw new Error('Invalid site plan');
  return plan;
}

export function sqliteRuntime(wasm, legacySQL) {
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

  function open(SQL, bytes, hashes, plan, validate = false) {
    const db = new SQL.Database(bytes);
    try {
      if (validate) {
        db.exec('PRAGMA trusted_schema=OFF');
        if (db.exec('PRAGMA integrity_check')[0]?.values[0][0] !== 'ok' ||
            db.exec('PRAGMA foreign_key_check').length) throw new Error('Invalid SQLite snapshot');
      }
      const sql = hashes[planFile] ? readPlan(plan, hashes[databaseFile]) : legacySQL;
      return openSite({
        exec: statement => db.exec(statement),
        run: (statement, args) => db.run(statement, args),
        all(statement, args) {
          const [result] = db.exec(statement, args);
          return result?.values.map(row => Object.fromEntries(result.columns.map((key, i) => [key, row[i]]))) ?? [];
        },
        close: () => db.close(),
      }, sql, hashes[planFile] ?? hashes[databaseFile]);
    } catch (error) {
      db.close();
      throw error;
    }
  }

  // Reuse only a fully opened, read-only database, never a pending R2 stream
  // or a request promise. No await between selecting an instance and using it.
  let current;
  return {
    async render(bundle, hashes) {
      const pages = bundle[pagesFile] && await unpackPages(bundle[pagesFile]);
      const site = open(await engine(), bundle[databaseFile], hashes, bundle[planFile], true);
      try {
        if (pages) checkPages(site, pages, hashes);
        return site.render(hashes, undefined, pages);
      } finally {
        site.close();
      }
    },
    async read(bucket, snapshot, use) {
      const hash = snapshot.files[planFile] ?? snapshot.files[databaseFile];
      if (!snapshot.signatures?.[databaseFile] || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('No published database');
      if (current?.hash !== hash) {
        const [bytes, plan, SQL] = await Promise.all([
          readObject(bucket, snapshot, databaseFile),
          snapshot.files[planFile] && readObject(bucket, snapshot, planFile),
          engine(),
        ]);
        if (current?.hash !== hash) {
          const next = open(SQL, bytes, snapshot.files, plan && new TextDecoder().decode(plan));
          current?.close();
          current = next;
        }
      }
      if (current.version !== snapshot.version) throw new Error('Wrong catalog version');
      return use(current);
    },
    async restore(bucket, snapshot, file) {
      if (file.endsWith('.html') && snapshot.files[pagesFile]) {
        return (await unpackPages(await readObject(bucket, snapshot, pagesFile)))[file];
      }
      return this.read(bucket, snapshot, site => site.renderFile(file, snapshot.files));
    },
    close() {
      current?.close();
      current = undefined;
    },
  };
}
