# Integrated mobile milestone: local qualification

Uncommitted integration on `worktree/ui-integrated-recovery`, based on
`e3442903476c7912e2aacb7241aac6e664bc8c91`. No deployment, commit, push, paid
build, OTA, credentials or Pages configuration changes were performed.

## Source integration

The keyboard, preview and OTA recovery worktree diffs were transferred from the
same exact base. `ui/package.json` includes both `test:keyboard` and pinned
`expo-updates: 56.0.28`. The UI lock is the approved OTA lock, unchanged during
integration/install (including its upstream glob deprecation metadata); the root
lock is unchanged. Browser smoke retains every keyboard assertion and every
prefix/identity/navigation/asset assertion. No standalone `ui-preview.yml` exists.
Binary workflows, EAS shell helper, icon and native identity are unchanged.

`tests/eas-workflows.test.mjs` was narrowly adapted to the approved manual-only
legacy OTA entrypoint: it copies the actual TypeScript helpers, uses the selected
project identity and explicit development dispatch, and requires quiet OTA output
even with the former raw-output opt-in. Its command, exit status, safe summary,
literal message and restored public-config assertions remain. Binary regressions
still exercise their existing shell commands and opt-in behavior.

## Fresh installed trees and passing checks

Node **22.23.5**, Corepack **0.36.0**, pinned pnpm **12.18.0**, installed UI EAS CLI
**27.7.2**. Root (including mobile/webapp) and isolated UI started without
node_modules. Both `corepack pnpm [--dir ui] install --frozen-lockfile
--prefer-offline --store-dir /var/tmp/vibe-kanban/worktrees/.pnpm-store/v11`
passed. Installed trees belong to this worktree; no shared node_modules symlinks
were used. This is a **fresh install using a reused store, not a clean cache**.
Disk available was about 3.3 GiB initially and 2.1 GiB after checks.

Direct installed binaries were used after installation to avoid automatic pnpm
sync. Passed:

- Actual root `lint:ui` command: OpenLint, zero findings/skips.
- Root `tsc --noEmit`, mobile `tsc --noEmit`, UI `tsc --noEmit`.
- UI `vp check --no-fmt --deny-warnings`: 64 files, zero warnings/errors.
- `node --experimental-strip-types --test ui/tests/*.test.mts`: 19 tests,
  including keyboard, release, OTA fixtures and actual installed CLI parser.
- Vitest mobile suites, preview slots and integrated preview delivery: 129 tests.
- Adapted `tests/eas-workflows.test.ts`: passes after the structural update.
- Pages deployment fixtures and the three publisher/path/staging tests pass.
- Historical, now superseded S3 candidate only: pinned private transport at
  `a05bdc5bac211041aebf6e5b511cdc30c7cc7545` inspected; its real Python implementation passed an in-memory-store roundtrip
  for hosted-dist, storybook-static and dist with the exact consumer destinations,
  and refused lookup from a different attempt. No credentialed transport ran.

## Actual exports and browsers

`EXPO_OFFLINE=1 node --experimental-strip-types cli/build-ui-preview.ts` initially
hit a bounded Metro-startup timeout; a single diagnostic retry with EXPO_DEBUG=1
succeeded, producing ten routes. No cause is asserted for the initial timeout.
The merged Chromium smoke passed **1440×900 and 390×844** at:

`/github-ultimate/previews/b-worktree-ui-integrated-recovery-1ba822e09879ca30/ui`

Both runs prove whitespace/busy draft and focus retention, same-tick duplicate
rejection, acceptance blur during streaming, button send, Shift+Enter and synthetic
IME handling, plus exact prefix/metadata, hydrated submission, direct route reload,
Expo Link same-document navigation/back, assets/fonts and strict runtime/request
checks. Browser cache was reused without downloads. Phone viewport and synthetic
IME events are not native keyboard/device acceptance.

A separate bounded root export passed the same merged smoke at both sizes.
Canonical evidence remains in ignored `ui/dist`; root export evidence was moved
to ignored `ui/dist-native/root-smoke-evidence` after testing, outside the canonical
payload. Native `expo export --platform ios --platform android --max-workers 2
--output-dir dist-native` passed with the new dependency closure. JS/Hermes exports
are not paid native binaries or proof of OTA receipt on installed devices.

The local canonical `build.json` correctly records the **base HEAD**, not a future
commit containing this uncommitted source. Its run URL is null. It must not be
represented as immutable committed-source/deployed evidence.

## Capacity investigation: subsequent producer qualification

The initial phase's hosted-build case failed with `next: not found`: root/UI
frozen installs do not install the separate Pi Web npm workspace. The subsequent
capacity investigation resolved this using a verified matching, worktree-owned
Pi dependency copy (all 768 installed lock entries matched version/resolved/integrity),
**not a fresh npm ci**. An initial external symlink failed Turbopack's root restriction;
the isolated copy passed. Existing root/UI installed trees were not changed.

The previously missing `tests/pages.test.ts` hosted-build case then passed (one
selected test, three unselected). `scripts/build-hosted.mjs` was rerun after that
test to restore canonical workspace-prefix output. Webapp Storybook build plus
`scripts/stage-hosted-storybook.mjs`, and `scripts/build-pi-web-storybook.mjs` passed.
Installed binaries and a runner-only pnpm dispatch shim avoided dependency auto-sync;
this was actual producer execution, not a literal replay of every CI wrapper.
Rollup annotation/chunk-size and Pi Storybook `use client` warnings remain distinct
from the earlier warning-free UI gate. No full-site browser qualification occurred.

The read-only historical gh-pages snapshot at
`ba0852a1902d2ee0ed6a4fd5b5cb749c3d47a8d2` totaled **48,027,726 bytes**:
hosted **34,520,954**, Pi Storybook **13,505,972**, plus index/manifest.
The initial additive estimate was **58,157,657 bytes**, historically **5,728,857**
over the former 50 MiB cap before metadata changes. Only one branch was retained;
there were no obsolete retained previews to prune in that snapshot.

Fresh producer measurement supersedes that estimate:

| Measured input | Bytes | Unchanged individual cap |
| --- | ---: | ---: |
| Hosted | 34,520,997 | 36 MiB |
| Separate Pi Web Storybook | 13,505,998 | 14 MiB |
| Preserved Expo export | 10,129,931 | 36 MiB |
| Publisher index/manifest | 1,050 | included in aggregate |
| **Complete measured inputs** | **58,157,976** | |

This total historically exceeded 50 MiB (52,428,800 bytes) by **5,729,176 bytes**.
The user subsequently selected **`64 MiB cap (Recommended)`**. That historical
aggregate budget was **67,108,864 bytes**, with **8,950,888 bytes (~8.54 MiB)** of
measured-input headroom. No compression, relocation, content deletion, retention,
individual payload budget, workflow, manifest or lock changes are part of this
budget amendment.

This is **measured-input accounting, not deployable canonical CI identity**.
Hosted and both Storybooks use the canonical workspace prefix, but `ui/dist`
intentionally remains the previously accepted worktree-prefix export with a null
run URL and base HEAD. It was not re-exported or modified; the publisher would
reject that mixed identity for canonical CI. Future actual same-run/attempt UI
metadata and asset serialization can change the total and must be measured again.
Complete producer outputs and original browser evidence remain preserved.

## Aggregate-budget amendment checks

In the first implementer phase, using worktree-owned installed binaries, the
focused publisher/path/preview/Pages fixture run passed **20 tests**, excluding
only the already-completed heavy
hosted-build case. The real disposable local Git publisher fixture published an
assembled tree of exactly **67,108,864 bytes** (above the former 50 MiB cap),
verified the remote tree's logical blob-byte sum, and rejected one additional byte
without changing the local gh-pages ref or previous output. Independent hosted,
Expo and Pi Storybook over-budget rejection, peer preservation and stale-source
checks passed. Sparse inputs, serial test files and automatic fixture cleanup
bounded disk use; headroom checks passed. Publisher `node --check`, root
`tsc --noEmit` and `git diff --check` passed. No heavy producer, UI/mobile/browser
qualification or provider operation was rerun for this cap-only amendment.

The first independent review completed with **19 tests plus a separate equivalent
manual boundary fixture**: the checked-in boundary test could not execute under
its original hardcoded 750 MiB preflight. That surrogate was not a checked-in test
pass. Parent final review identified this repeatability issue and adjacent stale
artifact/workflow-mode deployment instructions in `hosted-pages.md`.

Final reconciliation updated only those operational docs, this qualification record
and the test preflight. That fixture reserved 144 MiB (two 64 MiB materialized
trees plus 16 MiB for compressed zero-filled Git objects/metadata and scratch)
above the required 500 MiB headroom; inputs remain sparse and execution serial.
The actual checked-in four-suite command then passed **20 tests**, excluding only
the completed hosted-build case, with exact 64 MiB remote-byte and one-byte-over
refusal assertions unchanged. A 100 ms disk sampler observed a minimum of
**574,418,944 bytes (547.81 MiB)** free; fixture headroom assertions also passed.
No manual surrogate, skip of the boundary case or product change was used.
Independent review is complete; parent final-pass settlement of these two concrete
findings is separate from real deployment qualification.

## Explicit 96 MiB pilot decision

After the observations above, actual browser workflow **50419634304** on source
`c41f30fbd728d95a0fd3cb175fba784e34412733` passed build, UI preview, browser,
verify and prerelease jobs, but Pages alone refused the 64 MiB aggregate cap.
Hosted (34,516,347 bytes), Expo UI (22,375,635 bytes) and Pi Web Storybook
(13,510,240 bytes) each fit their 36/36/14 MiB limits; together they total
**70,402,222 bytes** before tiny metadata. The existing site was left unchanged.

The user explicitly selected **Raise to 96 MiB (100,663,296 bytes)**. Only the
aggregate source limit changes; no user asset deletion, retention change,
individual-slot increase, dependency upgrade or provider operation is authorized
by this amendment. The current real-Git boundary fixture uses multiple legitimate
active branch previews to reach exactly 96 MiB, since one branch's slots sum to
only 86 MiB. It reserves **208 MiB** (two 96 MiB materialized trees plus 16 MiB
Git/scratch allowance) above the unchanged **500 MiB** headroom requirement.
Historical 64 MiB test results above and below are not 96 MiB test passes.
New amendment verification is recorded separately in pilot-10 evidence; source
qualification does not establish deployed Pages or installed-device acceptance.

## Artifact-policy correction qualification

Restored baseline-pinned Actions upload/download and workflow-mode Pages actions,
with SHA/attempt-bound product names and exact uploader artifact-ID deployment.
Removed only the unused candidate private-files action and branch-mode deployer.
Frontend/export/native inputs, manifests/locks, publisher and EAS helpers were not
changed in this correction; accepted product/browser/native evidence above is reused.

Direct installed-binary focused run of `tests/ui-preview-delivery.test.ts`,
`tests/pages-deploy.test.ts`, `tests/pages.test.ts` and `tests/preview-slots.test.ts`
(serial files, one worker) initially passed 19 tests, excluding the heavy hosted
build, but the unchanged exact-64-MiB fixture **failed its capacity preflight**:
528,265,216 bytes available versus 675,282,944 bytes (644 MiB) required. No boundary
assertion was weakened and no unrelated files were removed. That fixture's current
execution, including its individual-cap checks, remains capacity-blocked; its prior
accepted results above are historical, not a new pass.

After adding the local directory-content ZIP extraction fixture, the final focused
run passed **20 tests**, with the heavy hosted build and explicitly capacity-blocked
boundary fixture excluded (2 unselected tests). Parsed workflow checks cover all
six downloads, matching upload names, current-run/default lookup, attempt separation,
consumer destinations, gates, capture-path allowlisting and deployment/readback order.
The local ZIP fixture exercises actual extraction into all three publisher input
paths; it is not an Actions artifact API test. Existing deploy-pages behavioral
fixtures are unchanged. Root `tsc --noEmit`, publisher/deployer/exporter/reporter
syntax checks and `git diff --check` passed. No install, provider call, live artifact,
new export, browser download, commit or push occurred.

## Capture-policy review correction

Independent review of the initial artifact correction returned **REVISE**, not
approval. The explicit CargoWall capture upload in `observability-smoke.yml` was
removed. Inspection of local Git objects at the exact shared action pin
`acdc7da684d404e9ce712a8c19dd7744eaad5266` also found its Thoth dependency
`60ff0df1106176453b5ec87f96f927233759caea` invokes `gh_artifact_upload` for workflow
and job `traceparent` files and deferred OTel signals in `inject_and_init.sh`
(lines 412, 631, 706); `actions/instrument/shared/github.sh` implements that helper
using `DefaultArtifactClient.uploadArtifact`. Therefore removing the explicit
upload alone is insufficient. The smoke job is disabled with a precise comment;
its light/full profile and local-file checks remain intact for a capture-safe
replacement. Main CI observability remains disabled. Ephemeral local capture
checks are permitted by policy, but this pin cannot safely run them without also
uploading captures. No private capture retention/transport is configured or claimed.

Regression checks now inspect all workflow files, reject active known transitive
OTel-upload actions and firewall/OTel artifact paths, and allow ordinary product
and browser-test artifacts. Playwright debug traces/reports/screenshots, including
browser request events, are explicitly allowed; no Playwright configuration or
browser evidence upload was changed. No concrete firewall/OTel producer writing
into `test-results` was identified.

Parent reclaimed only the expendable worktree-owned copied Pi dependency tree;
accepted outputs/locks and donor were preserved. No dependencies were restored or
reinstalled. The actual checked-in four-suite command, using installed Vitest,
one worker and serial files with only the heavy hosted build unselected, now
passes **22 tests** (1 unselected). This includes the unchanged exact-64-MiB local
Git boundary, one-byte-over refusal and 36/36/14 MiB individual-cap checks; it
supersedes the capacity-blocked execution above. Root `tsc --noEmit` and
`git diff --check` pass. Existing artifact-deployer tests and Playwright configs
remain unchanged. Final free disk was 1,485,873,152 bytes.

The initial independent reviewer unexpectedly triggered a pinned pnpm download
while running release tests. That is review history, not a clean no-download
qualification claim. This correction used direct installed binaries and did not
repeat release tests, Corepack, installs, heavy builds or live operations.
Independent re-review is still required; these results do not establish remote
artifact/deployment or device acceptance.

## Remaining prerequisites

The user's clarified policy supersedes the reviewed S3/branch-mode migration:
ordinary web/build products use Actions artifacts and Pages stays in workflow mode.
No new S3 bucket/secrets, App grants or Pages settings switch is required. Main CI
capture setup/uploads and the unsafe pinned observability smoke remain disabled;
smoke profile checks are preserved as described above. Parent coordinates source review/integration/push
and actual CI artifact extraction/deployment/CDN verification, including canonical
same-run/attempt capacity. Re-run all jobs to produce current-attempt artifacts;
consumer-only reruns fail closed rather than using older inputs.

The primary operator prerequisite is Expo authentication and the explicit
checked-in legacy `preview` destination guard. EAS branch **preview** and channel **preview**
are user-confirmed; remote routing exclusivity remains unverified. No OTA/provider
mapping changes were made. Actual CI handoffs/readback, device keyboard
behavior, WebKit, a separately
authorized OTA-enabled fresh binary and matching-runtime device receipt remain
unqualified. Source qualification is not deployment or acceptance.
