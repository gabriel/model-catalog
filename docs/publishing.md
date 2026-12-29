# Publishing and recovery

The [catalog workflow](../.github/workflows/catalog.yml) tests both libraries, the importer, the renderer, the deployed URL contracts and the release switch. Only a successful push to `main` or a manual run of that workflow on `main` can publish. The PR job has read-only repository access. There is no app build or app signing step.

The production job downloads the tested artifact. It requests a short-lived GitHub Actions identity with the SHA-256 of that artifact in its audience. The [Worker](../worker/publish.mjs) verifies GitHub's signature, issuer, audience, time limits, repository and owner IDs, workflow path, main branch, event and commit. It has access only to the private `fritz-hancho-model-catalog` R2 bucket. A repository rename, transfer or workflow rename requires updating the allowlist before the change goes live.

Each v2 release has one shared SQLite database, two HTML pages, two public JSON feeds, two native JSON feeds and three browser assets. Each file is stored by content hash. After writing every object, the publisher switches one `current.json` pointer using a conditional write. Both domains read the same pointer. Stale runs and interrupted writes cannot supersede a successful release. Old pages can still fetch their original versioned CSS and JavaScript. Ordinary web responses may be cached for five minutes.

## SQLite rollout

Deploy the reviewed Worker **before merging the first v2 producer**. The previous Worker accepts only the original nine files. The new Worker can serve the existing pointer and accept another nine-file release until the switch. Until the first database is published, the new route returns 503 with `no-store`. The authenticated v2 upload wraps all ten files in a versioned envelope. After the database goes live, the Worker rejects any publication that would remove it, even at a higher catalog version. The [existing route patterns](../wrangler.jsonc) cover both downloads.

The build compares [the bundled file](../Sources/ModelCatalog/catalog-v2.sqlite) byte for byte with a fresh database made from the reviewed rows. The production job checks the release artifact against the bundle and reads its schema and version before requesting an identity token. Base64 is used only inside the authenticated upload. The Worker checks the file header and page count, then hashes, signs and stores the original bytes.

## Native signing

Both hosts serve the same file at `/catalog/v2.sqlite` with media type `application/vnd.sqlite3`, a content-derived ETag and a base64 Ed25519 signature in `X-Catalog-Signature`. Verify this signature on the raw bytes before opening the file. The signed database carries its own format and release counter. [Client migration](sqlite.md#migrating-a-client) covers version checks and offline storage.

After authenticating a release, the Worker signs the exact UTF-8 bytes of `fritz-v1.json` and `hancho-v1.json` with Ed25519. It stores the signatures in the same release pointer as the file hashes. `/catalog/native-v1.json` sends the host-specific bytes and base64 `X-Catalog-Signature`, including the signed audience and version inside the body. V1 clients persist a single file with a raw 64-byte signature followed by the original JSON. The post-publish job checks the signatures using the public key shipped to both apps.

The private PKCS#8 key lives only in the catalog Worker's `CATALOG_SIGNING_KEY` secret. Preserve it during Worker deployments. CI, the two website Workers and app repositories only need the [public key](../Sources/ModelCatalogUpdates/catalog-key.bin). For planned rotation ship support for the next public key before switching the signing key. If the signing key is lost or compromised, stop publication, replace the trust anchor in a new app release and issue a new signed snapshot with a higher catalog version. Existing clients keep their last verified snapshot when a signature fails.

The [routes](../wrangler.jsonc) cover only catalog paths and their assets, including the legacy Fritz JSON URL. Site homepages, fonts, evaluation reports, downloads, appcasts and update storage remain with the two apps. The Worker has no binding to either update bucket.

## Verify

Run `npm run build` on the deployed commit and `npm run verify:live` to compare all served files with the build and check conditional JSON and SQLite requests. The SQLite comparison uses the bytes on both domains and verifies the detached signature. The live check requests HTML as a browser would and verifies compression and the decoded bytes. HTML uses `no-transform` to keep the [Cloudflare analytics injector](https://developers.cloudflare.com/web-analytics/get-started/) from adding a script that the page's content security policy blocks.

All routes report `X-Catalog-Version` and `X-Catalog-Revision`. Check the Actions summary for the commit. A failure before the switch leaves the old release active. A failed live check after the switch requires inspecting those headers before deciding whether to roll back.

## Operate the Worker

Catalog data, HTML, styles and browser scripts deploy automatically. Changes to route configuration, publisher authentication or serving code require a separate reviewed Worker deployment by a Cloudflare maintainer. Use `npm ci --ignore-scripts`, `npm test`, `npx wrangler deploy --dry-run` and `npm run deploy:worker`. Keep the existing dedicated bucket. Deploy backwards-compatible protocol changes before merging a producer that uses them. Verify both hosts after deployment.

## Restore an earlier release

Prefer a revert PR with a higher catalog version for data changes. For an urgent rollback, stop overlapping publishes, choose a known-good full commit SHA from a successful run and inspect the saved pointer before activating it. In an authenticated maintainer checkout, use a fresh temporary directory.

```sh
bucket=fritz-hancho-model-catalog
directory=$(mktemp -d)
npx wrangler r2 object get "$bucket/current.json" --remote --file "$directory/before.json"
npx wrangler r2 object get "$bucket/history/$revision.json" --remote --file "$directory/restore.json"
cat "$directory/restore.json"
```

Confirm the revision, version, file hashes and signatures for every signed file in that release. Activate that pointer with `npx wrangler r2 object put "$bucket/current.json" --remote --file "$directory/restore.json"`. Run the live verification from the restored commit. Native clients reject rollbacks. To correct a version already accepted by apps, publish a higher version with the restored content.
