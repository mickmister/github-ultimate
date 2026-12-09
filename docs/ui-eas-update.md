# Combined Alohak preview OTA

`ui-update-eas.yml` is the **only preview publishing workflow**. It accepts every
push to Git branch `vk/46e5-vd-multi-instanc` and manual dispatch on that branch.
Manual preview must use this workflow, not `mobile-update-eas.yml`; the latter
has no push trigger and accepts only explicit development/production operations.
Binary workflows and the shared EAS shell helper remain unchanged. The integrated
Pages changes are described separately in `ui-preview-delivery.md`.

## Source binding and concurrency

The one non-cancelling `eas-update-preview` group may coalesce pending runs.
Every surviving operation publishes **both UI and legacy**, always UI first;
there is no target-specific pending work to lose. All-path triggers conservatively
include source/assets/config/locks, root `src`, `hosted`, and future shared-core
imports. Currently UI resolves its own `ui/src` tree via `ui/metro.config.js`.
Docs-only/server-only changes are intentional false positives for both targets.

After the serialized operation starts, `scripts/eas-preview.mts bind` fetches the
approved remote branch and detaches checkout at that tip. This is a local checkout,
not a force push or remote history edit. Binding occurs **before frozen installs
and checks**. The original event SHA and selected source SHA are recorded separately.
An old rerun/manual invocation replacing a newer pending event therefore still
covers the latest branch tip, rather than skipping the old event SHA and losing
all pending publication. Both app publishers receive the same bound SHA.

Freshness is rechecked before the combined operation and twice in each target.
A newer push arriving during work queues another latest-tip operation. Superseded
required targets fail the combined operation rather than claiming success. UI
failure prevents legacy publication. Legacy failure after UI success is a partial
effect, not a rollback. There are no automatic retries: inspect Expo before rerunning
an uncertain publication. Existing GitHub reruns use their original workflow
revision; retire pre-migration publisher runs before activation.

## Routing, identity and runtime

The user confirmed EAS branch **preview** and channel **preview**. Set repository
variable `EAS_PREVIEW_BRANCH=preview`; this is the existing EAS branch, distinct
from the Git source branch. Remote mapping exclusivity remains unverified.
The explicit configured routing guard is retained; missing configuration fails
closed. Shared policy checks `channel:view preview`, requiring an active, single,
unconditional version-0 mapping to that exact EAS branch. It enumerates
`channel:list` in supported 25-item pages until an empty page, bounded at 10,000
channels, rejecting any other channel sharing the branch ID (including production).
Malformed/unsupported/multibranch/rollout mappings and provider errors refuse
publication. Actual pinned eas-cli 27.7.2 contracts are in `channel/queries.js`,
`commands/channel/list.js`, and `graphql/queries/ChannelQuery.js`:
`{currentPage: channel}` for view, `{currentPage: Channel[]}` for list, and
`branchMapping` is a JSON string with `{version:0,data:[{branchId,branchMappingLogic:'true'}]}`.

Both publication commands use `--branch <approved-EAS-branch> --environment preview`,
not mutable `--channel` routing. UI and legacy publish all platforms with the
bound source SHA. Remote checks are not atomic: operators must restrict external
channel edits and branch deletion/recreation while publishing. No mappings are
created or modified by the guard. Environment/identity reads are also separate
provider operations; preview variables must remain stable and must not override
credentials or the selected Alohak identity.

UI and legacy preview validate project `c198f19d-590b-4362-85f8-9e48c34db45a`,
configured owner, Alohak slug/scheme, native identifiers, update URL and fingerprint
policy. UI pins EAS CLI 27.7.2, Node 22.23.0 and pnpm 12.18.0 in its isolated
workspace. No native runtime override or automatic paid binary build occurs.

`expo-updates` 56.0.28 was missing as a UI dependency and is now explicitly pinned.
Do not assume the existing finished binary is OTA-capable. Request a new binary
explicitly after review. Matching-runtime installed preview binaries can receive
compatible JS/assets; a native/plugin/fingerprint change cannot upgrade native code.
UI receipts record platform, group, source and fingerprint runtime. Filtered EAS
build queries report `matching-build-available` (not proof of installation/delivery)
or `needs-new-binary` (no finished matching internal preview build found). Build
history is not an installed-device inventory. Nonmatching binaries never receive
the new runtime. Build-query failure after publication leaves delivery unknown.

Raw provider stdout/stderr and arbitrary error/receipt data remain private; only
allowlisted receipts are rendered. The legacy path preserves the delivered shell
helper's public-config restoration and safe summary. No artifacts are uploaded.
No browser/export/tests were added to binary workflows.

## Qualification and operator setup

- Confirm `EAS_PREVIEW_BRANCH`, preview mapping exclusivity, and existing
  `EXPO_TOKEN`, `EXPO_PROJECT_ID`, `EXPO_OWNER` secrets. Token needs preview env,
  channel inventory, update publish and build-list access. GitHub needs contents
  read and authenticated fetch. Preserve optional legacy entry URL secret.
- Restrict external publishers/channel editors and retire old workflow runs.
- Fresh frozen root/UI installs and local static checks passed in the integrated
  worktree using an existing pnpm store (not a clean cache); see
  `ui-integration-qualification.md`. CI/provider/device delivery remains separate
  qualification. No provider call or device-delivery test is part of offline proof.
- Explicitly authorize/build/install an OTA-enabled binary, then verify actual
  matching-runtime receipt on device. Never infer delivery from publication alone.

Offline tests execute the actual orchestration and app entrypoints with fake
provider/git processes, including old-event latest-tip binding, both targets,
manual/source policy, partial failure, freshness, routing, privacy and runtimes.
`ui/tests/eas-cli-contract.test.mts` loads installed eas-cli 27.7.2's real flag
parser and proves page size 25 is accepted and 100 rejected without network.
Run `node --experimental-strip-types --test ui/tests/update.test.mts ui/tests/eas-cli-contract.test.mts`.
