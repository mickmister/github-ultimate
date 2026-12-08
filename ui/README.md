# Alohak universal UI baseline

An explicit local-fixture preview of Evan Bacon's Expo chat template, not a
connected chat service. No provider key, backend, access-control implementation,
Bead migration, Pi/S3 adapter, or native deployment URL is needed or supplied.
Messages stream local samples and disappear on reload. History, model, settings,
launch and account controls are demonstrations; small accessible ⓘ disclosures
explain this on demand. Attachment pickers retain the template's local picker
behavior on iOS, but do not upload anything. No fake personal Profile exists.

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
CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui run export:web
CI=1 EXPO_NO_TELEMETRY=1 pnpm --dir ui run export:native
pnpm --dir ui exec playwright install chromium
pnpm --dir ui run test:browser
# Workflow command-path and native fingerprint regressions use root setup:
pnpm install --frozen-lockfile
pnpm exec vitest run tests/mobile-eas.test.ts tests/eas-workflows.test.ts
```

The browser script owns a foreground HTTP server with cleanup, serves the actual
static export, exercises fixture submission/streaming and all main routes at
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
including fixture streaming, sidebar interaction and all main routes. A default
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
