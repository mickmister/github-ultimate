# Expo browser preview: source candidate, not deployed

The integrated candidate exports the isolated `ui/` Expo Router static application
with acceptance-only keyboard recovery. Browser delivery does not start an app
server or publish native binaries. The separate combined OTA workflow is described
in `ui-eas-update.md`. No repository settings are changed by these local checks.

Canonical moving URL:
`https://mickmister.github.io/github-ultimate/previews/{previewDirectory}/ui/`
where `previewDirectory` is the exact branch-hash convention in
`src/preview-directory.ts`. Expo's `experiments.baseUrl` is set only during this
export. Native config is unchanged when `EXPO_BASE_URL` is absent. Static nested
routes and assets use that prefix, not an origin-root SPA fallback. `build.json`
records repository, exact branch/SHA, base path, commit URL and run/attempt URL.

## Delivery policy and remaining setup

Pages remains **build_type=workflow**, matching the existing deployment mechanism
and the parent's latest remote observation. No new S3 bucket/secrets, App grants,
or Pages UI switch are required. The previously reviewed private-S3/branch-mode
migration is superseded by the user's clarification: browser-served assets and
ordinary build/release/test products may be Actions artifacts. Firewall/network
audits, OTel captures and trace-context metadata must remain private S3 or disabled;
main CI capture setup/uploads remain disabled. The separate observability smoke's
explicit CargoWall artifact upload is removed. Its profile/local-file checks remain
in source, but the job is disabled because the pinned shared action transitively
uploads Thoth signals and traceparent metadata as artifacts. Ephemeral local smoke
captures are permitted; reactivation requires a capture-safe action, and retained
captures require separately configured private storage. Neither is claimed here.
Ordinary Playwright debug traces/reports/screenshots remain allowed browser-test
artifacts, including their browser request events.

Parent coordinates source integration/push and live CI/Pages verification. Expo
authentication and the explicit checked-in legacy `preview` destination routing guard remain
operator concerns for OTA, not Pages. The user confirmed EAS branch **preview**
and channel **preview**; remote routing exclusivity remains unverified. No provider
mapping or OTA behavior is changed here.

## Publication and uncertainty

Only `ci.yml:pages` publishes the shared tree. Its same-run `ui-preview` producer
exports, browser-qualifies and transfers `ui/dist` through pinned Actions artifacts; no standalone `ui-preview.yml` publisher remains. Pages requires both
`verify` (existing build/browser suites) and `ui-preview` success, downloads all
three payloads from the same run/attempt with SHA-bound names, and merges hosted,
Expo and Pi Web Storybook into ONE commit/push. Both manifest `sha` and `uiSha`
advance together. UI metadata additionally must match the exact expected run
attempt before any push. Failed/cancelled/skipped producers cannot publish partial
trees. Tag releases retain their existing verification semantics; branch deletion
cleanup requires no payload producers and remains supported.

The sole publisher uses `github-ultimate-pages-publication` with
`cancel-in-progress: false`, including deployment/readback. Generic cross-branch
pending replacement remains a GitHub concurrency limitation: this is not FIFO or
exactly-once delivery for every branch. It cannot discard just one payload lane of
a same-source complete publication, because lanes no longer compete for that lock.
Latest branch-head checks ensure a delayed source build never rolls back that
branch. Unrelated branches and their hosted/Pi Web/Storybook/Expo trees are retained. Dead branch pruning,
36 MiB hosted/Expo payload bounds and the separate 14 MiB Pi Web Storybook bound
remain. The user explicitly raised the aggregate site cap to **96 MiB
(100,663,296 bytes)** for the Excalidraw pilot, superseding the earlier 64 MiB
choice. This does not claim bounded Git history or authorize content deletion or
retention changes. Run 50419634304 measured 70,402,222 payload bytes before tiny
metadata; its individual payloads fit, but Pages refused the former 64 MiB cap.
Historically, local inputs totaled 58,157,976 bytes, leaving 8,950,888 bytes under
that former cap. That was capacity accounting, not canonical CI acceptance: the
preserved local Expo export had a worktree prefix and null run URL. Real same-run/attempt inputs
must still pass identity checks and the complete-site budget before publication.
Any future site-limit failure stops publication and requires a separate decision,
not a limit bypass.

Pushes are ordinary fast-forward pushes, never forced. Lost push responses are
qualified by exact remote commit readback; a competing remote tree is not
replayed. The assembled `pages-site` is uploaded with pinned
`upload-pages-artifact`; its exact `artifact_id` is passed to the existing
`cli/deploy-pages.ts`. That deployer obtains OIDC, creates a workflow-mode
deployment with `GITHUB_TOKEN`, and polls that deployment to completion. It does
not discover an artifact by name or rely on the gh-pages push triggering Pages.
A lost/refused API response fails closed; inspect deployment state before retrying.
Expo additionally requires CDN `build.json` to match the exact run attempt before
its success status.

## Artifact handoffs and retries

Pinned upload/download-artifact actions carry only explicitly selected ordinary
products. Downloads default to the current workflow run; names bind source SHA
and `github.run_attempt`, with no pattern or cross-run/attempt fallback. Directory
uploads contain directory contents, not their enclosing directory: hosted restores
to `hosted-dist`, Pi Storybook to `pi-web/client/storybook-static`, Expo to `ui/dist`,
and Chrome packages to `release`. The browser tar restores to runner temp before
extraction at the workspace root. No capture or trace-context paths are selected.

Build/browser inputs and Expo/Pages artifacts retain one-day retention; extension
products and ordinary browser evidence retain the baseline repository default.
Retries are bounded by job timeouts. Use **Re-run all jobs**, not only failed
consumers: a consumer-only rerun cannot find current-attempt producer artifacts
and fails closed rather than silently reusing an earlier attempt. Expired inputs
also require rebuilding. The browser matrix, verify failure gate, tag release and
prerelease jobs remain. Evidence uploads cannot turn test failures into success.
No S3 configuration is needed for these ordinary products.

## Parent-owned preview discovery registration

Merge this slot into the existing `mickmister/github-ultimate` repository entry
of the workspace's `documents/workspace-config.json`; do not replace other slots:

```json
{
  "id": "expo-ui",
  "title": "Expo UI",
  "service": "expo-ui",
  "enabled": true,
  "provider": {
    "kind": "github-pages",
    "baseUrl": "https://mickmister.github.io/github-ultimate/",
    "path": "previews/{previewDirectory}/ui/"
  }
}
```

This uses the existing strict `hosted/preview-slots.ts` provider. No root config
edit, new discovery platform, screenshot gallery or server is required.

## Original preview-lane qualification (historical)

The following records the original lane, not the integrated dependency tree.
For fresh integrated qualification and capacity findings, see
`ui-integration-qualification.md`.

### Lane checks

Focused fixtures cover real Git publication/merge races, preserved payloads,
stale sources, exact identities, and (in the superseded branch-mode lane)
Pages mode/commit refusal and ambiguous API POST. Current tests instead cover
artifact orchestration and exact uploader/deployer binding, alongside CDN attempt
mismatch and nested static asset prefix/existence checks. Existing preview-slot
and publisher guard fixtures pass. Shared dependencies were reused, not freshly
installed. The initial prefixed Expo export timed out at Metro startup after 180 seconds.
Correction qualification succeeded with installed Expo invoked directly, offline
mode and two Metro workers (no pnpm sync), after checking available resources and
that no competing Metro export was running. One real export generated ten static
routes and passed the HTML resource validator. The actual exported Chromium smoke
passed at 1440×900 and 390×844 under
`/github-ultimate/previews/b-worktree-ui-preview-recovery-421ed17003a5fb29/ui`.
It exercised composer submission/stream completion, direct entry and refresh of
settings/capabilities/attachments/model-picker/chats, actual Expo Link navigation
and history back, bundle base identity, images/fonts and strict request/page/console
error collection. No root fallback was served. This is reused-dependency Chromium
proof, not clean-install, WebKit, native-device or live Pages qualification.

The same-run CI producer installs Chromium and requires this actual-browser gate
after export and before artifact handoff/complete publication. The second correction
changed only publication orchestration, publisher merging and regression tests;
frontend/browser gate source is unchanged, so the successful real export/smoke
above is reused without another expensive browser run. The exporter passes the exact prefix through a
step output; smoke verifies repository/branch/SHA metadata against workflow inputs.
`ui/scripts/static-preview.mts` is the local test-only server, not a deployed app
server. Empty-prefix/root smoke remains supported. Prefix HTTP tests verify actual
404s for root and escaped/missing assets as well as correct prefixed files.

The integration now combines every keyboard acceptance assertion with these
prefix/source identity, strict server and navigation checks. The original lane's
root tsc was blocked by missing mobile Expo/webapp React dependency links; the
fresh integrated root workspace typecheck passes.

The attempted `pnpm run` unexpectedly performed pnpm 12's automatic dependency
sync against the shared symlink (reported Packages: -3) before starting Expo.
No intentional install or lockfile edit was made. Parent should check shared
install health before further reuse. Correction export used no package-manager commands and did not mutate the shared
install. The earlier timeout was not conclusively attributed to one cause; limiting
workers, avoiding package sync, offline operation and absence of competing exports
were sufficient for the bounded successful qualification.
