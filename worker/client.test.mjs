import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestJSON } from '../scripts/publish.mjs';
import { publishURL } from './snapshot.mjs';

test('temporary failures retry the identical upload with a fresh deadline and a hard limit', async () => {
  const attempts = [], waits = [];
  const request = async (url, init) => {
    assert.equal(url, publishURL);
    assert.equal(init.body, 'tested release');
    assert.equal(init.redirect, 'error');
    attempts.push(init.signal);
    if (attempts.length === 1) throw new TypeError('connection lost');
    if (attempts.length === 2) return new Response('', { status: 503 });
    return Response.json({ version: 56 });
  };
  const result = await requestJSON(publishURL, { body: 'tested release' }, 1000, request, ms => waits.push(ms));
  assert.equal(result.version, 56);
  assert.deepEqual(waits, [5000, 10000]);
  assert.equal(new Set(attempts).size, 3);

  let count = 0;
  await assert.rejects(requestJSON(publishURL, {}, 1000, async () => {
    count++;
    return new Response('', { status: 503 });
  }, () => {}), /failed \(503\)/);
  assert.equal(count, 3);
});

test('a permanent error reports the publisher diagnostic once and keeps identity responses private', async () => {
  const once = () => assert.fail('permanent errors must not retry');
  const reason = 'SQLite rendering differs from the tested release';
  const reject = async () => new Response(reason, { status: 400 });
  await assert.rejects(requestJSON(publishURL, {}, 1000, reject, once), /failed \(400\).*SQLite rendering/);
  await assert.rejects(requestJSON(new URL('https://example.org'), {}, 1000, reject, once),
    { message: 'GitHub identity request failed (400)' });
});
