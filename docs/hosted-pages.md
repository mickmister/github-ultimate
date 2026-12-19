# Hosted bridge and branch previews

`hosted/` is an independently deployed workspace dashboard with an advanced
settings/read demo. [Dashboard v2](dashboard.md) describes its views and app seam.
It uses the intended split:

```text
Hosted page UI -> window messages -> isolated content script
              -> background broker -> GitHub -> data-only response
```

## Use it

1. Install the matching extension build. Open **GitHub App connections**, sign in
   to a client App, and select an installation.
2. Open a deployed hosted preview. It displays its actual origin. In connection
   settings, add that exact origin and the app's directory subpath, then approve
   the browser host permission. `/` permits every path on the origin. Reload the
   hosted page after first approval.
3. The landing page connects automatically and lists manifest-backed workspaces
   discovered through approved installation repositories. Open a workspace card
   to navigate to its detail page. Ambiguous access routes require a choice;
   unavailable saved access never falls back to another connection.
4. The detail page prioritizes **Beads** and provides **Open in github.dev** for
   documents. Beads currently inspects pinned storage metadata; issue queries
   still require an in-browser Dolt engine. **Settings** opens the former page,
   including connection selection, private-read proof, raw discovery, document
   text diagnostics and saved-selection controls.
5. Revoke the matching origin/subpath pair in settings. New reads in the
   already-open page must fail unless another matching pair remains approved.

The reference operations are bounded: `discover`, `connections`, `repositories`,
`probe` (default-branch ref), `gitRefs`, `gitCommit`, `gitTree` and `gitBlob`.
`loadNavigation`, `saveNavigation` and `forgetNavigation` manage bounded
navigation preferences for the original document entry path; they expose no
credentials, document bodies or arbitrary storage access.
Git reads carry the selected installation ID; commit/tree/blob requests also
include the workspace namespace. Access follows the discovery connection without
manual workspace bindings. Installation changes require reconnect/discovery.
No tokens, login/device-flow operations,
arbitrary HTTP or workflow dispatch are exposed. The page keeps results only in
memory and does not install a service worker. Only navigation selections are
saved in browser storage, as described below. Generic query-only GraphQL, Dolt issue queries and
separate dispatch grants are future slices.

## Returning to a workspace and discovery diagnostics

The page stores a small navigation record in localStorage, isolated by preview
directory: connection ID, selected installation ID, repository, workspace name
and whether discovery had completed. It never persists tokens, document bodies,
manifests, Git trees or read results. The v2 landing page always shows the chooser
and highlights the last workspace. A detail deep link reconnects and verifies its
access route; Settings also retains the prior automatic manifest/document-list
restoration. Individual document contents are not restored from browser storage.
A changed installation or unavailable saved connection asks for an explicit
choice. Unavailable/corrupt browser storage does not prevent manual browsing.

The modern `/app/` browser stores its last connection, installation, repository,
workspace and optional document ID/path in both page-local preferences and the
extension's privileged connection store. Preferences are isolated by original
origin + document entry pathname, not the mutable hash router. A fresh landing
visit opens and verifies the last workspace and document without clicking
**Discover workspaces**. Discovery remains available to refresh/select another
workspace. Explicit document/workspace links take precedence. No private document
body, manifest or credentials are persisted in these navigation records. An
unavailable saved connection or changed installation never silently switches
Apps. A deleted document leaves the verified workspace available with an error;
a changed file is reopened by its saved logical path from the newly verified
snapshot. **Forget saved workspace** clears both preference stores. Extension
connection settings also offer a resume link for the last visited app and
remember the user's repository input. No personal defaults are bundled.

The legacy dashboard resumes the last workspace on a fresh landing visit too;
explicit `#/` still opens its workspace chooser.

**Clear displayed data** clears in-memory workspace/read results while retaining
the saved selection. **Forget saved selections** removes this preview's record
and clears displayed data. Restoring a workspace performs bounded authenticated
reads through the normal broker/rate limiter; there is no polling loop.

Discovery progress/errors appear on the chooser and in Settings beside
**Discover workspaces**. The isolated relay explicitly rejects incompatible
requests rather than silently dropping them before the background/network layer.
The page verifies a relay revision during the handshake, so an old injected script
reports an actionable update/reload error. Extension startup/update refreshes
existing dynamic script registrations; already-open tabs still need reloading
after an extension update. Production HTML uses content-hashed JS/CSS URLs to
avoid mixing cached assets from different deployments.

## Workspace storage contract

Discovery unions `refs/documents/<namespace>` and `refs/dolt/<namespace>` in the
chosen repository. These are candidate storage namespaces, not a new canonical
workspace registry. Dolt-only recovery refs remain visible, and distinct names
are never merged heuristically. The nugs attachment registry is machine-private;
the `nugs-storage` bootstrap branch is not a workspace catalog.

Documents are regular files below `documents/` in the documents ref's tree.
`documents/workspace/manifest.json` is the required workspace identity resource.
The hosted app verifies its bytes and schema before opening documents or Beads
storage. Repository membership data may be omitted or empty; in that case a
nonblank `purpose` explains why the workspace exists. Existing schema-v1 manifests
with repository observations remain valid. The purpose is displayed when opening
the workspace. Its
observation timestamp describes a historical observation, not a freshness or
source-publication guarantee. No storage ref, manifest or data is migrated.

Discovery captures full commit IDs. Browsing follows their immutable commit/tree
IDs, so concurrent publication cannot mix document versions. Re-run discovery to
refresh. Selecting another connection, repository or workspace clears displayed
workspace data; errors and **Clear displayed data** do likewise. Workspace reads
use the approved connection/installation through which they were discovered,
without a separate assignment or credential fallback. Every Git read
rechecks the selected installation's repository access and the exact origin grant.

Only the `documents/` and `dolt/` matching-ref prefixes are accepted. Object reads
require full hexadecimal IDs; callers cannot select URLs, headers or methods.
Metadata JSON is capped at 2 MiB while streaming, refs at 5,000, and recursive
trees at 10,000 entries. Truncated trees fail rather than return partial data.
Ordinary blob JSON is capped at 24 MiB and decoded blobs at 16 MiB. The hosted reader
checks size and Git blob hash before displaying bytes, previews only regular
UTF-8 text files, and never executes stored HTML or JavaScript.

The dashboard Beads tab links to the [workspace Kanban](beads-sample.md) at
`app/#/beads`. It resolves the selected workspace's native Git snapshot, verifies
all native bytes, then uses the integrity-pinned CDN Worker/WASM to execute real
upstream Beads `list`, `ready` and `blocked` operations. It reports both the Git
snapshot and the resolved native Dolt commit, full returned records and read-only
enforcement. Native Dolt blobs up to 64 MiB use 3 MiB bridge replies through the
`gitBlobPart` capability; their upstream GitHub JSON response is bounded at 96 MiB.
The complete native snapshot remains bounded at 64 MiB encoded. An old broker
reports that it needs an update rather than substituting an issue export.

Raw ref discovery can include unprovisioned document namespaces and Dolt-only
recovery snapshots. A namespace with a missing/invalid workspace manifest is
reported as incomplete when opened, rather than treated as a valid workspace or
silently assigned a purpose. Repair uses nugs document/provision operations; the
hosted browser remains read-only and does not migrate existing refs.

Approval applies to an exact scheme + hostname + port and a directory subtree.
`/app` and `/app/` normalize to the same rule, matching `/app` and descendants
under `/app/`, but not `/application`. Queries/fragments do not change access.
Settings support multiple pairs per connection, including several subpaths on
one origin. Editing a pair replaces it atomically. Legacy origin-only approvals
map to explicit `/` grants; once a connection has path grants, the old field is
never unioned back in. Overlapping pairs are additive, so a root grant covers
all narrower rows until removed or edited.

The isolated relay captures the document URL synchronously at `document_start`
before page scripts. Every operation checks that immutable original path and the
current grants. History API navigation cannot acquire another path's grants; an
approved document retains its original scope through SPA navigation. A full
navigation/reload establishes a new identity. Old relays lacking original-load
metadata are denied and must reload. Browser host permissions/match patterns cover
all ports, while broker grants still check the exact origin including its port.
HTTP is allowed only on localhost/127.0.0.1 for development; deployed apps require
HTTPS. The relay accepts top-level same-window messages only. The broker derives
the actual sender origin from browser metadata and accepts original-load context
only from its own isolated relay, never a page-supplied claim. Path grants are an
extension policy, not a browser origin boundary: same-origin sibling windows
with references can script each other. Mutually untrusted apps require separate
origins for that stronger isolation.

## Build and publication

This section describes the **prepared integrated candidate**, not a live deployment.
Pages remains **workflow mode**, matching the parent's latest remote observation.
The earlier private-S3/branch-mode proposal is superseded by the clarified capture
policy. No new S3/App setup or Pages UI switch is needed; see
[UI preview delivery](ui-preview-delivery.md).

After activation, successful CI Pages deployments add a `github-pages` commit status linking directly
to the published branch preview and a `github-pages/storybook` status linking to
its mock-data Storybook. Branch-deletion cleanup deployments link `github-pages`
to the updated preview index instead. Statuses are posted only after Pages
confirms deployment; the workflow summary also includes these links.

`pnpm run pages:build` builds the existing hosted pages, the TanStack SPA at
`app/`, and the mock-data React Storybook at `storybook/` into `hosted-dist/`.
`pnpm run hosted:build` remains available to build the hosted pages and SPA
alone. The Storybook uses relative assets and same-origin Monaco workers under
its branch subdirectory. No runtime application backend is needed.

The sole publisher is `ci.yml:pages`. For a branch push it requires both existing
`verify` build/browser checks and the same-run `ui-preview` producer to succeed:

1. Uses the job's `GITHUB_TOKEN` with Contents/Pages/statuses write and OIDC
   permission, as in the existing workflow-mode deployment.
2. Retrieves `hosted-dist/`, `ui/dist/` and separate
   `pi-web/client/storybook-static/` through pinned `download-artifact`. Lookups
   default to this run, with SHA/attempt-bound names and no fallback. Uploaded
   directory contents extract directly into those exact consumer directories.
3. Validates source identities, including Expo's exact expected run/attempt,
   then assembles all three payloads in one `scripts/publish-hosted.mjs` invocation.
   Hosted owns the non-`ui` children of `previews/<branch-slot>/`; Expo owns its
   `ui/` child; Pi Storybook owns `pi-web-storybooks/<branch-slot>/`.
4. Preserves peer previews, prunes deleted source branches, regenerates the root
   index and `previews.json`, and checks the complete-site budget. Branch-head
   rechecks prevent stale builds or recreated-branch cleanup from rolling back
   current previews. Both hosted `sha` and Expo `uiSha` advance together.
5. Pushes one ordinary, non-forced commit to `gh-pages` using `GITHUB_TOKEN`.
   Lost push responses require exact remote-commit reconciliation, not replay of
   a stale tree. Pinned `upload-pages-artifact` uploads the assembled `pages-site`.
   Its exact output `artifact_id` is passed as `PAGES_ARTIFACT_ID` to the existing
   `cli/deploy-pages.ts`, which obtains OIDC and polls that deployment to success.
6. Verifies served Expo `build.json` against the same run/attempt before reporting
   its success; the job also reports hosted/Storybook URLs and summary links.

The candidate retains **GitHub Actions / workflow-mode Pages**. The gh-pages tree
is maintained for publication state, but a push does not trigger the deployment:
the exact uploaded artifact is deployed explicitly. No migration or live deployment
acceptance is claimed here.

PR verification builds/tests but never publishes a duplicate PR copy. Fork PRs
do not get publication tokens. Branch-delete events also clean up once this
workflow exists on the default branch; until then, each successful publication
still prunes deleted branches. Recreated branches and stale builds are checked
before pushing. Publishing is serialized across branches with cancellation
disabled for a running publication. GitHub can replace an older pending job when
multiple jobs queue; rerun a canceled branch workflow if its first preview did
not publish.

### Storage policy

- One current set of payload slots per source branch, never per commit.
- Replace each supplied payload's owned slot, removing its superseded assets.
  Hosted replacement preserves the Expo child; hosted cannot supply a `ui` child.
  The complete CI publisher supplies all three payloads together.
- Publish only the three producer directories above, including hosted and Pi
  Storybooks. Dependencies, extension ZIPs, private results, credentials and
  browser recordings are not Pages inputs. Source-map/diagnostic handling belongs
  to the producers, not a blanket publisher filter: Pi's compact application
  source maps remain included; hosted Storybook staging omits its maps and
  `project.json`.
- Maximum 36 MiB per build (app + Storybook + Pi Web chat and their local assets)
  and a user-approved 96 MiB (100,663,296 bytes) for the assembled site.
  This explicit pilot decision supersedes the historical 64 MiB choice; no assets
  may be removed or individual slots enlarged to fit the aggregate.
  The separate Expo payload remains limited to 36 MiB and Pi Web Storybook to
  14 MiB. Oversize publication
  fails before pushing, preserving the existing site.
- Ordinary build/browser inputs and Expo/Pages artifacts use one-day retention;
  extension products and browser evidence use the baseline repository default.
  Expired artifacts require rebuilding. Use **Re-run all jobs** to regenerate
  same-attempt inputs; consumer-only reruns fail closed on missing current-attempt
  artifacts. Firewall/network-audit, OTel and trace-context captures are excluded;
  main CI setup/uploads remain disabled. The separate observability smoke retains
  its profile checks in source but is disabled because its shared action pin
  transitively uploads OTel signals/traceparent; its explicit CargoWall upload was
  removed. Ephemeral local captures are allowed, but retained captures need
  separately configured private storage. Ordinary Playwright debug traces,
  screenshots and reports are allowed browser-test artifacts and remain unchanged.
- Git history remains append-only: no force pushes or automatic rewriting.
  Deleted files disappear from the served tree, but Git history still consumes
  cumulative storage. Any eventual history compaction needs a separate decision.

The dependency-free publisher, attempt-bound artifacts and explicit workflow-mode
Pages deployment/readback make slot ownership, cleanup, size limits and stale-build
handling explicit and testable. Local fixtures are not evidence of real provider
permissions, canonical CI handoffs or served Pages acceptance.

## Current domain setup

The obsolete inherited account-level custom domain has been removed. The project
is served at `https://mickmister.github.io/github-ultimate/` with HTTPS enforced.
Enter the deployed origin and intended app directory in connection settings,
including browser host permission. Choose a project or preview subtree at runtime;
the extension has no built-in account, project or deployment grants.

## Verification boundary

Tests cover branch replacement, peer preservation, deleted-branch pruning, stale
builds, size limits, symlink rejection, relative assets, exact origin grants,
connection isolation, Git object bounds, integrity verification and revocation.
Packaged Chrome tests run the production
hosted build under a nested preview URL with actual extension messaging/storage
and simulated GitHub network replies, including workspace discovery, document
reading as inert text, automatic reconnection/selection restoration, incompatible
request/old-relay diagnostics, Beads manifest inspection and revocation of an open
document tab. Browser host access is pre-granted only in
the unattended test manifest; actual users approve it through browser UI. Signed
iOS transport remains a real-device acceptance item.
