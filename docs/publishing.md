# Publishing and recovery

The [catalog workflow](../.github/workflows/catalog.yml) tests both libraries, the importer, the renderer, the deployed URL contracts and the release switch. Only a successful push to `main` or a manual run of that workflow on `main` can publish. The PR job has read-only repository access. There is no app build or app signing step.

The production job downloads the tested artifact. It requests a short-lived GitHub Actions identity with the SHA-256 of that artifact in its audience. The [Worker](../worker/publish.mjs) verifies GitHub's signature, issuer, audience, time limits, repository and owner IDs, workflow path, main branch, event and commit. It has access only to the private `fritz-hancho-model-catalog` R2 bucket. A repository rename, transfer or workflow rename requires updating the allowlist before the change goes live.

## What a merge updates

A successful main build updates both catalog pages, styles, browser scripts, search and sort queries, model scores, public JSON feeds and signed native catalogs together. The two apps ship a bundled baseline. Builds that read `catalog_scores` pick up subsequent score changes from the signed database at their next successful refresh. They check on startup and every six hours while open and support manual refresh. An already installed app with older scoring code needs an app update once. App binaries, runtime support, homepages and appcasts follow their own release processes.

Every file is stored by content hash. After writing all objects, the publisher switches one `current.json` pointer using a conditional write. Both domains read the same pointer. Stale runs and interrupted writes cannot supersede a successful release. Old pages can still fetch their original versioned CSS and JavaScript. Ordinary web responses may be cached for five minutes.

## Release checks

1. CI rebuilds [the bundled database](../Sources/ModelCatalog/catalog-v2.sqlite) from reviewed rows and compares every byte. Node SQLite renders both pages and four feeds. Rust independently checks the Hancho selection. Swift reads the release candidates. Site tests compare every listed native chat score and its attribution with the corresponding model on the website.
2. The [upload format](../scripts/bundle.mjs) is version 3. The database remains SQLite v2 and the compatibility feeds remain JSON v1. The upload includes the database, compressed HTML, three assets, a private site plan and six tested output hashes. The plan binds the database digest, presentation labels, SQL, allowed sort columns and native feed policy. It contains no executable JavaScript.
3. PRs and main builds test the upload in an isolated R2 bucket against both the proposed Worker and the separately pinned production Worker. Headless Chrome uses the production Worker with the candidate website. The tests exercise a template, label and SQL change without redeploying the Worker or changing the database.
4. Only the main job obtains an identity bound to the tested upload. The Worker checks the SQLite header, page count, integrity, foreign keys and version. It computes all four JSON files from the database, checks the HTML against the assets and default SQL results, and compares all six hashes with CI. It signs the original database and native feeds before switching the pointer. A repeat of the same run and digest is safe after a lost response. A change to the database or signed feeds requires a higher catalog version.
5. The workflow checks both live hosts, the legacy Fritz JSON route, query orders, file hashes, cache behavior and signatures. A failure before the switch leaves the active snapshot untouched.

## Serving the sites

Wrangler bundles [SQLite WebAssembly](../worker/index.mjs). The existing private R2 bucket is the only storage binding. Source pages and the plan have no public route. On a missing page or JSON object, the Worker can recover the exact HTML from the compressed release or regenerate the feed from SQLite. Recovery checks the original hash before serving any bytes.

The HTML includes the initial order from SQL. Sorting, search, filters, families and Mac RAM use a same-origin `POST /catalog/query`. The Worker checks the page's site-plan digest against the active release before applying row positions. On a cold start it checks both hashes and verifies that the plan names the same database. Each warm isolate reuses a read-only database with an in-memory [website index](../web/index.sql). [Queries](../web/query.mjs) use allowlisted sort expressions and bound values. Visitors cannot supply SQL. Hancho only accepts the local selection.

Search text and selected RAM travel in the request body without cookies. The handler does not store them. Responses use `private, no-store`. A 409 prompts the visitor to reload after a database or query-plan change. If a query fails, the last usable list remains visible.

## Native signing

Both hosts serve the same file at `/catalog/v2.sqlite` with media type `application/vnd.sqlite3`, a content-derived ETag and a base64 Ed25519 signature in `X-Catalog-Signature`. Verify this signature on the raw bytes before opening the file. The signed database carries its own format and release counter. [Client migration](sqlite.md#migrating-a-client) covers version checks and offline storage.

After authenticating a release, the Worker signs the exact UTF-8 bytes of `fritz-v1.json` and `hancho-v1.json` with Ed25519. It stores the signatures in the same release pointer as the file hashes. `/catalog/native-v1.json` sends the host-specific bytes and base64 `X-Catalog-Signature`, including the signed audience and version inside the body. V1 clients persist a single file with a raw 64-byte signature followed by the original JSON. The post-publish job checks the signatures using the public key shipped to both apps.

The private PKCS#8 key lives only in the catalog Worker's `CATALOG_SIGNING_KEY` secret. Preserve it during Worker deployments. CI, the two website Workers and app repositories only need the [public key](../Sources/ModelCatalogUpdates/catalog-key.bin). For planned rotation ship support for the next public key before switching the signing key. If the signing key is lost or compromised, stop publication, replace the trust anchor in a new app release and issue a new signed snapshot with a higher catalog version. Existing clients keep their last verified snapshot when a signature fails.

The [routes](../wrangler.jsonc) cover only catalog paths and their assets, including the legacy Fritz JSON URL. Site homepages, fonts, evaluation reports, downloads, appcasts and update storage remain with the two apps. The Worker has no binding to either update bucket.

## Verify

Run `npm run build` on the deployed commit and `npm run verify:live` to compare all served files with the build and check conditional JSON and SQLite requests. The verifier checks signed bytes on both domains, runs each site's default queries and compares their ordered results to the tested HTML. It checks browser compression and the decoded bytes. HTML uses `no-transform` to keep the [Cloudflare analytics injector](https://developers.cloudflare.com/web-analytics/get-started/) from adding a script that the page's content security policy blocks.

All routes report `X-Catalog-Version` and `X-Catalog-Revision`. Check the Actions summary for the commit. A failure before the switch leaves the old release active. A failed live check after the switch requires inspecting those headers before deciding whether to roll back.

## Operate the Worker

Catalog changes, HTML templates, SQL and feed policy publish through the existing GitHub identity without a Cloudflare deployment token. The Worker accepts the previous producer until the first format 3 release. Subsequent releases must include a site plan.

Changes to routes, request parameters, authentication, signing or the publisher itself need a separate reviewed Worker deployment. Keep the dedicated bucket and signing secret. Prepare a compatible Worker that still handles the active snapshot. From that clean commit run `npm ci --ignore-scripts`, `npm test`, `npm run test:browser`, `npx wrangler deploy --dry-run` and `npm run deploy:worker`. Verify the current release using its original checkout. Update the production Worker commit in the [workflow](../.github/workflows/catalog.yml) to match the deployed code. To test a candidate release locally, install dependencies in both checkouts and run `CATALOG_PUBLISHER_DIR=/path/to/deployed-checkout node --test worker/cloudflare.test.mjs` after building the candidate.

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
