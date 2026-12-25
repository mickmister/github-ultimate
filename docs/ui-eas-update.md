# Explicit EAS updates

`.github/workflows/ui-update-eas.yml` is the single serialized latest-source
operation for `vk/46e5-vd-multi-instanc`. It intentionally has no path filter.
Pushes and manual reruns (including old event SHAs) fetch and detach the latest
approved branch before installing dependencies and running checks. Every mutation
checks both HEAD and the current remote branch tip again immediately beforehand.
A stale target fails closed; a later source move cannot retroactively undo an
already completed publication.

## Approved destinations

| Order | App | Channel | EAS branch | Expo environment | Native identity |
| --- | --- | --- | --- | --- | --- |
| 1 | UI | `v3-development` | `v3-development` | `development` | `dev.alohak.mobile.v3` |
| 2 | Legacy | `preview` | `preview` | `preview` | `dev.alohak.mobile` |

The delivered UI development binary listens on `v3-development`. There is no
`v3-preview` auto-update destination. The `v3-preview` profile remains in
`ui/eas.json` for separately requested build work. Auto destinations are checked-in
workflow literals, not GitHub repository variables. During migration,
`EAS_PREVIEW_BRANCH` was removed and `EAS_V3_PREVIEW_BRANCH` was already absent. Expo token,
owner and project remain secrets. The required project is
`c198f19d-590b-4362-85f8-9e48c34db45a`.

## Visible commands and safety

Actual `eas config`, `channel:view`, paginated `channel:list`, `update`, and
`build:list` commands are in named YAML steps. No helper publishes. The small
`scripts/eas-update-check.mts` helper binds/checks Git source and validates JSON.
It never invokes EAS. Build workflows continue to use `scripts/eas-release.sh`;
its separate raw-build-output policy is unchanged.

Before any EAS command, local checks require nonempty `EXPO_TOKEN`, a valid
`EXPO_OWNER` slug and the exact approved `EXPO_PROJECT_ID`, with named errors
and no secret values. Each target then uses direct `eas config --platform ios
--profile ... --non-interactive --json`, writing stdout to a runner-private file.
Profiles are UI `v3-development`, automatic legacy `preview`, and manual legacy
`$PROFILE`. The pinned Config command queries server variables and propagates
environment-query failures visibly with a nonzero exit under CI; no PTY or
interactive authentication mode is used. Checks validate its `{buildProfile,
appConfig}` response, exact resolved environment, app identity and fingerprint
policy. Since profile env overrides server values in Config but not EAS Update,
all profile overrides are rejected except mobile's known build-only
`OPENLINT_SKIP_NATIVE_BUILD=1`, which mobile app config does not read. Raw profile
env values are never printed. Offline real Config tests cover inherited profiles,
server/profile precedence and query failures in both installed CLI closures.
`channel:view` supports
`--non-interactive`; its `--json` already implies noninteractive operation.
CLI diagnostics are visible, subject to GitHub secret masking; do not
print private credentials, signing/device responses or arbitrary receipt JSON.

For the combined auto operation, routing must be a single unpaused, nonrollout branch mapping. Inventory pagination
continues through an empty page, including all other channels, and rejects shared
branches and changed mappings. No channel creation or routing mutation is done.
Fingerprint policy and environment-specific project/app identity are required.

UI runs first. Any UI validation, publication, receipt or compatibility-query
failure blocks legacy. There are no automatic retries. A failed update call may
already have published; inspect Expo before a manual retry. After a successful
update command the log explicitly says **published**, even if later parsing or
compatibility reporting fails. It cannot roll back the UI when legacy fails.

Receipts validate the pinned CLI adapter's array shape (`branch` string,
`runtimeVersion` string, `group`, `platform`, `gitCommitHash`). Reports identify
bound source, channel/branch/environment, runtime, and direct Expo update-group
links. Matching-runtime build queries observe finished eligible binaries, not
installation or device delivery. A missing match requires an explicitly requested
new binary; no build starts automatically.

## Manual legacy update

`.github/workflows/mobile-update-eas.yml` accepts explicit manual `development`
or `production` only. Direct `eas update --channel "$PROFILE"` uses the selected
channel's **existing mapping**, without requiring a same-named or exclusive branch.
Config uses the selected Expo environment. Platform is retained and MESSAGE is
passed as a literal quoted environment value, never shell source. Explicit manual
dispatch may select a tag/source; it does not impose the auto branch-tip gate.
Receipts validate source/platform and report the actual branch from EAS's response
with direct update links. Manual reporting does not query matching builds or
infer that a production store build needs replacing. Installation/delivery remain
unknown.

## Offline verification and provider unknowns

Run fresh pinned pnpm installs with `--frozen-lockfile --ignore-scripts` at root
and in `ui`, then `pnpm run test:release`. The release suite executes actual named
workflow shell blocks with controlled Git/EAS executables and checks real installed
CLI parser execution, real Config failure paths and JSON adapter output without authentication or network.
These checks do not establish current provider routing, environment values,
published compatibility, installation or device delivery. Verify those separately
under authorized provider access; never infer them from offline fixtures.
