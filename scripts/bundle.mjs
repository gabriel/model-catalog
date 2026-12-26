import { readFileSync } from 'node:fs';
import { files } from '../worker/snapshot.mjs';

export function readBundle() {
  return Object.fromEntries(files.map(name => [name, readFileSync(new URL(`../dist/${name}`, import.meta.url), 'utf8')]));
}
