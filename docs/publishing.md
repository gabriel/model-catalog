# Publishing and recovery

The [catalog workflow](../.github/workflows/catalog.yml) tests both libraries, the importer, the renderer, the deployed URL contracts and the release switch. Only a successful push to `main` or a manual run of that workflow on `main` can publish. The PR job has read-only repository access. There is no app build or app signing step.

The production job downloads the tested artifact. It requests a short-lived GitHub Actions identity with the SHA-256 of that artifact in its audience. The [Worker](../worker/publish.mjs) verifies GitHub's signature, issuer, audience, time limits, repository and owner IDs, workflow path, main branch, event and commit. It has access only to the private `fritz-hancho-model-catalog` R2 bucket. A repository rename, transfer or workflow rename requires updating the allowlist before the change goes live.

Every release has two HTML pages, two JSON feeds and three browser assets. Each file is stored by content hash. After writing every object, the publisher switches one `current.json` pointer using a conditional write. Both domains read the same pointer. Stale runs and interrupted writes cannot supersede a successful release. Old pages can still fetch their original versioned CSS and JavaScript. Ordinary responses may be cached for five minutes.

The [routes](../wrangler.jsonc) cover only catalog paths and their assets, including the legacy Fritz JSON URL. Site homepages, fonts, evaluation reports, downloads, appcasts and update storage remain with the two apps. The Worker has no binding to either update bucket.

## Verify

Run `npm run build` on the deployed commit and `npm run verify:live` to compare all served files with the build and check conditional JSON requests. The live check requests HTML as a browser would and verifies compression and the decoded bytes. HTML uses `no-transform` to keep the [Cloudflare analytics injector](https://developers.cloudflare.com/web-analytics/get-started/) from adding a script that the page's content security policy blocks.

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

Confirm the revision, catalog version and seven file hashes. Activate that pointer with `npx wrangler r2 object put "$bucket/current.json" --remote --file "$directory/restore.json"`. Run the live verification from the restored commit. Fix forward on main before the next automatic release.
