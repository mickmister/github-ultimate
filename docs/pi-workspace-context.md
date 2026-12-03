# Read-only Pi Chat workspace context

Chat exposes `workspace_sources` and `workspace_files` as direct Pi tools. The
existing bounded QuickJS `codemode` tool calls the same capabilities for scripted
investigation. Pi owns the model/tool loop and durable assistant/result boundaries.

The sole definitions live in `src/workspace-source-tools.ts`, using pinned
`devframe/rpc` 1.4.0. Direct Pi (`hosted/workspace-source-pi.ts`), codemode and the
official MCP SDK projection (`src/workspace-source-mcp.ts`, SDK 2.4.0) invoke those
same definitions. Input schemas remain in `src/workspace-context-interface.ts`;
defaults are normalized explicitly and undeclared fields are rejected before
calling a host service. JSON output, including provenance and coverage, has the
same shape across adapters. Input JSON schemas preserve optional defaulted fields.

The browser binding supplies the existing authorized `PiWorkspaceContext` service,
refreshes the conversation scope and spends the same capability budget for direct
and scripted reads. Fresh invocation bindings do not replace turn-pinned source
identity or grant access. Direct read errors retain Pi's error status and failed
tool/capability telemetry; source arguments/content stay out of telemetry.

The MCP factory requires a host-supplied service/context factory and an explicit
tool allowlist; it does not start a public endpoint, accept credentials in model
arguments or remotely expose an arbitrary browser's cache. A host must bind its
own authenticated source service. Browser source migration is independent of the
separately qualified Devframe workflow-dispatch cutover.

```js
text(await tools.workspace_sources({}));
text(await tools.workspace_files({
  operation: 'read', source: 'documents', path: 'projects/example/design.md',
  startLine: 1, lineCount: 100,
}));
text(await tools.workspace_files({
  operation: 'search', source: 'github:app', path: 'src', query: 'createSession',
  offset: 0, limit: 20,
}));
```

Discover source IDs rather than assuming a member called `app`. `connectionId`
can resolve ambiguous GitHub authorization; without it, each repository must have
one uniquely approved connection. An invocation cannot change its connection
selection. Separate uniquely authorized connections can serve storage and sources.

## Sources and revisions

- `documents`: verified regular files under the selected nugs workspace's
  `documents/` tree. One exact document snapshot and manifest are opened per
  explicit invocation. Reads return blob version, snapshot, canonical workspace
  identity and a revision-pinned document viewer URL.
- `github:<manifest-member-path>`: associated repository source. Repository
  identity comes from a unique GitHub origin remote (or a unique GitHub remote
  when no origin exists), never a machine-local path. Branches resolve to published
  remote commits when context is first used in the invocation. All workspace
  source members require configured branches. All members of the same repository must use one
  consistent revision. Unavailable, conflicting, ambiguous and unpublished
  revisions produce source notices. Branch manifests do not retain observed local
  commits; publication/dirty flags remain separate from the actual read commit. Reads use
  verified lazy tree/blob operations and return exact GitHub commit URLs.
- `s3:<configured-id>`: explicitly bound workspace object files. No S3 source is
  inferred from the chat storage connection, a connection name or a broad bucket
  grant. Configure these using the document described below.

Source content is data, not permission to bypass the selected workspace or host
grants. The agent receives no credentials, arbitrary fetch or shell capability.
Every capability rechecks workspace scope and original host authorization,
including before returning cached content. Native Git reads reuse the shared
actor/installation checks and query-only GraphQL validator. The native host must
include `agentGraphql`, `agentTree` and `agentBlob` support; update older hosts.

## Optional S3 bindings

Publish `workspace/context-sources.json` in the selected nugs document namespace:

```json
{
  "schema_version": 1,
  "sources": [{
    "id": "notes",
    "kind": "s3",
    "endpoint": "https://s3.example.com/",
    "bucket": "workspace-files",
    "prefix": "workspaces/example/notes/"
  }]
}
```

This config records a remote association, not credentials or a device-local
connection UUID. Exactly one locally approved, read-enabled connection must match
the endpoint and bucket, with a grant containing the entire configured prefix.
Prefixes must be nonempty and end in `/`; returned keys cannot escape them.
Missing config leaves S3 unavailable with an explicit notice. Invalid S3 config
does not disable otherwise valid document/GitHub sources.

Listing metadata is cached for the invocation. Reads verify listed size and ETag
when available; a discovered version ID is sent in the read request. Results
retain returned version ID, ETag and SHA-256 of the bytes. Observed version IDs
are distinguished from explicitly version-pinned requests. Unversioned objects
are cached by their validated bytes after first read, not represented as an
atomic multi-file snapshot. Listing/read races detected by metadata fail explicitly;
start a new invocation to refresh. Changing credentials/configuration revision or
revoking the read grant prevents reuse of cached S3 text.

## Bounds and coverage

`workspace_files` supports:

- `list`: shallow directory metadata, paginated by `offset`/`limit`.
- `find`: case-insensitive literal substring matching on paths below `path`.
- `read`: UTF-8 text line windows, returning `startLine`, `totalLines`, `nextLine`.
- `search`: case-insensitive literal substring content search, with line numbers,
  per-file provenance, skipped/error reasons and continuation by file offset.
  `ignoreCase:false` selects case-sensitive matching. For GitHub sources in Pi Web,
  `regex:true` uses line-oriented RE2JS patterns in the source worker. Invalid or
  unsupported patterns fail before file downloads; backreferences/lookaround and
  multiline matching are not part of this interface.
- `size`: enumerate metadata below `path`, without fetching file contents. Returns
  logical path bytes, unique blob bytes, estimated residency and directory totals.
  Incomplete inventory totals are lower bounds, never a preload admission pass.
- `prepare`: size and hydrate a GitHub scope only if its complete inventory fits
  the prototype budget. Otherwise returns `mode:directory` without downloading its
  payloads; list directories, narrow `path` and prepare/search those scopes.

There is no source mutation, symlink traversal or submodule traversal.
Read limits are 2 MiB per regular file, 200 lines and 16,000 characters per
window. A line too long for a window fails explicitly. Results contain at most
100 entries/matches; search examines at most 32 files per call. Walks stop at
2,000 files or 128 directories; S3 inventories read at most 20 listing pages.
Each invocation allows at most 32 source members, 2,048 context host requests and
32 MiB of context response bytes, within the existing Pi/codemode budgets.

Coverage states whether traversal/search finished and which directory/file range
was examined. Binary, oversized, unsupported or failed files are listed as
skipped. Additional matches omitted by a result limit are reported. Incomplete
coverage never proves absence; use a narrower path or read the specific file.
`remainingDirectories` identifies queued subtrees; `incompleteDirectories` names
directories whose inventory overflowed the bounded walk. Use paginated `list` in
those directories. Content larger than 2 MiB is explicitly skipped in this
prototype, including files beyond older native hosts' smaller limits.
Stop, workspace navigation and required checkpoint failure prevent subsequent
reads/results from proceeding. Tool results and their provenance are saved in the
normal transcript; reload does not execute them again. A new explicit invocation
creates a fresh context snapshot, while old results retain their original pins.

Automated acceptance covers multiple repositories, changed remote heads, hostile
paths/blobs, revoked cached authorization, S3 binding/races, and production-browser
Pi → QuickJS → native Git/S3 → checkpoint → reload. Fixtures do not establish a
physical-device or live-provider acceptance run.

## Browser source cache and mobile working sets

Pi Web starts read-only source sizing/warmup when a chat opens and stages another
warmup before subsequent turns. The conversation status distinguishes loading,
fully hydrated source, directory mode and preload failure. The foreground tool
context independently resolves and authorizes its invocation's branch pins, so a
branch update cannot mix revisions into an executing turn. Warmup failure does not
disable source discovery/scoped reads or imply that a complete snapshot is ready.

GitHub source blobs live in a shared Web Worker and raw-byte IndexedDB cache,
partitioned by connection, user, installation, storage workspace and source
repository. Blob OIDs deduplicate unchanged content across chats/revisions within
that partition. Immutable directory metadata is persisted by tree OID and verified
against that OID on restore. Each refreshed snapshot resolves its root, reuses
unchanged trees/blobs and loads missing objects. There is no browser working-tree
editing model or source payload added to S3 conversation checkpoints.

Prototype policy (`src/source-limits.ts`): 32 MiB estimated worker residency,
64 MiB persistent payload storage and 4,096 persistent objects. Memory eviction is
LRU; disk eviction is oldest-access-first, transactional with publication. Disk
eviction can remove trees or blobs and is never a loss of edits: these objects are
re-fetchable immutable source. Quota failures retain memory operation and are
reported by `prepare`'s cache status. Estimates reserve three bytes per raw source
byte for raw bytes plus decoded UTF-16, with separate inventory estimates;
temporary RPC/decoding copies, UI and agent heaps are additional. These constants
are conservative prototype policies, **not measured safe iPhone/iPad heap limits**.

Oversized repositories remain usable through a bounded directory working set on
iPhone/iPad. The agent can traverse metadata, prepare a subtree and search/read
within it; searching larger scopes pages through files. A complete repository-wide
scan still eventually reads all relevant files. LFS pointers are Git blobs, not
hydrated external LFS payloads. No API storage-size metric or disk quota substitutes
for physical-device memory testing. Source text is tool data, not inserted wholesale
into the model prompt.

Run `pnpm exec playwright test --config playwright.source-search.config.ts` for
Chromium and mobile-emulated WebKit coverage of the released RE2JS worker, IndexedDB
reload, delta downloads, authorization changes, eviction and cancellation. This
establishes browser compatibility, not installed iPhone/iPad memory acceptance.

`tests/workspace-source-tools.test.ts` checks direct RPC/Pi/official MCP schema and
default parity, allowlists, authority rejection, revocation, cancellation and actual
Pi tool-call/error semantics. Standalone Pi/MCP source bundles and the QuickJS
worker are gated against external Node imports. Published Devframe 1.4.0 has an
unused Node crypto import; `scripts/portable-devframe.mjs` permits only its removal
by tree-shaking and rejects it if retained. The complete Pi runtime separately
retains its pre-existing guarded `pi-ai` Node-environment probe; that exception is
not permitted in the standalone source-adapter bundles. Production-browser tests
exercise direct source calls and existing codemode through real Pi/native brokers,
durable checkpoints and reload without replay.
