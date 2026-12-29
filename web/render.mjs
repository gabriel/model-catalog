// Node entry point. The Cloudflare entry point supplies its own SQLite engine.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { database } from '../scripts/database.mjs';
import { openSite } from './site.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
export const sql = {
  projection: read('../Sources/ModelCatalog/v1.sql'),
  index: read('./index.sql'),
};
export function openNodeSite(path = database) {
  const db = new DatabaseSync(path, { readOnly: true });
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
  try {
    return openSite({
      exec: query => db.exec(query),
      all: (query, args = []) => Array.isArray(args) ? db.prepare(query).all(...args) : db.prepare(query).all(args),
      run: (query, args) => db.prepare(query).run(...args),
      close: () => db.close(),
    }, sql, hash);
  } catch (error) {
    db.close();
    throw error;
  }
}

export const site = openNodeSite();
export const catalog = site.catalog;
export const renderFritz = assets => site.page(false, assets);
export function renderHancho(chat, assets) {
  const pins = site.chat();
  if (pins.length !== chat.length || pins.some(({ id, sha256 }, i) => chat[i].id !== id || chat[i].sha256 !== sha256)) {
    throw new Error('Hancho selection differs from the catalog');
  }
  return site.page(true, assets);
}
export const hanchoFeed = chat => site.hanchoFeed(chat);
