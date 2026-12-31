# Alohak universal UI

Web chat uses the existing protocol-2 credential-host/BrowserChat runtime.
Select an inference connection and writable chat storage. Select a workspace
from the table, then use the selected connections. The table lists published
workspace documents in repositories that your GitHub host connection authorizes.
Filter the table by workspace or repository name. Use Refresh workspaces to retry
discovery after a connection error. Documents setup and preview configuration are
not required. Discovery details explain repositories that could not be read.

These selections can be changed after setup. Restoring a saved chat requires its
original model. If restore reports incompatibility, select the matching inference
connection. Credentials stay in the host. No simulated replies are provided.
Other template settings/model screens are not provider configuration. Native chat
uses the Expo adapter in `src/chat/platform.ts` and does not require GitHub workspace
selection.

`src/chat/controller.ts` owns per-chat handles, subscriptions, drafts and work
above routes. LocalStorage holds only bounded display previews (256 KiB total,
40 catalog entries, 4 windows, up to 80 messages/window, 4096 characters/message).
Writes coalesce at 750 ms; navigation flushes identity immediately. Cache scope
includes repository/workspace, storage identity and both connection IDs/revisions; connection refresh
runs every 15 seconds. Startup validates grants before painting cached content,
then restores the exact checkpoint without waiting for catalog listing. Cached
previews cannot be sent as model context. Catalog authorization and restore are independent gates; both must pass before sending. Missing chats invalidate even late restore events. Eviction never changes remote history.

Unconfirmed work/save errors/interrupted state retain a separate bounded recovery
preview across canonical restore, not replayable model context. Successive failures
merge distinct role/content previews oldest-to-newest, retaining the newest 80;
exact duplicates do not accumulate on repeated flushes. The newest submission
preview replaces a different older submission. Rotation and byte-budget trimming
explicitly mark older evidence as evicted in the recovery notice. This is a display
recovery record, not a canonical transcript or a save-retry payload.
Created chats are exempt from catalog authorization only before their first durable
reference. That reference immediately gates further sends/save retries on a fresh
catalog result; absence, reassignment or list failure invalidates the handle while
retaining unconfirmed recovery evidence. Continue uses
`send(undefined)`; Retry save only retries persistence; Revalidate / restore checks
authorization and canonical state. Drafts are not silently shortened for sending:
the runtime limit is 128 KiB characters, while only 8192 draft/submission characters
can be recovered locally (with disclosure). Previews may be truncated or evicted;
this is not lossless offline recovery. Older chats/messages can be loaded explicitly,
and Reveal canonical content removes text/part preview truncation for that message.
Streaming snapshot reads and screen notifications coalesce at 50 ms; navigation
subscribes separately to catalog changes, not every content delta.
Protocol 2 list/restore still read full canonical objects: no server-side recent
pagination is available, and display limits do not bound remote restore memory.

Use the root preview builder to export web **and** bundle the actual runtime:
`node --experimental-strip-types cli/build-ui-preview.ts`. Standalone Expo export
alone does not supply `extension-runtime.js`. `export:web` and the preview builder
both use `scripts/export-web.mts`: Expo's `single` output is a client-only empty
root, not prerendered screens or hydration. The builder discovers concrete web
routes with Expo Router and copies that same shell to each `route/index.html`.
JS/CSS/assets remain shared at absolute `EXPO_BASE_URL` URLs; logical navigation
still uses ordinary Expo Router pathnames. Unknown routes and missing assets stay
404 (there is no site-wide fallback). Dynamic routes require enumerated data and
currently fail the build explicitly. A fresh staged export replaces only `ui/dist`,
so old prerendered HTML cannot survive a build.
The exported browser test explicitly
intercepts that module with a controlled runtime; it establishes UI/controller
routing and persistence, not live-provider or native acceptance.

## Controlled review canvas pilot

Open **Review canvas pilot** from the existing chat navigation, or `/review-pilot`.
This isolated route uses Excalidraw **0.18.1** inside an Expo DOM component
(WebView on native; ordinary DOM on web). It does not change chat identity,
review authority, submission contracts, or backend storage.

- **Document / Question** focus and activate a live card. Select a word by
  double-clicking (or select within one paragraph), then **Highlight selection**.
  Type a document comment, choose a radio answer and enter a reason. Text anchors
  are offsets plus exact quotes pinned to `sample-review-v1`; stale pins fail
  restoration instead of silently rebinding. Card bodies scroll independently.
- Links in either card focus screenshot **scene IDs**, not shared file IDs or
  old coordinates. Deleted targets report a visible message, including on reload.
- **Screenshot A/B**, then **Pen** draws over ordinary image elements. **Erase**
  and the editor's Undo/Redo controls edit canvas history. Semantic card edits
  are deliberately separate from canvas undo.
- Attachment is **not automatic**: draw fully inside one screenshot, then choose
  **Arrange / attach ink**. Unattached strokes inside exactly one screenshot
  join that screenshot's group. Select that group to move/resize image and ink
  together. Crossing strokes are intentionally not attached. Attach again after
  adding more strokes. Do not ungroup if alignment is required.
- **Save draft** and debounced autosave store a bounded 4 MiB draft under
  `alohak.excalidraw-pilot.v1` in AsyncStorage (localStorage on web). Scope is this
  browser origin/device, **not** account/workspace isolation, canonical review
  submission, backup, cross-tab coordination, or cross-device sync. Other users
  of the same browser profile can see this controlled draft. Restore errors do
  not overwrite it; Retry or explicitly confirm Reset. Before mounting the editor,
  known common/nested/type-specific 0.18.1 fields (including bindings, groups,
  points and image crop/scale) are structurally checked. This is not a complete
  upstream semantic schema or a normalization pass; invalid JSON structures are
  preserved for recovery, not silently repaired. Writes are serialized;
  failed writes retain a Retry save control. Navigating away cannot guarantee
  completion if the OS/browser kills the process.

`pnpm --dir ui run test:pilot` runs focused validation/write-order/retry tests
and is included in UI static CI. After the root preview builder, run
`pnpm --dir ui run test:pilot:browser` for the actual exported editor journey,
including structurally malformed real saved-scene recovery, storage faults, and
all four desktop card-to-surviving-image focus combinations after moving/resizing
both screenshots and reloading. Assertions use actual saved geometry/camera.
`CHROME_PATH` optionally selects installed Chromium.
Set `PILOT_CAPTURE_DIR` only for opt-in local screenshots and videos of controlled
sample content; captures are not ordinary CI prerequisites. The test reads the
canonical non-root prefix from `dist/build.json` and uses the static preview server.

Metro generates `.generated/pilot-editor.css` from the pinned editor stylesheet,
embedding its four UI fonts for both web and native DOM update bundles. This is
asset packaging, not an editor fork. The pilot's cards/screenshots/ink startup
uses no font CDN. Additional canvas text font families still use Excalidraw's
upstream fallback CDN; offline arbitrary canvas-text authoring/export is not
qualified. Custom JSX cards are not rendered by Excalidraw PNG/SVG export.

Native export uses Expo's supported `EXPO_NO_BUNDLE_SPLITTING=1` because its DOM
shared-chunk HTML serializer otherwise fails with `Asset not found: __common…`.
`export:native` limits Metro to two workers and exports iOS, Android and the DOM
bundle together. The actual UI-only EAS update workflow step sets the same flag;
`ui/eas.json` base env passes it to every future UI binary profile's remote
packaging job. Legacy mobile update/build environments are unchanged. Commands,
selected EAS environments, v3 identity/routing and no-retry/receipt checks stay
explicit in their existing workflows. Offline `pnpm run test:release` checks
resolved profiles and actual effective publisher environment; from `ui/`,
`CI=1 EXPO_NO_TELEMETRY=1 node scripts/review-pilot-eas-export.mjs` invokes pinned
EAS `buildBundlesAsync` and the real local Expo exporter, capped at two workers,
without update/build/auth/provider calls. Its fallback argument form is determined
by the installed pnpm CLI resolution (and may include compatibility flags).
Native JS/asset export is **not installed-binary acceptance**.
No signed build/provider call is needed or authorized by this pilot. Physical
phone keyboard, pinch/pan, gesture quality, WebView availability in the installed
binary, and narrow/touch group-resize handles remain unqualified. Browser
390×844 is layout/input emulation, not a phone test; desktop group resize and
history have a real browser witness. Cross-browser and connected-provider
acceptance are separate. Drafts are controlled sample content, not production
review evidence.

## Independent setup and required checks

`ui/` is its own pnpm workspace, deliberately outside the root workspace. Do not
change root manifests to install it. Use Node 22.23.0 (workflow pin), pnpm 12.18.0
and the locked EAS CLI 27.7.2. Vite+ is used for static checks only; Expo/Metro
owns development and exports. No Bun/npm operations or Storybook are required.
The implementation runner supplied Node 22.23.4 and pnpm 12.18.0 already; no Nix
files/lock existed in this repository, so the existing Node/Corepack convention
was retained rather than introducing an unrelated Nix migration.

From the repository root, run directly (failures must propagate):

```sh
pnpm --dir ui install --frozen-lockfile
pnpm --dir ui run check
pnpm --dir ui run test:release
pnpm --dir ui run test:export
pnpm --dir ui run test:keyboard
pnpm --dir ui run test:chat
node --experimental-strip-types cli/build-ui-preview.ts
CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui run export:native
pnpm --dir ui exec playwright install chromium
pnpm --dir ui run test:browser
# Workflow command-path and native fingerprint regressions use root setup:
pnpm install --frozen-lockfile
pnpm exec vitest run tests/mobile-eas.test.ts tests/eas-workflows.test.ts
```

The browser script owns a foreground HTTP server with cleanup, serves the actual
static export, exercises controlled two-chat messaging, navigation and restart at
1440×900 and 390×844. Every page error, console error, failed request and HTTP
error fails the check; no React error filtering. Playwright's browser download is
private HOME state, not a source artifact. Linux browser OS libraries may require
`pnpm --dir ui exec playwright install --with-deps chromium` on a fresh runner.
Vite+ checks application source and the explicit Node script/test projects;
release tests run separately with Node's native type stripping. Optional
dtrace-provider and protobufjs install scripts
are explicitly denied in pnpm-workspace.yaml; EAS CLI help and config tests work
without them. No native SDK is needed for JS exports. Exports do not prove native
compilation, signing, installation, SwiftUI/device behavior or binary acceptance.

### Vite+ checks and measured comparison

`check` and `lint` use **Vite+ 1.8.0**, with type-aware Oxlint and the bundled
tsrs checker. `vite.config.ts` configures React/TypeScript linting. Formatting is
skipped (`--no-fmt`); run `pnpm --dir ui exec vp fmt` explicitly if wanted.
`check:tsc` keeps the original compiler command. `lint:expo` keeps Expo ESLint
for comparison and rules not yet reconciled with Oxlint. Both Vite+ and Expo
lint now have zero-warning baselines, and `check`/`lint` use `--deny-warnings`
to block regressions. Compatibility rules are limited to shared-value
immutability in the native conversation/drawer and deferred Gesture.Pan ref
callbacks in the drawer. The actual render-time conversation ref update moved
to a layout effect; callback dependencies and optional platform-effect promise
handling were repaired. The Node test-call exception does not allow arbitrary
floating promises; a negative probe verified that they still fail checks.

The new `ui-checks.yml` runs checks and release tests on UI push/PR changes.
The manual EAS workflow also picks up the new `check` script. Expo start/export,
Node release tests and Playwright browser tests keep their original commands;
`vp build`/`vp test` do not run Metro/Node test scripts.

Latest tested Vite+ 1.9.0/Oxlint 1.96.0 crashed with SIGILL on this VM even for
`--version`; 1.8.0/Oxlint 1.94.0 works. The VM exposes an older CPU without AVX2,
but the exact cause is unconfirmed. Direct native-binding loading narrowed the
regression to Oxlint 1.95.0 onward, independently of CLI/project configuration.
Both dependency and lockfile are pinned.

Historical adoption measurements (before the zero-warning cleanup): three
sequential rounds, Linux x64, Node 22.23.5, six exposed CPUs (Intel
i7-3720QM model), dependencies installed, fresh processes, no task-result cache,
first sample included, ordinary filesystem caches warm:

| Check | Median | Status in all three runs |
| --- | ---: | --- |
| Original `tsc --noEmit` | 10.731 s | pass |
| Vite+ type check only (`--no-fmt --no-lint`) | 1.667 s | pass |
| Vite+ type-aware lint + type check | 1.662 s | pass, existing warnings |
| Original Expo lint (`--no-cache`) | 15.758 s | fail, existing errors |

Vite+ type checking was **6.4× faster** than tsc here. The full check is within
measurement noise of type-only. Samples in milliseconds: tsc
`[9690,10731,11656]`, vp type-only `[1667,1567,2089]`, vp full
`[1662,1622,1851]`, Expo lint `[15758,14268,15829]`. The Expo comparison is
not equal-rule coverage, and these are not Actions/job/install timings.
Vite+ additionally checks the Node test/script projects. A temporary TS2322
application probe failed as expected and was removed; both release tests passed.

Reproduce with `node --experimental-strip-types ui/scripts/benchmark-checks.mts`
from the repository root after installing UI dependencies. The script records
every status; Expo lint now passes after the cleanup above.

The follow-up web export and strict Chromium smoke passed at 1440px and 390px,
including the then-fixture streaming, sidebar interaction and all main routes. This is historical tooling evidence, not connected-chat acceptance. A default
cold export exceeded the local 180-second bound; limiting Metro to two workers
completed both bundles in about 66 seconds. On this constrained VM use
`CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui exec expo export --platform web --max-workers 2`.

Research: [local installation](https://viteplus.dev/guide/local-cli),
[migration](https://viteplus.dev/guide/migrate),
[checks](https://viteplus.dev/guide/check), and
[linting](https://viteplus.dev/guide/lint). Static-check adoption avoids changing
Expo's Metro pipeline or migrating the unrelated root Vite/Vitest workspace.

## Manual binary release — replaces the existing Alohak

`.github/workflows/ui-build-eas.yml` is manual only, with ios/android/all and
development/preview/production choices. It independently frozen-installs ui,
typechecks, then explicitly runs `pnpm --dir ui exec eas build` with the selected
platform/profile and frozen credentials. This binary
build workflow does not run tests, standalone JS exports or browser setup;
the verification commands above are separate from requesting an EAS binary.
No Actions artifacts or automatic submission are used.
The summary links source and Expo's build/install page, not a raw signed URL.
Raw EAS stdout/stderr (including provisioned device details) is hidden on success
and failure by default in both binary workflows. Only enable
`output_eas_build_to_logs` when deliberately requesting raw diagnostic output.
The legacy mobile `inspect_build` input selects a separate read-only inspection
job; use the Expo dashboard for detailed logs.
Do not dispatch a paid build merely to verify source changes.

Identity matches `mobile/`: iOS bundleIdentifier and Android package
`dev.alohak.mobile`, scheme/slug `alohak`, default project
`c198f19d-590b-4362-85f8-9e48c34db45a`, and its existing Expo account/signing
credentials. Existing repository secrets `EXPO_TOKEN`, `EXPO_PROJECT_ID`, and
`EXPO_OWNER` are required for dispatch; never create a replacement Expo project
or signing identity. Public EXPO_PROJECT_ID/EXPO_OWNER overrides reach both local
Expo resolution and the uploaded eas.json base env via the small shared shell utility; only public
values are written and they are restored afterward. Local offline config can
resolve the default project with no token; dispatch requires explicit secrets.
No .env file is required. Never put EXPO_TOKEN in source or public Expo extras.

Remote app version source and autoIncrement preserve build-number continuity.
`--non-interactive --freeze-credentials` forbids the UI build from updating EAS
credentials; absent/incompatible existing credentials must fail rather than
provision replacements. Existing credentials and matching team/account must be
checked by an authorized release operator. Fingerprint runtime policy and the
existing project update URL isolate the new native runtime; legacy automatic OTA
continues targeting `mobile/`, not ui. Each workflow names its app directory explicitly; there is no UI OTA command. No store submission is configured.

A correctly signed same-ID upgrade **replaces** the installed app and cannot
coexist with it. Identity alone does not establish compatibility of local data,
secure storage/keychain, native plugins or rollback. Authenticated EAS profile
resolution, signing continuity, paid builds, store releases, device acceptance,
and upgrade/data migration remain unverified. Independent reviewers/tester must
qualify the exact host-frozen candidate; implementer checks are not approval.

## Upstream provenance and deliberate changes

Vendored from https://github.com/EvanBacon/chat-template at exactly
`40379fcbc8d57025e09eef77ae129b7b30b100c7`, downloaded as the GitHub codeload
archive. Archive SHA-256:
`6b01b88461ce28fa4127723c090937d692a1cc5c504500e2e73e7aea01a4cdd3`.
`UPSTREAM-FILES.json` records the archive URL and original regular-file digests;
`UPSTREAM-README.md` preserves upstream documentation including its MIT grant.
The archive contains no standalone LICENSE; `LICENSE` reproduces MIT terms with
attribution to Evan Bacon and Expo contributors, not a claim of an upstream file.

Whole useful app source and the complete upstream assets directory are retained,
including native gesture drawer/navigation, SwiftUI/toolbars/menus, iOS glass,
blur/haptics, Android fallbacks, keyboard-aware list/composer, responsive web
sidebar/Radix menus, shared Markdown, settings and capabilities. Deliberate edits:

- Isolated pnpm manifest/workspace/frozen lock replace Bun; pinned EAS/Playwright,
  explicit mdast/Node types and CSS declaration repair strict pnpm type resolution.
- Same-identity dynamic app config, static web output and EAS release profiles.
- Removed template provider hook/dependencies and server API route; chat now uses
  the existing hosted protocol-2 runtime (controlled replacement only in tests).
- Removed fake personal Profile route, stack entry and links; neutral workspace
  label replaces Evan's account identity/email. Unrelated template controls stay.
- Small disclosure component on mocked control groups, no repeated banners.
- Web root supplies Model/Drawer providers and Stack context; settings menu works.
  Web list uses virtualized RN FlatList because upstream Legend List's external
  store lacks an SSR snapshot and produced React #419. Native Legend List stays.
  Streaming subscription now has an explicit empty server snapshot too.
- Added direct release/config/workflow tests and strict exported browser smoke.

Excluded upstream local `.agents/`, `.claude/`, `.vscode/`, skills lock and agent
instructions; `.eas/workflows/` (upstream deployment automation); `.env.example`
(no provider configuration used); Bun lock. No Git metadata, secrets, generated
Expo/native/export output or dependencies belong in the source delivery.
