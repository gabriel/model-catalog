# Publishing and recovery

The [catalog workflow](../.github/workflows/catalog.yml) tests both libraries, the importer, the renderer, the deployed URL contracts and the release switch. Only a successful push to `main` or a manual run of that workflow on `main` can publish. The PR job has read-only repository access. There is no app build or app signing step.

The production job downloads the tested artifact. It requests a short-lived GitHub Actions identity with the SHA-256 of that artifact in its audience. The [Worker](../worker/publish.mjs) verifies GitHub's signature, issuer, audience, time limits, repository and owner IDs, workflow path, main branch, event and commit. It has access only to the private `fritz-hancho-model-catalog` R2 bucket. A repository rename, transfer or workflow rename requires updating the allowlist before the change goes live.

Each v2 release has one shared SQLite database, two HTML pages, two public JSON feeds, two native JSON feeds and three browser assets. Each file is stored by content hash. After writing every object, the publisher switches one `current.json` pointer using a conditional write. Both domains read the same pointer. Stale runs and interrupted writes cannot supersede a successful release. Old pages can still fetch their original versioned CSS and JavaScript. Ordinary web responses may be cached for five minutes.

## SQLite rollout

Deploy the reviewed Worker **before merging the first v2 producer**. The previous Worker accepts only the original nine files. The new Worker can serve the existing pointer and accept another nine-file release until the switch. Before the first database arrives, the SQLite download and valid query requests return 503 with `no-store`. After the switch, the Worker rejects any publication that would remove SQLite, even at a higher catalog version. The [existing routes](../wrangler.jsonc) cover both hosts.

1. CI rebuilds [the bundled database](../Sources/ModelCatalog/catalog-v2.sqlite) from the reviewed rows and compares every byte. Node SQLite renders the two pages and four feeds, and Rust independently checks the Hancho selection. The tests also publish to an isolated R2 bucket with the compiled Worker.
2. The production job checks the database against the bundle and reads its schema and version. The [v2 upload](../scripts/bundle.mjs) carries the SQLite file encoded as base64, three browser assets and the six tested output hashes. The GitHub identity binds that entire upload.
3. The Worker checks the header, page count, SQLite integrity and foreign keys. It renders both pages and all four feeds from the database. Every output hash must match CI before the Worker signs the original SQLite bytes and native feeds and switches the release pointer.

## Serving the sites

Wrangler bundles [SQLite WebAssembly](../worker/index.mjs) and the reviewed SQL with the Worker. The existing private R2 bucket is the only storage binding. HTML and JSON are immutable cached results. On a cache miss the Worker can rebuild just the requested file from SQLite and serves it only if its hash matches the release.

The HTML includes the initial order from SQL. Changes to sorting, search, filters, families or Mac RAM use a same-origin `POST /catalog/query`. The Worker checks the page's database digest against the active release, loads the corresponding object from R2 on a cold start and verifies its hash. It reuses a read-only database and an in-memory [website index](../web/index.sql) per warm isolate. [Queries](../web/query.mjs) use fixed sort expressions and bound values. No visitor can submit SQL. Responses contain row positions, group sizes, fit estimates and counts. Hancho only accepts the local selection.

Search text and selected RAM travel in the request body without cookies. The handler does not store them. Responses use `private, no-store`. A 409 prompts the visitor to reload before applying results from a different database. If a query fails, the last usable list remains visible.

## Native signing

Both hosts serve the same file at `/catalog/v2.sqlite` with media type `application/vnd.sqlite3`, a content-derived ETag and a base64 Ed25519 signature in `X-Catalog-Signature`. Verify this signature on the raw bytes before opening the file. The signed database carries its own format and release counter. [Client migration](sqlite.md#migrating-a-client) covers version checks and offline storage.

After authenticating a release, the Worker signs the exact UTF-8 bytes of `fritz-v1.json` and `hancho-v1.json` with Ed25519. It stores the signatures in the same release pointer as the file hashes. `/catalog/native-v1.json` sends the host-specific bytes and base64 `X-Catalog-Signature`, including the signed audience and version inside the body. V1 clients persist a single file with a raw 64-byte signature followed by the original JSON. The post-publish job checks the signatures using the public key shipped to both apps.

The private PKCS#8 key lives only in the catalog Worker's `CATALOG_SIGNING_KEY` secret. Preserve it during Worker deployments. CI, the two website Workers and app repositories only need the [public key](../Sources/ModelCatalogUpdates/catalog-key.bin). For planned rotation ship support for the next public key before switching the signing key. If the signing key is lost or compromised, stop publication, replace the trust anchor in a new app release and issue a new signed snapshot with a higher catalog version. Existing clients keep their last verified snapshot when a signature fails.

The [routes](../wrangler.jsonc) cover only catalog paths and their assets, including the legacy Fritz JSON URL. Site homepages, fonts, evaluation reports, downloads, appcasts and update storage remain with the two apps. The Worker has no binding to either update bucket.

## Verify

Run `npm run build` on the deployed commit and `npm run verify:live` to compare all served files with the build and check conditional JSON and SQLite requests. The verifier checks signed bytes on both domains, runs each site's default queries and compares their ordered results to the tested HTML. It checks browser compression and the decoded bytes. HTML uses `no-transform` to keep the [Cloudflare analytics injector](https://developers.cloudflare.com/web-analytics/get-started/) from adding a script that the page's content security policy blocks.

All routes report `X-Catalog-Version` and `X-Catalog-Revision`. Check the Actions summary for the commit. A failure before the switch leaves the old release active. A failed live check after the switch requires inspecting those headers before deciding whether to roll back.

## Operate the Worker

The workflow publishes catalog data, styles and browser scripts automatically. Changes to the HTML renderer, SQL, feed policy, routes, authentication or Worker code require a separate reviewed Worker deployment by a Cloudflare maintainer. Use `npm ci --ignore-scripts`, `npm test`, `npm run test:browser`, `npx wrangler deploy --dry-run` and `npm run deploy:worker`. Keep the existing dedicated bucket and signing secret. Deploy compatible changes before merging the producer that uses them. Verify both hosts after publication.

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
