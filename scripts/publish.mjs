import { setTimeout as pause } from 'node:timers/promises';
import { digest, publishURL } from '../worker/snapshot.mjs';
import { encodeBundle, readBundle } from './bundle.mjs';

// An interrupted response may follow a successful atomic switch. Reuse the
// exact upload so the Worker can acknowledge that run and digest idempotently.
export async function requestJSON(url, init, timeout, request = fetch, wait = pause) {
  const publishing = url === publishURL;
  const label = publishing ? 'Catalog publication' : 'GitHub identity request';
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await request(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (response.ok) return await response.json();
    } catch (error) {
      if (attempt >= 3 || !(error instanceof TypeError || error.name === 'TimeoutError')) throw error;
      response = undefined;
    }
    if (response && (attempt >= 3 || (response.status < 500 && ![408, 429].includes(response.status)))) {
      // Only the publisher's short diagnostics may appear in a workflow log.
      const reason = publishing ? await response.text() : '';
      const detail = /^[A-Za-z][A-Za-z0-9 .-]{1,120}$/.test(reason) ? ' · ' + reason : '';
      throw new Error(`${label} failed (${response.status})${detail}`);
    }
    await response?.body?.cancel();
    console.warn(`${label} interrupted. Retrying attempt ${attempt + 1} of 3.`);
    await wait(attempt * 5000);
  }
}

if (import.meta.main) {
  const body = encodeBundle(readBundle());
  const hash = await digest(body);
  const identity = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  identity.searchParams.set('audience', `${publishURL}#${hash}`);
  const { value } = await requestJSON(identity, {
    headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  }, 15000);
  if (!value) throw new Error('GitHub returned no identity');
  const published = await requestJSON(publishURL, {
    method: 'PUT', body,
    headers: {
      Authorization: `Bearer ${value}`, 'Content-Type': 'application/json',
      'X-Catalog-Digest': hash,
    },
  }, 90000);
  if (published.digest !== hash || published.revision !== process.env.GITHUB_SHA) {
    throw new Error('Published revision differs from the tested snapshot');
  }
  console.log(`Published catalog ${published.version} at ${published.revision}`);
}
