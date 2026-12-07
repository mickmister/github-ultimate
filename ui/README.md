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

On web, load through an existing approved Pi Web/extension host exposing protocol
2 `piWebExtension`. A standalone Pages preview explicitly reports no host and
retains rejected drafts; it never falls back to fixture networking. Browser
credentials stay in the host. Other template capability/attachment demos remain
marked as mocks; the real composer has no info icon.

## Qualification and remaining limitations

Controlled tests exercise the real Pi engine with fixture inference/storage,
including both adapter constructors, save failure/retry/restart and model/storage
isolation. They are not live-provider/S3 or device evidence. Expo web/iOS/Android
JS exports and a disconnected desktop/phone browser smoke passed. Native streaming
uses existing Expo fetch plus a Response stream compatibility shim. Metro scopes
the pinned Pi 1.5.2 SDK to its portable exports; `native/pi-model-helpers.js` is a
small attributed upstream helper copy and must be revalidated on Pi upgrades.

No signed-device interaction, same-ID upgrade/keychain migration, native keyboard
acceptance, live sign-in, provider/S3 or independent merged-candidate review was
performed here. Full Pi Web build requires its separate `pi-web/client` install;
the existing runtime browser bundle/portability check passed independently.
Parallel keyboard/preview/gallery/EAS work must be qualified after integration.
No paid build/release/OTA or credential provisioning was requested.

## Independent setup and required checks

`ui/` is its own pnpm workspace, deliberately outside the root workspace. Do not
change root manifests to install it. Use Node 22.23.0 (workflow pin), pnpm 12.18.0
and the locked EAS CLI 27.7.2. No Bun/npm operations, Vite adapter or Storybook.
The implementation runner supplied Node 22.23.4 and pnpm 12.18.0 already; no Nix
files/lock existed in this repository, so the existing Node/Corepack convention
was retained rather than introducing an unrelated Nix migration.

From the repository root, run directly (failures must propagate):

```sh
pnpm --dir ui install --frozen-lockfile
pnpm --dir ui run check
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
static export, exercises disconnected-host draft retention and all main routes at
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
- Always use local fixture streaming, including a welcome fixture. Removed
  provider hook/dependencies and the server API route, not replaced by a service.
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
