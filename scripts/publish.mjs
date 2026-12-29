import { digest, publishURL } from '../worker/snapshot.mjs';
import { encodeBundle, readBundle } from './bundle.mjs';

// This job needs only GitHub's short-lived identity for the tested artifact.
const body = encodeBundle(readBundle());
const hash = await digest(body);
const identity = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
identity.searchParams.set('audience', `${publishURL}#${hash}`);
const response = await fetch(identity, {
  headers: { Authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  redirect: 'error', signal: AbortSignal.timeout(15000),
});
if (!response.ok) throw new Error(`GitHub identity request failed (${response.status})`);
const { value } = await response.json();
if (!value) throw new Error('GitHub returned no identity');
const result = await fetch(publishURL, {
  method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(90000),
  headers: {
    Authorization: `Bearer ${value}`, 'Content-Type': 'application/json',
    'X-Catalog-Digest': hash,
  },
  body,
});
if (!result.ok) throw new Error(`Catalog publication failed (${result.status})`);
const published = await result.json();
if (published.digest !== hash || published.revision !== process.env.GITHUB_SHA) {
  throw new Error('Published revision differs from the tested snapshot');
}
console.log(`Published catalog ${published.version} at ${published.revision}`);
