// Run the same Worker code under Node's test runner. Wrangler imports .wasm
// and .sql as modules in production. The workerd suite tests that entry point.
import { readFileSync } from 'node:fs';
import { sqliteRuntime } from '../worker/sqlite.mjs';
import { createWorker } from '../worker/handler.mjs';

const wasm = new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('sql.js/dist/sql-wasm-browser.wasm'))));
const projection = readFileSync(new URL('../Sources/ModelCatalog/v1.sql', import.meta.url), 'utf8');
const index = readFileSync(new URL('../web/index.sql', import.meta.url), 'utf8');
export const testRuntime = () => sqliteRuntime(wasm, { projection, index });
export default createWorker(testRuntime());
