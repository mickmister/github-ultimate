# Private screenshot summaries

This feature extends `scripts/storybook-capture`, not Expo UI or the frozen webapp.
`selections.json` owns the bounded root/Pi Web selections (currently four captures
each: phone/desktop portrait, light/dark). CI builds both independently, in the
same job that captures/uploads, without feature Actions artifacts. Capture failure
remains a failed step even when its partial/failed report uploads successfully.
Uploader failure also fails the job. Startup failure after static-server setup
writes a failed manifest; build/selection/server failures before setup cannot
claim a report or successful publication.

## Setup and authorization

Reuse Node 22, pnpm 12.18.0 and frozen `pnpm-lock.yaml`; install client dependencies
with `pnpm run pi-web:install` (npm ci using its package lock). There were no tracked
Nix declarations in the base. Existing native Node/pnpm and installed system
Chromium were available; no missing system tool required a new Nix environment.
No profile, trust, credentials or package locks were changed.

`.github/workflows/screenshot-summary.yml` uses the **existing** `S3_CACHE_*`
secret convention inspected in pinned gh-agentic-workflows' S3 proof workflow.
It does not create secrets, grant repository access, provision a bucket, or assume
those secrets have already been shared with this repository. These eight names
must refer to the real approved private destination. Empty configuration fails
closed. Use an approved readable prefix, not public ACLs. Browser capture steps
never receive these secrets. Only the separately bundled TypeScript uploader
gets credentials. It reuses `aws4fetch`, the existing bucket URL validation and
provider detection. No signed response bodies or private destination values are
logged. Upload errors are intentionally sanitized.

Standard endpoints get conditional-create PUTs; B2 gets fresh UUID-key PUTs and
must return a non-null version. Readback is bounded and SHA-256/length checked;
B2 GETs pin and validate that exact version. There is no automatic retry dropping
conditions. Receipts, PNGs, original manifest and durable-link Markdown are verified
before an immutable finalized record becomes discoverable. The record PUT is
also readback checked. A readback/network failure after the final PUT is an
uncertain publication (CI remains failed), not a transactional S3 rollback.

## Links, ordering and viewers

Objects are scoped by repository, exact hashed branch, Storybook, SHA, run,
attempt and UUID. Agent links include SHA, UUID, run number and attempt. A copied
story/capture link reads the exact record, never falls back to latest. Portable
links contain no connection IDs, bucket credentials or presigned-only locators.
Markdown and `publication.json` contain batch/story/capture links. The record
contains exact byte/version receipts. No raw payload is written to nugs Documents.

No mutable latest pointer is used: `records/` keys invert the workflow run number
and attempt, so lexicographic S3 discovery returns newest **started workflow**
first, irrespective of completion order. This defines latest published, not latest
source commit date or current head. Only this workflow writes this namespace;
changing/recreating the workflow and resetting run numbers requires a namespace
migration. Same-run exact duplicate writers have distinct UUIDs, not overwritten
keys. The maintained gallery reads at most one broker page (100 metadata records)
per action, and supports continuation tokens. B2 uses version listings and exact
version reads; ambiguous duplicate record versions are errors. Historical missing
objects and failed uploads never silently become the latest image.

The static Pi Web route is `screenshots/`. It is lazy-loaded and uses the existing
extension/native bridge, not a proxy or a new server. `s3ObjectBrowser` is an
explicit generic-object capability advertised by the browser S3 broker. The
native checkpoint-only implementation is not assigned that capability. An old
extension or unsupported native host is explicitly unavailable. Users select an
approved S3 connection; no implicit alternate destination is tried. Image bytes
are digest/size verified, shown on demand (one image at a time), and Blob URLs are
revoked on capture/batch/connection navigation and unmount. Full-size viewing
uses that same verified Blob. No remote image URL is trusted by the UI.

Repository default inheritance in `hosted/preview-slots.ts` registers
`screenshot-summary` for any selected workspace containing exactly one matching
`mickmister/github-ultimate` remote. Workspace-local matching IDs override defaults,
including `enabled:false`. Other slots (including Expo) remain untouched. The
canonical link carries remote nugs repository/workspace identity. On another
authorized device `WorkspaceReader` resolves a unique local GitHub connection,
loads that manifest, and uses its exact branch, never another workspace's branch.
Current head uses the supported `commitCi` adapter; unavailable authorization is
reported as unavailable, not stale/fresh speculation.

The default shared viewer URL targets the **main branch's maintained Pi Web
export**, under `previews/b-main-0d6e4079e36703eb/pi-web/screenshots/`. This is a
source-owned onboarding default, not evidence that main has deployed this route.
Publish/merge this source and deploy that export before relying on those URLs.
An explicit workspace slot may instead target another deployed maintained route.
Root interactive links use the new `root-storybook/` staging in existing Pages
build; Pi Web Storybook links retain `pi-web-storybooks/<hashed-branch>/` parity.
Both are honestly moving branch links, not commit-pinned deployments.

## Verification and remaining acceptance

Run, preserving exit codes:

```
pnpm install --frozen-lockfile --ignore-scripts
pnpm run pi-web:install
pnpm run check
npm --prefix pi-web/client run typecheck
npm --prefix pi-web/client run lint
pnpm exec vitest run tests/screenshot-summary.test.ts tests/preview-slots.test.ts tests/s3-connections.test.ts
CAPTURE_BROWSER=/usr/bin/chromium node --test scripts/storybook-capture/capture.test.mjs
pnpm run storybook:build
pnpm run pi-web:storybook:build
pnpm run pi-web:build
pnpm exec playwright install chromium
pnpm exec playwright test --config playwright.pi-web.config.ts tests/pi-web/screenshots.spec.ts --project chromium
```

The implementer ran these checks and the capture driver against both built
Storybooks, successfully producing four PNGs each in private HOME. Production
static gallery browser tests use injected bridge/storage fixtures; they are not
live provider acceptance. Tests cover provider conditional/version behavior,
readback corruption, failures before finalization, partial/failed reports,
out-of-order completion ordering, same-SHA reruns, branch isolation and inherited
workspace previews. The production browser test exercises private-byte image
rendering, filtering, navigation, clipboard links and Markdown download.

Outstanding: real configured S3 upload/readback in Actions, extension-authorized
production rendering, deployment/readback of the main viewer route and root
interactive preview, actual other-device workspace discovery, native-device
behavior, and exact-candidate independent tester/review qualification. No shared
root nugs configuration was edited or published. No deployment, registration
side effect, credential provisioning or another role's approval is claimed.

Additional implementer evidence: full `pnpm test` passed (88 files, 631 tests);
parent UI/view-boundary policies passed; direct ast-grep checks of the new Pi Web
views passed. Final focused checks passed (35 tests), as did the existing capture
regressions (5 groups) and the Chromium production-gallery interaction test. The
bundled uploader was exercised with missing live configuration and correctly
exited nonzero without publishing. These observations do not replace review or
live S3/deployment acceptance.
