// Ephemeral test keys. No GitHub login or production bucket is involved.
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { encodeBundle } from './bundle.mjs';
import { digest, publishURL } from '../worker/snapshot.mjs';

const signing = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
const signingSecret = Buffer.from(await crypto.subtle.exportKey('pkcs8', signing.privateKey)).toString('base64');
const issuer = 'https://token.actions.githubusercontent.com';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(publicKey), kid: 'ci', alg: 'RS256' };
const revision = 'a'.repeat(40);
const claims = {
  repository: 'gabriel/model-catalog', repository_id: '1512028762', repository_owner_id: '2669',
  ref: 'refs/heads/main', event_name: 'push', run_number: '4', sha: revision, workflow_sha: revision,
  workflow_ref: 'gabriel/model-catalog/.github/workflows/catalog.yml@refs/heads/main',
};

async function release(bundle, overrides = {}, signedBody = bundle, encode = encodeBundle) {
  const body = encode(bundle);
  const hash = await digest(encode(signedBody));
  const token = await new SignJWT({ ...claims, ...overrides }).setProtectedHeader({ alg: 'RS256', kid: 'ci' })
    .setIssuer(issuer).setAudience(`${publishURL}#${hash}`).setIssuedAt().setExpirationTime('2m').sign(privateKey);
  return new Request(publishURL, { method: 'PUT', body, headers: {
    Authorization: `Bearer ${token}`, 'Content-Length': String(Buffer.byteLength(body)), 'X-Catalog-Digest': hash,
  } });
}

export { signing, signingSecret, issuer, jwk, revision, release };
