# Storybook capture → Markdown

Standalone Node ESM CLI (Node 22+); no package registration, UI modifications,
manager automation or additional Storybook engine. Reuses this repository's
Playwright and production Storybook builds, following
`tests/pi-web-storybook/storybook.spec.ts`'s index/direct-iframe approach.
Future universal-ui Storybook can supply its own base URL, IDs and renderer;
this tool does not assume that the concurrently owned `ui/` exists yet.

## Setup and required verification

Existing Git-owned setup is `package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml` and `.github/workflows/ci.yml`. There are no tracked Nix
files in this candidate's base. Follow the existing Node 22 / pnpm 12.18.0 setup:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
node --test scripts/storybook-capture/capture.test.mjs
pnpm run storybook:build
CAPTURE_SOURCE_REVISION="$(git rev-parse HEAD)" node scripts/storybook-capture/verify-real.mjs
```

On a Linux runner missing browser system libraries use the existing Playwright
`install --with-deps chromium` provisioning convention. Alternatively explicitly
set `CAPTURE_BROWSER=/usr/bin/chromium` for both checks on a prepared runner.
The CLI itself uses config `executablePath`, not that test-only environment
variable. No implicit browser PATH lookup. Node's browser tests require a real
browser; they are not skipped when it is unavailable.

Verification performed during implementation: Node 22.23.4, pnpm 12.18.0,
`pnpm install --frozen-lockfile --ignore-scripts`, existing system Chromium,
unit/integration tests and production root Storybook build. The real smoke check
captured `corner-cases--minimal-form` in phone/tablet portrait × light/dark (four
PNGs), checked dimensions, links and that only direct canvas pages loaded. It
cleans disposable payloads from private HOME. Revision verification also passed
all five test groups, including parser-based manager/canvas/private-image URL
regressions for unmatched parentheses/apostrophes and a missing-browser child
process that exits nonzero promptly without leaving its fixture server listening.
Fixture cleanup is registered before browser launch; temporary test payloads use
private HOME as well. These are web viewport results,
not native SwiftUI, mobile keyboard, physical rotation or gesture evidence.
Root stories may have their own theme args: `globals=theme` and CSS color-scheme
only affect stories whose decorators/renderers honor them; the tool records the
requested theme, not a claim that every renderer supports it.

A task-local inspection used `nix shell
github:NixOS/nixpkgs/50ab793786d9de88ee30ec4e4c24fb4236fc2674#ripgrep
--command rg ...` because ripgrep was absent. It is not a runtime dependency;
no project Nix migration or persistent profile installation was made.

## Capture

Put configuration and output **outside Git**, e.g. under private HOME or
`$RUNNER_TEMP`. `outputDir` must have an existing parent and must not already
exist. One run owns one directory; even identical reruns cannot overwrite it.
Example `capture.json` (replace identity/base/output with actual values):

```json
{
  "baseUrl": "http://127.0.0.1:6006/",
  "selection": {"ids": ["corner-cases--minimal-form"]},
  "sizes": ["phone", "tablet", "desktop"],
  "orientations": ["portrait", "landscape"],
  "themes": ["light", "dark"],
  "sourceRevision": "EXACT_GIT_SHA",
  "buildIdentity": "EXACT_DEPLOYMENT_OR_BUILD_DIGEST",
  "renderer": "@storybook/html-vite",
  "outputDir": "/absolute/private/path/new-run",
  "readySelector": "#storybook-root",
  "timeoutMs": 15000,
  "maxCaptures": 100,
  "fixedTime": "2025-01-01T00:00:00Z"
}
```

```sh
node scripts/storybook-capture/capture.mjs list "$HOME/capture.json"
node scripts/storybook-capture/capture.mjs capture "$HOME/capture.json"
```

`list` may enumerate all eligible entries; capture requires an explicit selection.
`selection.tags` requires all given tags; `selection.filter` is case-insensitive
literal substring matching ID/title/name. These intersect `ids`, not union.
Unknown IDs/tags, docs-only IDs, zero matches and `!capture` stories fail before
browser launch. Only `type: story` entries are eligible. No implicit whole-catalog
capture; default budget 100 combinations. Presets are phone 390×844, tablet
768×1024, desktop 900×1440 in portrait; landscape swaps long/short axes. Custom
sizes are `{ "width": 1200, "height": 800 }` (1..4096 CSS pixels).

The explicitly supplied source revision and build identity must identify the
**served build**, not merely the caller's checkout. The manifest additionally
hashes the exact index.json bytes and records browser version, renderer, platform,
readiness, viewport and fixed clock. This does not attest remote deployment bytes;
operators must verify the deployment/build identity (e.g. its `build.json`).

Every combination gets a fresh browser context and isolated direct iframe.
No storage state, real account credentials or runtime services are supplied.
Requests are same-origin, under the supplied base path, GET-only; APIs, extension
runtime, WebSockets and nonstatic fetch/XHR requests are blocked. External fonts
are deliberately blocked too: vendor them in your Storybook instead of granting
host-service access. A blocked request or page error fails that capture.
**This is not a security sandbox for untrusted stories.** Use fixture-only static
builds without host services on that origin. Do not target a production app.

Readiness requires Storybook's `storyFinished` success (including play/afterEach),
a visible ready selector, loaded fonts and images, and two animation frames.
The channel observer targets current Storybook's event contract; unsupported
versions time out visibly rather than silently taking premature screenshots.
Date is fixed, locale/timezone fixed, reduced motion enabled and CSS motion/caret
suppressed. Timers remain active so interactions can finish; arbitrary story
randomness, videos or non-fixture network data are not made deterministic. Supply
deterministic fixtures, and a stronger `readySelector` for async component work
not awaited by play. Captures are viewport-only, not full-page scroll evidence.

`catalog.md` has escaped metadata, individual manager/canvas links, relative PNG
links and explicit complete/partial/failed results. `manifest.json` is the bounded
publication handoff: each successful PNG has filename, byte count, SHA-256 and
story/combination identity. Filenames are a bounded sanitized prefix plus full
identity hash; exclusive writes prevent collisions or traversal/overwrites.
Failures omit image links and retain escaped diagnostics. Partial/failed runs
exit nonzero after writing reports. Startup/configuration/browser-launch failures
exit nonzero and may have no report; never treat missing reports as success.

## Private durable publication handoff (not verified remotely)

No upload occurs automatically. Reuse the approved connection and bounded
create-only **S3 object uploader** documented in
[`docs/s3-connections.md`](../../docs/s3-connections.md), or an externally owned
runner adapter to that supported mechanism. Do not run the browser capture with
host credentials or invent a new application backend. No public bucket/ACL work,
access-control implementation, new signing code, or Actions artifact upload is
part of this tool.

1. The authorized operator supplies connection ID/revision, endpoint/bucket,
   allowed prefix and credentials **externally to the uploader**. Keep them out
   of config, manifest, logs and Documents. Choose a unique run prefix.
2. For each successful manifest entry only, read its exact local filename, verify
   its SHA-256/byte count, then create-only upload as `image/png` to
   `<approved-prefix>/<unique-run>/<file>` using the existing uploader. PNGs are
   bounded to the existing 8 MiB per-object limit. Honor conditional-create errors;
   never retry by enabling overwrites. Verify returned receipts/readback using
   your existing authorized tooling.
3. Write an external JSON receipt map keyed by the manifest's PNG filenames:

```json
{
  "STORY-HASH.png": {
    "sha256": "MATCHING_MANIFEST_SHA256",
    "bytes": 12345,
    "key": "approved-prefix/unique-run/STORY-HASH.png",
    "etag": "SERVICE_RECEIPT",
    "versionId": "SERVICE_VERSION_IF_AVAILABLE",
    "reference": "s3://private-bucket/approved-prefix/unique-run/STORY-HASH.png"
  }
}
```

4. Render the remote-reference report (requires every successful PNG's matching
   receipt; verifies local bytes again, rejects query-bearing/presigned URLs):

```sh
node scripts/storybook-capture/capture.mjs report "$CAPTURE_OUTPUT" "$PRIVATE_RECEIPTS_JSON"
```

This exclusively creates `catalog.remote.md`. `reference` must be an authorized
durable `s3://` locator or credential-free/query-free private HTTPS media resolver
URL, **not only a short-lived presigned link**. S3 locators need a consumer with
an approved S3 resolver; they do not automatically render in ordinary Markdown
viewers. For inline images in nugs, the externally supplied authorized resolver
must support that consumer. No resolver is invented here. Receipt shape/digest
validation is not proof of upload, privacy, read authorization or remote readback;
this tool labels it accordingly. The uploader/operator owns those checks.

Only the compact remote Markdown report is eligible for a nugs Document after
its references resolve for authorized readers. Never put raw PNGs, traces,
diagnostics, base64 payloads or local-only reports in Documents. Do not upload
these files to GitHub Actions artifacts. If no authorized durable resolver is
available, retain the report locally and report publication as blocked.

## Exact future Actions shell invocation (no workflow edits in this lane)

After normal checkout, Node/pnpm locked dependency setup and browser provisioning,
a future owner can run this single foreground step. It uses the existing
Storybook build and bounded static-server smoke driver, with server cleanup inside
one command. No runtime services or artifact action:

```sh
pnpm run storybook:build
CAPTURE_SOURCE_REVISION="$GITHUB_SHA" node scripts/storybook-capture/verify-real.mjs
```

For a maintained served UI Storybook deployment, supply `STORYBOOK_CAPTURE_CONFIG`
externally with its exact build identity and a fresh `$RUNNER_TEMP` output path:

```sh
node scripts/storybook-capture/capture.mjs list "$STORYBOOK_CAPTURE_CONFIG"
node scripts/storybook-capture/capture.mjs capture "$STORYBOOK_CAPTURE_CONFIG"
# External authorized operator/adapter performs steps 1–3 above, then:
node scripts/storybook-capture/capture.mjs report "$CAPTURE_OUTPUT" "$PRIVATE_RECEIPTS_JSON"
# Methodology delivery can submit only catalog.remote.md after resolver validation.
```

No change to task-3hq's unanswered form/history is made. Native evidence and an
optional gallery remain separate follow-ups; independent test/review must qualify
the exact frozen candidate. Private upload could not be exercised without an
approved destination/credentials/resolver and remains explicitly unverified.
