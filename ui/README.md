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
# Legacy helper and native fingerprint regressions use existing root setup:
pnpm install --frozen-lockfile
pnpm exec vitest run tests/mobile-eas.test.ts
```

The browser script owns a foreground HTTP server with cleanup, serves the actual
static export, exercises fixture submission/streaming and all main routes at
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

## Automatic Expo browser previews

`.github/workflows/ui-preview.yml` independently runs on branch pushes (except
`gh-pages`) and manual dispatch. It frozen-installs **only ui**, typechecks, runs
release checks, builds the real Expo static export, and strictly browser-tests it
at desktop/phone sizes before publication. It is intentionally not gated by the
legacy Pi Web browser matrix; that matrix and its verify gate remain unchanged.
No fixture chat is represented as connected inference.

`scripts/build-ui-preview.mjs` computes the existing hashed `previewDirectory`
and configures Expo `experiments.baseUrl` for
`/<repository>/previews/<previewDirectory>/ui`. Native builds leave that base empty.
To reproduce the exact nested-base export/check locally:

```sh
node scripts/build-ui-preview.mjs
pnpm --dir ui run test:browser
```

The browser server serves only that nested prefix, with no SPA fallback. Every
exported HTML route (including settings group aliases, sitemap and not-found)
is opened directly and refreshed; failed assets/requests and console/page errors
fail. Interaction checks cover accepted Enter and Send, refocus, streaming content,
empty/whitespace/generating rejection, Shift+Enter and simulated composition.
Shared acceptance tests assert blur and dismissal ordering; real RN
`Keyboard.dismiss()` is invoked by ChatProvider. These are **not** physical-device
keyboard checks; iOS/Android touch and hardware keyboard/device acceptance remain
for a device operator. Native multiline Return remains newline, not forced Send.

### Pages operator prerequisite / no fabricated live acceptance

To avoid Actions artifacts entirely for this feature, the **Expo UI lane** uses
the shared non-force `gh-pages` branch and GitHub's branch build API, not an
uploaded Pages artifact. The legacy lane detects the existing Pages configuration:
with Actions (`build_type: workflow`) it retains the established uploaded Pages
artifact and `cli/deploy-pages.ts`; with a compatible branch source it uses the
branch build API. Detection never changes repository settings. An authorized operator must configure repository
Settings → Pages → **Deploy from a branch**, `gh-pages`, `/ (root)` before delivery.
The UI workflow checks this via `GET /pages` **before writing gh-pages** and fails
explicitly if still configured for Actions (`build_type: workflow`); it does not
fall back to uploading the generated Expo payload as an Actions artifact. This source
change does not mutate repository configuration. Token Pages read/write, contents
write and statuses write permissions and github-pages environment access are
required. No workflow/native build/publication was dispatched during implementation;
no live CI success or served readback has yet been observed. Legacy hosted
publication does **not** require this migration: the existing Actions delivery
path remains available until the operator switches settings. Existing legacy
build/browser gates are not weakened or claimed passing by the new UI job.

Both jobs use `github-ultimate-pages-publication`, cancel-in-progress false.
The existing publisher fetches the latest shared tree, checks current source heads,
prunes deleted branches and pushes normally (no force); a racing external writer
causes failure instead of clobbering it. UI publication owns only `ui/` within its
branch preview. Legacy publication preserves that directory, all peers and separate
UI provenance. Existing payload/site size limits still fail closed; adding a
~10 MB UI to an already-full site may require an explicit storage-budget decision,
not silent eviction of live branch previews. Git history is not a bounded cache.

The Pages index links **Expo UI (moving/latest)** and the UI's served `build.json`.
That identity document records exact source SHA, source commit URL, branch, base
and exact Actions run/attempt URL. After a successful branch build, the UI lane
polls the actual public identity document and emits the `github-pages/expo-ui`
status and compact summary links only when its SHA matches. Moving URLs are not
immutable per-commit deployments; identity is checked at publication time.

### Workspace preview slot registration (operator follow-up)

The supported authority is the selected workspace's nugs `workspace-config.json`,
not a repository-local invented registry. Pinned sibling inspection was unavailable
in this implementer invocation, and that repository is outside this role's write
authority. No shared-root nugs publication or slot registration is claimed.
An authorized workspace-config editor should **append** this slot to the existing
`mickmister/github-ultimate` repository entry, preserving all slots/providers:

```json
{"id":"expo-ui","title":"Expo UI","service":"expo-ui","provider":{"kind":"github-pages","baseUrl":"https://mickmister.github.io/github-ultimate/","path":"previews/{previewDirectory}/ui/"}}
```

Use the workspace repository's applicable nugs skills for any snapshot publication;
refresh Preview slots after the authoritative config is published. The Pages index
and successful CI status provide discovery independently of that pending effect.

Tooling note: no Git-owned Nix environment or lock was present. Existing native
Node 22.23.4/pnpm 12.18.0 and frozen project locks were used here, with Playwright
Chromium downloaded into private HOME. A missing optional search tool was used via
`nix shell https://releases.nixos.org/nixpkgs/nixpkgs-27.05pre1135301.9166c1c574e3/nixexprs.tar.zst#ripgrep --command rg ...`;
that task-local search shell is not a project runtime dependency or cache claim.

### Deployment qualification checks

`pnpm exec vitest run tests/ui-preview.test.ts tests/ui-preview-delivery.test.ts`
exercises the same operator functions used by the CLI: branch-source preflight,
exact gh-pages tree polling (stale builds cannot qualify), build error/timeout,
and public identity propagation/rejection. These are deterministic API-boundary
tests, **not** live GitHub deployment evidence. Readback now requires the exact
Actions run/attempt, source URL and nested base as well as SHA/kind; a cached
same-SHA rerun cannot qualify a new attempt. Transient CDN/network/non-JSON
responses retry within the bounded polling window, without success effects.

Cycle-3 verification again could not authenticate `gh api
repos/mickmister/github-ultimate/pages` (`GH_TOKEN` unavailable), and pinned
workspace-config inspection failed. Therefore the branch-source setting,
permissions, preview-slot registration and successful UI **and legacy** live
publication/readback remain operator delivery follow-ups, not completed effects.
The Expo deliverable remains pending that external prerequisite; the legacy
Actions deployer is preserved rather than unconditionally replaced. Do not treat local tests or this source revision as a deployed preview.
No repository configuration mutation, workflow dispatch or publication was attempted.


### Cycle-3 revision evidence

Legacy delivery now detects `workflow` versus compatible `legacy` Pages settings
without mutating them. Only the former uses the pre-existing legacy Pages artifact;
the independent Expo lane remains artifact-free and fails before publication when
its branch-source prerequisite is absent. Regression tests cover mode detection,
unsupported sources, no build side effects during detection, and the conditional
legacy upload/deployer wiring under the same shared publication lock.

Using supplied Node 22.23.4/pnpm 12.18.0, this revision passed isolated frozen UI
install, typecheck, all 8 release checks, a real hashed nested-base web export,
and strict browser smoke at 1440×900 and 390×844 (submission focus/content/streaming,
rejection drafts, newline/simulated IME, all 10 exported documents and refresh).
iOS/Android JS exports passed too, not device keyboard or signed binary acceptance.
Root frozen install with scripts disabled plus `pnpm run pi-web:install` enabled
all 32 focused tests in ui-preview, ui-preview-delivery, pages-deploy, pages and
mobile-eas. The initial release run exposed a stale legacy-artifact assertion,
which was corrected; the initial broad publisher run lacked Pi Web's Next install,
then passed after the repository-owned locked install. `git diff --check` passed.
Playwright Chromium was downloaded into private HOME; no toolchain declaration or
lock change was needed. Both EAS binary workflows and `cli/eas-mobile.ts` remain
unchanged; no release, workflow dispatch, settings mutation or publication occurred.
These are local implementation observations, not independent qualification or
live acceptance. The full legacy browser matrix was not run.

### Cycle-4 prerequisite diagnostics and verification

The Expo lane now performs the existing read-only Pages prerequisite check after
pinned Node setup but **before** dependency installation, export or publication.
A failed check leaves the job failed and writes an explicit **NOT deployed**
summary with exact source and run/attempt links, not a fabricated browser URL.
The diagnostic directs an authorized operator to inspect the actual API error,
branch source, token permissions and environment access. It does not switch Pages
settings, bypass preflight, or alter the legacy delivery path. A regression parses
the workflow and checks ordering, failure-only reporting and source/build links.

In this cycle `gh api repos/mickmister/github-ultimate/pages` again could not
authenticate because GH_TOKEN was unavailable. Pinned workspace-nuggets listing
also returned a host execution error. No settings change, slot registration,
publication or workflow dispatch was attempted. Therefore live UI and legacy
publication/readback, authoritative slot registration and physical iOS/Android
keyboard checks remain pending external qualification. Source diagnostics do not
resolve that delivery prerequisite. The tester's prior required-check recording
failure is a host-tool follow-up; this implementer cannot grant tester approval
or substitute exploratory evidence for the tester's required protocol.

Actually passed with supplied Node 22.23.4/pnpm 12.18.0: isolated frozen UI install,
UI typecheck, 8 release tests, real hashed nested-base static web export, private-HOME
Chromium install and strict browser smoke at 1440×900 and 390×844 (accepted
Enter/Send blur with content/streaming, rejected draft/focus retention,
newline/simulated IME, all 10 exported routes and refresh), iOS/Android JS exports,
root frozen install with scripts disabled, 29 focused ui-preview,
ui-preview-delivery, pages-deploy and mobile-eas tests, and `git diff --check`.
No native binary or device acceptance is inferred. The full legacy browser matrix
and remote Pages capacity were not exercised. No Nix files or locks exist in this
repository; existing pinned Node/pnpm workflow conventions and independent frozen
locks remain unchanged. Both binary EAS workflows and EAS helpers remain untouched.

### Cycle-5 requalification / delivery handoff

No application or publication behavior was changed in this revision: the remaining
review finding is an external delivery prerequisite, not a locally reproduced
composer defect. This implementer has neither publication authority nor a GitHub
token. Read-only `gh api repos/mickmister/github-ultimate/pages` exited 4 because
`GH_TOKEN` is absent; this does **not** establish the repository's actual Pages
mode. Pinned workspace-nuggets inspection again returned a host execution error,
so authoritative preview-slot configuration remains uninspected and unmodified.
Do not infer delivery from a passing export or from the proposed slot JSON above.

An authorized operator must inspect the actual Pages source and access, arrange
compatible gh-pages/root branch delivery if necessary, and observe the UI job's
successful public `build.json` readback for the exact source SHA and run/attempt.
After any source-mode change, qualify legacy delivery too. This role did not
change settings, dispatch workflows, publish, register a slot, or resolve the
separate tester verification-tool failure. Those effects cannot be replaced by
another source-only diagnostic change or by implementer approval.

Actually rerun successfully with Node 22.23.4/pnpm 12.18.0 and the independent
frozen locks: isolated UI install, typecheck, 8 release checks, real hashed
nested-base static export, strict Chromium smoke at desktop/phone sizes including
submission/focus/streaming and all 10 direct/refresh documents, iOS/Android JS
exports, root install with scripts disabled, 29 preview/delivery/Pages/EAS tests,
and 3 scoped publisher/path/staging tests. The hosted-build test was deliberately
excluded from that last scoped run; the full legacy browser matrix was not run.
Chromium was downloaded into private HOME; no setup declaration changed. Both EAS
binary workflows and helpers remain identical to the task base. Physical-device
keyboard behavior and live Pages publication remain unverified.
