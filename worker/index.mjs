import sqlite from 'sql.js/dist/sql-wasm-browser.wasm';
import projection from '../Sources/ModelCatalog/v1.sql';
import index from '../web/index.sql';
import { sqliteRuntime } from './sqlite.mjs';
import { createWorker } from './handler.mjs';

export default createWorker(sqliteRuntime(sqlite, { projection, index }));
