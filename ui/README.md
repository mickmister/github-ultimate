# Alohak universal UI baseline

Connected chat uses the same `PiChatRuntime` / `ChatHandle` API and pinned Pi
Agent core as Pi Web. `shared/pi-chat.ts` owns canonical messages, turn state,
immutable `browser-pi-checkpoint` v2 checkpoints and the existing S3 catalog.
`hosted/pi-chat.ts` only adds browser workflow tools. Native uses `mobile/pi.ts`
directly, never a fabricated deployment URL or a second engine/backend.

## Connect and resume

1. Open **Connections and models**. Existing compatible native metadata and
   SecureStore secrets are read through the original `MobilePiStore` namespaces.
   Custom inference/S3 and ChatGPT/GitHub settings reuse the existing native
   components/services. Missing secrets or changed revisions require explicit
   reconnect; grants and connection IDs are not rewritten by chat discovery.
2. Reload saved connections after editing/sign-in, then explicitly select an
   inference connection/model and S3 bucket/prefix. No default account fallback.
3. Send from chat, or open **saved conversations** for the real S3 catalog.
   Save failures retain the session and show **Retry save**; retry does not resend
   the user turn. Interrupted turns require explicit Continue. Stop cannot undo
   previously completed effects. Save/clear a draft before changing connections.
4. After restart, select the same storage and model and open its catalog entry.
   Existing checkpoint messages, tool receipts and workspace association survive.
   Native does not execute workflow/codemode/source tools; it preserves their
   saved state and displays canonical tool calls/results. Use Pi Web for those
   capabilities. Do not interpret native tool rendering as execution support.

## Browser activation

`pnpm --dir ui run web` and `pnpm --dir ui run export:web` first build the
**existing full Pi Web browser adapter** and its workers into
`ui/public/pi-runtime/`. The web platform module loads that local module before
requesting connections. The extension relay does not inject `piWebExtension`.
The generated runtime directory is ignored source output, copied by Expo into
its static export. Root dependencies must also be frozen-installed because this
build reuses root esbuild, the pinned Pi SDK and Pi Web worker builders. EAS
binary builds remain isolated ui installs and do not run this web-only build.
For direct `expo start`, first run `node ../scripts/build-ui-runtime.mjs` from ui.

Open the served UI over HTTPS (localhost HTTP also works). In the existing
extension connection settings, approve the actual UI origin/subpath for the
selected inference and S3 connections, then reload saved connections in the UI.
No new hosted deployment or native URL is required. Unapproved/disconnected hosts
show empty connections or an actionable bridge error; drafts stay unsubmitted.
Credentials stay in the host. Subpath exports use Expo's `EXPO_BASE_URL` for the
runtime asset URL. Do not publish only the HTML without `pi-runtime/` assets.

The real composer contains no mock attachment/model controls or info icon. Use
Connections and models for the configured provider/model. Other template demos
remain outside this composer. Untouched empty New conversations may be discarded
without S3 writes; drafts, accepted turns and unsaved tool effects still prevent
connection switching. History is storage-scoped and survives model-only selection.

## Qualification and remaining limitations

`pnpm --dir ui run test:session` uses the actual native runtime factory and
`createPiWebRuntime` session adapter with controlled host services. Shared cases
exercise `InferenceConnections.handleNative` / `handleHosted`, HTTP SSE through
the pinned Pi machinery, 401 handling, cancel, failed checkpoint/retry/restart,
connection isolation and no inference replay on save retry. A separate RN-style
Response test exercises the stream shim and canonical unsupported-tool results
through save/restore. Native intentionally has no executable workflow tools.
Checkpoint parsing retains supported Pi response metadata and JSON tool details,
usage and nested-call records, without deserializing executable capabilities.
Old checkpoints remain readable with the same profile/version and S3 paths.

Mounted React tests exercise SessionProvider plus the actual native textarea and
submit components: rejected sends retain drafts; accepted sends clear once;
empty New can switch model/storage/open history offline; model selection retains
history; real unsaved work blocks switching. Native presentation primitives are
explicit headless fixtures. `react-test-renderer` is pinned to React 19.2.3 and
emits its upstream deprecation warning. This is not an installed-device test.

The exported Chromium smoke loads the **built production browser runtime**, not
a fabricated `piWebExtension` global, and uses explicit controlled extension-wire
postMessage replies. It checks configured non-Opus selection, streamed response,
save status, rejected draft retention and routes at desktop/phone widths. This
qualifies the runtime loader and page-side extension transport, **not** a live
installed extension's permission UI or live provider/S3. Existing root core and
transport regressions remain separate tests, not mislabeled native UI tests.

Native streaming uses existing Expo fetch plus a Response stream compatibility
shim. Metro scopes pinned Pi 1.5.2 to portable exports; the attributed
`native/pi-model-helpers.js` helper must be revalidated on Pi upgrades. No live
sign-in/provider/S3 credentials, physical keyboard/OS Back/background interaction,
signed same-ID upgrade/keychain migration, or independently integrated parallel
candidate was tested. Tablet/landscape, split-screen and hardware keyboards still
need device qualification. JS exports do not establish those capabilities.
No paid build/release/OTA or credential provisioning was performed.

## Independent setup and required checks

`ui/` is its own pnpm workspace, deliberately outside the root workspace. Do not
change root manifests to install it. Use Node 22.23.0 (workflow pin), pnpm 12.18.0
and the locked EAS CLI 27.7.2. No Bun/npm operations, Vite adapter or Storybook.
The implementation runner supplied Node 22.23.4 and pnpm 12.18.0 already; no Nix
files/lock existed in this repository, so the existing Node/Corepack convention
was retained rather than introducing an unrelated Nix migration.

From the repository root, run directly (failures must propagate):

```sh
pnpm install --frozen-lockfile
pnpm --dir ui install --frozen-lockfile
pnpm --dir ui run check
pnpm --dir ui run test:session
pnpm --dir ui run test:release
CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui run export:web
CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui run export:native
pnpm --dir ui exec playwright install chromium
pnpm --dir ui run test:browser
# Or use installed Chromium: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
# Legacy helper and native fingerprint regressions use existing root setup:
pnpm install --frozen-lockfile
pnpm exec vitest run tests/mobile-eas.test.ts
```

The browser script owns a foreground HTTP server with cleanup, serves the actual
static export, exercises controlled connected-host chat, unselected draft retention and routes at
1440×900 and 390×844. Every page error, console error, failed request and HTTP
error fails the check; no React error filtering. Playwright's browser download is
private HOME state, not a source artifact. Linux browser OS libraries may require
`pnpm --dir ui exec playwright install --with-deps chromium` on a fresh runner.
TypeScript checks application source; release tests run separately with Node's
native type stripping. Optional dtrace-provider and protobufjs install scripts
are explicitly denied in pnpm-workspace.yaml; EAS CLI help and config tests work
without them. No native SDK is needed for JS exports. Exports do not prove native
compilation, signing, installation, SwiftUI/device behavior or binary acceptance.

## Manual binary release — replaces the existing Alohak

`.github/workflows/ui-build-eas.yml` is manual only, with ios/android/all and
development/preview/production choices. It independently frozen-installs ui,
typechecks, then calls the maintained helper with `EAS_APP_TARGET=ui`. This binary
build workflow does not run tests, standalone JS exports or browser setup;
the verification commands above are separate from requesting an EAS binary.
No Actions artifacts or automatic submission are used.
The summary links source and Expo's build/install page, not a raw signed URL.
Raw EAS stdout/stderr (including provisioned device details) is hidden on success
and failure by default in both binary workflows. Only enable
`output_eas_build_to_logs` when deliberately requesting raw diagnostic output.
Existing-build inspection also omits raw errors/logs unless that input is enabled.
Do not dispatch a paid build merely to verify source changes.

Identity matches `mobile/`: iOS bundleIdentifier and Android package
`dev.alohak.mobile`, scheme/slug `alohak`, default project
`c198f19d-590b-4362-85f8-9e48c34db45a`, and its existing Expo account/signing
credentials. Existing repository secrets `EXPO_TOKEN`, `EXPO_PROJECT_ID`, and
`EXPO_OWNER` are required for dispatch; never create a replacement Expo project
or signing identity. Public EXPO_PROJECT_ID/EXPO_OWNER overrides reach both local
Expo resolution and the uploaded eas.json base env via the helper; only public
values are written and they are restored afterward. Local offline config can
resolve the default project with no token; dispatch requires explicit secrets.
No .env file is required. Never put EXPO_TOKEN in source or public Expo extras.

Remote app version source and autoIncrement preserve build-number continuity.
`--non-interactive --freeze-credentials` forbids the UI build from updating EAS
credentials; absent/incompatible existing credentials must fail rather than
provision replacements. Existing credentials and matching team/account must be
checked by an authorized release operator. Fingerprint runtime policy and the
existing project update URL isolate the new native runtime; legacy automatic OTA
continues targeting `mobile/`, not ui. The helper defaults to mobile, allowlists
only mobile/ui, and forbids UI OTA releases. No store submission is configured.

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
- Replaced initial fixture chat with the shared Pi session/host adapter API; no
  provider credentials or server API route are introduced in the UI.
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

### Conversation navigation admission

New chat in the native drawer, web footer/collapsed rail and conversation catalog
creates a new shared-runtime handle before navigating. Active streaming, unsaved
acknowledged work and nonempty drafts reject switching; the current handle/draft
is retained and the action reports an error. Stop, retry save if needed, and clear
the draft before switching. Opening a saved conversation also navigates only after
successful restore; authentication/storage failures keep the catalog visible.

`pnpm --dir ui test:session` includes a headless actual-native-drawer interaction
with the native runtime and controlled host services. After `export:web`,
`pnpm --dir ui test:browser` checks the real exported UI against controlled
extension-wire replies at desktop/phone widths, including distinct saved session
IDs, draft/busy/failed-save guards and explicit save retry. These fixtures do not
establish live credentials/S3 access, installed-extension permissions, OS keyboard
behavior or signed upgrade/keychain compatibility.
