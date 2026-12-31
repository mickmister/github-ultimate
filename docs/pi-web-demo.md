# Alohak: durable browser conversations

The `/pi-web/` branch preview now runs a real text-only Pi 1.5.2 agent and stores
its conversations in the selected private S3 location. The old static demo and
tab-memory-only adapter have been superseded. The production source is
`pi-web/client/`; upstream provenance and license remain in `pi-web/UPSTREAM.md`.

## Browser setup

1. Install/reload the current browser extension. Configure a **Connect to ChatGPT**
   device-code connection or an existing OpenAI-compatible endpoint/header
   inference connection ([setup and limitations](connections.md#connect-to-chatgpt-browser-inference)),
   and S3 storage with reads/uploads enabled and overwrites
   disabled. Keep the same endpoint, bucket, prefix, region and addressing on each
   device; local connection UUIDs and credentials can differ.
2. Grant both connections the Pi Web origin and a directory containing `/pi-web/`.
   The preview's parent directory can cover both `app/` and `pi-web/`. A grant only
   for the sibling `app/` or old `pi/` entry does not cover `/pi-web/`.
3. Reload Pi Web. If exactly one connection of each kind is available, it is
   selected automatically. Otherwise open the gear **Settings → Connections** and choose explicitly.
4. Choose a nugs workspace, then select **New conversation** and compose a draft. No conversation, URL identity
   or S3 object is created until the first message is sent. That message is saved
   in the background while model generation and tools proceed; the settled reply
   is saved automatically. The URL then contains the exact conversation,
   checkpoint/version reference and a fingerprint of the storage location.
5. Reload or reopen the ordinary page URL to restore the conversation's latest
   saved continuation without resending. On another authorized device,
   use the same location and an inference connection with the saved model.
   **Conversations** shows one title/metadata row per canonical conversation UUID,
   opening its most recently saved continuation. **Refresh conversations** discovers
   other device saves and updates the open conversation when it is settled and
   saved, retaining an unsent composer draft. Search filters conversation titles. Listing resolves all S3
   pages before grouping, so a conversation never appears once per checkpoint.
   The footer shows the frontend build. Runtime scripts are requested with that
   build pin and must expose catalog protocol v2; incompatible cached scripts
   show a reload message instead of silently returning checkpoint-level entries.
   The view also deduplicates catalog entries by canonical session ID.
6. **Copy conversation link** creates an explicit historical link with
   `view=checkpoint`; that link stays pinned even across reloads. Selecting a
   conversation in the sidebar returns to its latest saved continuation. Older
   URLs without this explicit mode follow the latest conversation, using their
   checkpoint reference only as a fallback if no catalog entry exists.

## Client startup diagnostics

Pi Web automatically starts a bounded, page-memory OpenTelemetry recorder before
React hydration. No conversation or **Start collecting** action is needed.
**Settings → Connections → Client diagnostics** shows buffered, active and dropped
span counts, **Upload diagnostics to S3**, and **Clear diagnostics**. Clearing
does not stop collection; reloading discards the page buffer and any retry snapshot.

Capture includes browser navigation and available paint entries, hydration,
runtime loading, inference/S3 connection discovery, preference restore, preview
loading, conversation listing/restore, Beads initialization, workspace CI,
workspace navigation and new-conversation readiness. Queue/request and overlapping
source-preparation, agent/model and background-save spans distinguish waiting
from agent work. Operation names are allowlisted; no prompts, script/tool payloads,
credentials, raw URLs, workspace names or exception text enter these spans.

Upload snapshots existing data while collection continues; there is no automatic
client upload. A failed immutable snapshot is retained for explicit retry even if
the rolling buffer advances. Uploads and background writes share one S3 transfer
lane, preserving a native transfer slot for inference. Capture itself performs no
network or storage work. The recorder holds at most 128 completed and 128 active
spans, exports at most 128 children plus a page root, and reports omitted spans
using `pi.dropped_spans`. Active spans are marked `pi.outcome=in_progress` in the
snapshot, not represented as completed work. Input/output limits are 128/512 KiB.

Update the extension/native host for the separate `s3ClientTelemetry` operation.
Choose readable, upload-enabled storage with overwrites disabled. The host writes
SNAPPY Parquet under
`<prefix>telemetry/pi-client/<date>/<page-UUID>/<trace-ID>-<upload-UUID>.parquet`,
with scope `pi-client-performance` and service `github-ultimate-pi-web-client`.
After successful upload, the UI displays a copyable **S3 diagnostics URL**: a full
HTTPS S3 endpoint/bucket/object URL, including `versionId` when the provider
returns one. Backblaze requires a returned version; R2 uses the unique immutable
key without a version parameter. No success URL is shown after failure.

This is a private object locator, not a public or presigned download. It has no
embedded credential or expiring signature. A later agent needs an authorized S3
client and read permission for that endpoint, bucket, key and version; existing
host reads still enforce original-document grants, revision and allowed prefix.
The object remains available only while bucket lifecycle/version retention and
access permit it. In-app Pi does not yet have a general diagnostics-URL reader;
copying the URL does not grant it arbitrary S3 access.

## Pi tool performance telemetry

Each explicit Send or Continue collects one OpenTelemetry trace and exports it as
**SNAPPY-compressed Parquet** after the turn's background save queue settles. It uses the selected
chat storage and its existing host-owned credentials/grants; no collector endpoint
or browser-held S3 credentials are needed. Update the extension/native host as well
as the hosted frontend: delivery uses the scoped `s3PiTelemetry` operation. Older
hosts show **Not uploaded** without failing the saved conversation.

Objects are append-only and separate from conversation discovery:

```
<connection-prefix>telemetry/pi-agent/<YYYY-MM-DD>/<conversation-UUID>/<trace-ID>-<upload-UUID>.parquet
```

The host validates a bounded OTLP/JSON envelope, then writes one span per row:

- `pi.agent.invocation`: overall invocation wall time, conversation/branch UUIDs
  and success/interrupted/error outcome. Every invocation has a new trace ID.
- `pi.agent.tool`: codemode/direct source-tool execution duration, provider tool-call ID and outcome.
  It includes QuickJS startup/execution and awaited host work.
- `pi.agent.capability`: nested `workspace_sources`, `workspace_files`, Beads and
  workflow capability timings/outcomes, parented to their tool span. Caught
  capability failures remain error spans even if the script recovers. A failed
  sandbox result is also marked as an error without changing agent behavior.
- Resource `service.name=github-ultimate-pi-web` and the built source SHA in
  `service.version` for comparing performance across deployments.
- `pi.chat.save`, `pi.chat.sources` and `pi.chat.model` phase
  timings make overlapping save/model work visible. `host.transport` identifies
  native versus extension transport.

Parquet columns include `trace_id`, `span_id`, `parent_span_id`, `name`, `kind`,
exact INT64 `start_time_ns`/`end_time_ns`, `duration_ms`, `status_code`, scope and
service identity, plus `attributes_json` and `resource_attributes_json`.
Parent durations include child work;
do not sum them as exclusive time. Inputs, script text, outputs, prompt/reasoning,
credentials, connection endpoints and error messages are not recorded.

Capture is bounded to 256 tool/capability/phase spans plus the invocation root,
128 KiB of validated OTLP input and 512 KiB of Parquet output, with
`pi.dropped_spans` reporting omitted spans. Incomplete
capabilities still running after Stop are omitted rather than assigned fabricated
completion times. Export is best-effort, once per invocation, outside Pi's tool
and message barriers. An upload failure does not mark conversation data unsaved,
replay a tool or trigger inference. Closing/reloading the page before export can
lose that trace; there is no persistent telemetry outbox or automatic retry.
Uploads share the existing bounded host transport with other S3 operations.

**Settings → Connections** shows the current local invocation's export status,
trace ID and saved object key (in its title). The status is local diagnostics,
not part of the portable conversation checkpoint. Use the same private bucket
access controls and lifecycle retention for these objects as other diagnostics.

## Workspace browsing and preview links

Open Pi Web's workspace chooser, or choose a nugs workspace in Documents and follow its **Pi Web** link. The GitHub
connection must also authorize the Pi Web directory. The sidebar displays the
selected workspace name; its switching icon opens the workspace chooser, which
selects the page scope by the storage repository and nugs workspace namespace.
The URL's `repository` and `workspace` parameters are authoritative for conversations
and previews. A bare URL shows the chooser rather than unscoped chat content.
**Unassigned migration inbox** contains older conversations without workspace
metadata; it permits reading/moving them, but no new conversations or inference.
**New conversation** inherits the selected workspace and still writes
nothing until the first send. Changing workspace preserves an unsent composer draft.
Under **Settings → Connections**, **Move conversation** assigns a saved conversation to an
existing authorized workspace or back to Unassigned.

**Change workspace** and the preview menu's **Choose workspace** open the in-page
chooser. Switching scopes adds a browser history entry; Back/Forward and reload
restore that scope. A conversation URL whose current association is elsewhere
shows an explicit destination instead of changing scope or rendering its transcript.
Catalog refresh detects moves made on another device and preserves an unsent draft.
Old unscoped conversation links are upgraded using their durable catalog identity.
Shared links omit device-local GitHub connection IDs; a receiving device resolves
a unique authorized connection for the explicit storage repository. Ambiguous or
missing authorization requires choosing the connection in Documents and never
changes the URL's workspace. Preview data from another scope stays hidden while
navigation/configuration loads; superseded preview requests cannot replace it.

The workspace navigation has a single **Chat** tab. The sidebar prioritizes the
conversation list and workspace name, with a subtle title-search field and icon
buttons for refresh and a new conversation (pencil/draft). Connection selections
and appearance live in the gear **Settings** modal; it remains open across device
layout changes without losing the draft. **Alohak** branding opens the exact route
in the native app from mobile browsers, using the existing navigation-only custom
scheme. On desktop or inside Alohak it opens the current deployment's `app/` home.

Association is a separate immutable, readback-verified `pi-web-catalog-1` record
under a deterministic metadata UUID in the same S3 checkpoint namespace. Moves do
not rewrite transcript checkpoints, invalidate pinned history or let an older
device's next reply undo a move. Reload and catalog refresh read the current
association. This picker browses existing nugs workspaces; provisioning a new
workspace from repositories remains pending, as do archive/delete actions.

The composer **Preview slots** menu reads `workspace-config.json` from the selected
nugs document snapshot. Each repository defines named services with either a
`github-pages` provider (`baseUrl`, relative `path`) or an explicit `url-template`
provider (`url`) for Cloudflare/custom hosts. Templates support `{workspace}`,
`{branch}`, `{owner}`, `{repository}` and `{previewDirectory}`. Branch context comes
from the matching manifest repository, and `previewDirectory` uses exactly the
publisher's sanitized branch prefix plus SHA-256 suffix, with cross-runtime parity
tests (the Pages publisher intentionally requires no npm installation). Example document:

```json
{"schema_version":1,"repositories":[{"repository":"owner/repo","previewSlots":[{"id":"storybook","title":"Storybook","service":"storybook","provider":{"kind":"github-pages","baseUrl":"https://owner.github.io/repo/","path":"previews/{previewDirectory}/storybook/"}}]}]}
```

Links open a new tab with no opener and preserve the draft. Refresh rereads the
configuration; this menu does not start services or deploy them. Missing config
shows an empty menu; malformed config or unavailable repository context shows an
explicit error. Git/nugs reads use the existing host GitHub bridge independently
of inference/S3 transport. Credentials stay with the host.

## Import conversations copied to another storage location

Checkpoint bytes include the original endpoint/bucket/prefix/region/addressing
fingerprint. Copying B2 objects to R2 with Super Slurper preserves that old binding;
changing extension settings alone does not migrate it. This is separate from R2's
unsupported version-specific operations and the HTTP 501 fix.

After copying, open **Settings → Connections**, choose the destination R2 storage
and select **Load conversations**. Close Settings, then choose **Import copied
conversations**. Copied conversations are reported separately until imported;
they do not prevent fresh conversations in the destination from working.

Import writes small immutable, readback-verified authorization records to the
destination. It preserves original checkpoint bytes, IDs, messages, workflow
receipts, workspace associations and branches. The records bind the old storage
fingerprints to this exact destination and work on another authorized device;
copying them to a third location does not authorize that location. Concurrent
import records are unioned rather than replacing each other's authorizations.

Reload and import do not resend messages. Open the imported conversation, then
explicitly choose **Continue interrupted turn** if appropriate. New continuation
checkpoints use the destination fingerprint; original checkpoints remain unchanged.
R2 reads discard copied B2 version fragments while verifying each content-addressed
object's bytes. Old links naming the B2 storage location must be reopened through
the destination catalog; newly copied links name R2.

## Read-only workspace context

Chat exposes `workspace_sources` and `workspace_files` directly and within codemode
from the same Devframe definitions. They provide scoped document/GitHub/S3
discovery, listing, path search, literal/RE2 content search, sizing, bounded cache
preparation and line-window reads. Sources carry exact revisions and provenance,
with verified blob caching and one source commit per repository per invocation. S3 requires
explicit published workspace bindings; the chat storage prefix is not implicitly
exposed as workspace files. See [workspace context tools](pi-workspace-context.md)
for examples, optional S3 configuration, coverage/limits and native host support.

## Mobile setup

Alohak's native settings now include inference and S3 chat connections. Endpoints,
headers and signing credentials remain native; secrets use generation-bound secure
vault chunks and never AsyncStorage. Set the deployment to the `/pi-web/` URL and
grant both connections to it. This requires a mobile update containing the new Pi
bridge; a website refresh cannot update an older installed native JavaScript bundle.

The native path reuses the S3 and inference engines, a portable SigV4 signer and
the existing original-document authorization. Large requests and responses use
bounded ordered transfers, keeping every native ingress frame within 16 KiB.
Navigation/background invalidation clears transfer state and aborts native model
requests. This does not implement native-owned or lock-screen Pi execution.

## Durability and continuation

`hosted/pi-chat.ts` validates the `pi-web-chat-1` checkpoint profile. It uses the
existing `s3Checkpoint` broker operation under the approved
`pi-sessions/<session UUID>/` prefix, verifies payload SHA-256 and reads back the
exact stored object. B2 uses ordinary PUT and requires a returned version ID;
restore uses that exact version. Other endpoints retain create-only PUT behavior.

Conversation messages save in the background, independently of model generation,
tool execution and model follow-up. The queue keeps one upload in flight and one
latest immutable full snapshot, coalescing intermediate updates when storage is
slow. Completed turns release the composer immediately; another turn, context
attachment or conversation switch does not wait for S3. Unsaved conversations stay
available in this page's in-memory sidebar while their uploads finish.

The UI independently displays **Working · saving…**, **Working…** and
**Saving in background…**. Save failure retains all in-memory messages and tool
results, displays a separate save error and **Retry session save**, and does not
abort or pause the agent. A new turn or explicit retry attempts persistence again.
Retrying a save never reissues inference or tools. Workflow dispatch intent and
receipt persistence remain explicit effect-recovery requirements; a failed workflow
journal operation rejects that tool operation without aborting ordinary chat.
Copied checkpoint links include only their saved revision. Reload or page/process
termination can lose messages not yet uploaded; there is no persistent local outbox.

A page reloaded from a pending checkpoint shows an interrupted turn. It never
automatically reissues the request; **Continue interrupted turn** is explicit.
Each restored device continuation gets a separate branch identity and records
its exact parent reference. There is no mutable latest pointer, cross-device lock,
last-write-wins overwrite or automatic branch merge. Explicit copied links pin checkpoints;
refresh and select the conversation to open its most recently saved continuation.
Selecting that continuation does not merge or delete other branches. Empty drafts
created by older builds and workspace-agent checkpoints are omitted from the chat
sidebar. Immutable checkpoint objects remain internal history.

### Provider transport

Chat uses **medium reasoning**. Modern streaming connections use Pi's
`streamSimple` adapters, which translate the agent's thinking level into the
provider's effort field (`reasoning_effort` for Chat Completions and
`reasoning.effort` for ChatGPT Responses). The configured endpoint/model must
support that effort setting. The legacy JSON compatibility transport remains
text/tool-only and does not enable reasoning.

Provider-returned thinking and its signatures are saved with each completed
assistant message. Reload restores saved thinking from S3, but an unfinished
stream (text or thinking) can be lost before its message-end checkpoint completes.
This is not per-token persistence or recovery of hidden provider reasoning.

Updated extension/native hosts advertise `http-stream-v1`. Pi's OpenAI-compatible
provider adapter then owns request conversion, SSE decoding, thinking/text/tool
deltas and usage accounting through a custom `fetch` (`hosted/pi-fetch.ts`).
The synthetic page URL and API key are placeholders: the host fixes the actual
configured endpoint/model and applies its private custom headers. No arbitrary
page URL, credential headers or provider error bodies are forwarded.

`inferenceOpen` returns HTTP status and allowlisted response headers. Ordered,
pull-based `inferenceRead` requests return bounded text chunks; Stop, revocation,
document invalidation and a 90-second deadline cancel the host reader. Provider
responses remain limited to 2 MiB, requests to 1 MiB, and each chunk to 16,384
UTF-16 code units without splitting Unicode scalars. Native transfers retain the
existing frame bound and use a portable incremental UTF-8 decoder.

Install/reload an updated extension or receive the corresponding mobile update
to use this transport. Already-installed hosts without the advertised capability
continue using the bounded nonstreaming compatibility adapter. Website updates
alone cannot add a host operation. Streaming render snapshots are immutable so
the retained memoized upstream UI sees each delta; only settled replies are saved.
The historical `/pi/` POC is compiled with `PI_LEGACY_POC` and retains its original
nonstreaming transport and unchanged 768 KiB cap. The production Pi Web/workspace
app bundles include the SDK within their existing independent budgets.

The production entry does not patch global fetch/EventSource and ships no sample
repository, fake provider account or canned conversation. It retains upstream rich
message rendering. Tools, shell/filesystem, model switching
within a conversation, native background execution and old workspace-agent
checkpoint migration are outside this text-chat slice.

### Agent tool availability

The standalone `/pi-web/` chat exposes direct read-only `workspace_sources` and
`workspace_files` tools, plus `codemode` for workflow discovery,
launch/status/operations, review publication, Beads queries and scripted source
reads. Source RPCs use `src/workspace-source-tools.ts` Devframe definitions;
`src/pi-capabilities.ts` projects those into the codemode catalog. The separately
qualified workflow-dispatch Devframe cutover is not implied by source migration.
See [workflow tooling](pi-workflows.md)
for workspace binding, bounded Pi continuation and durable recovery. Its S3 saves
are application lifecycle operations, not model-invokable tools. Storybook's
file/shell tool cards demonstrate retained rendering only; the production browser
agent has no ambient shell or unrestricted network.

Pi Web is the sole browser-agent implementation. The original hosted-app agent
(`/app/#/agent`) and standalone `pi.html` proof were retired; their source and
documentation remain in Git history (last pre-removal workspace commit `cb1774b`).
The maintained initializer is `BrowserChat` in `hosted/pi-chat.ts`, reached through
`hosted/pi-web-runtime.ts`. The `hosted/` directory also houses shared services;
its name does not imply the retired hosted-app agent.

## Checks

### Render recovery and production debugging

The runtime's Pi SDK tool blocks use `id`, `name`, and `arguments`. A display-only
adapter maps them to the imported renderer's `toolCallId`, `toolName`, and `input`;
canonical S3 checkpoints retain the SDK format. Partial streamed calls are safe to
render before their name/arguments have arrived.

Each message has its own ErrorBoundary, including its SDK-to-display conversion,
so one failed message leaves neighboring messages visible. A transcript boundary
backs this up without unmounting the chat hook/composer. **Retry display** retries
rendering only, never inference/tools.
An outer application ErrorBoundary offers explicit reload/home navigation for
larger failures and shows the build/stack. Reload restores only saved state.

Production UI chunks and the extension runtime have linked source maps. Enable
JavaScript source maps in browser DevTools to inspect original first-party UI
source/lines. UI maps embed application source; dependency-only maps are compact
empty maps, and mixed maps omit dependency source text. Runtime maps retain source
paths/mappings without embedded source text. Maps count toward the unchanged
12 MiB Pi Web budget. No conversations or credentials are included in build maps.

`ChatSnapshot.messages` derives from the pinned published Pi SDK's `AgentMessage`
union. The display adapter uses the published content types and exhaustive
switches, rather than casts to the renderer's historical types. Chat Storybook
fixtures satisfy the same SDK contract. Client checks reject SDK types that become
`any`; parent checks reject direct SDK/renderer interchange. Demo-era ambient
stubs for `pi-agent-core` and `pi-ai` have been removed. The persistence schema
remains the runtime validator for supported saved messages and is compile-checked
as producing SDK-compatible messages. TypeScript alone cannot validate fetched JSON.

### Pi Web Storybook

Pi Web has its own React/Vite Storybook at `pi-web/client/.storybook/`, sharing
the production view components, upstream styles, Noto Sans Mono family and renderers.
The workspace app's Storybook stays independent. From the repository root:

```sh
pnpm run pi-web:storybook          # http://127.0.0.1:6012
pnpm run pi-web:storybook:build
pnpm run test:pi-web-storybook
```

Stories cover the conversation shell, draft, phone/tablet, interruption/save error,
Markdown/code, thinking/tool calls/results, streaming presentation, provider errors
and injected deferred-content loaders. Story fixtures never enter the production
entrypoint and do not enable live tool execution. `MessageView` no longer assumes
Node `/api/sessions` or `/api/agent` endpoints: optional display-only content loaders
come from the owning runtime through `MessageContentProvider`.

CI builds and browser-tests this Storybook separately and publishes one current
instance per branch at `/github-ultimate/pi-web-storybooks/<preview-directory>/`.
Its 14 MiB workbench budget is separate from the unchanged 36 MiB application
preview budget; both remain subject to the explicitly user-approved 96 MiB
(100,663,296-byte) aggregate site cap, including the separately bounded 36 MiB
Expo payload. This pilot choice supersedes the historical 64 MiB aggregate cap;
individual bounds and peer retention are unchanged.
Storybook metadata pins the source SHA, and branch cleanup prunes its workbench.

### Production checks

- Root, mobile and client typechecks; client lint and production static export.
- Chat tests: nonblocking background saves, coalescing, save failure/retry, portable connection IDs,
  restored history, divergent branches, model mismatch and tampered bytes.
- Native tests: secure-vault chunk restart, frame bounds, large responses, document
  invalidation and SigV4 conformance against the existing WebCrypto signer.
- Production Chromium/WebKit tests: six orientations, draft continuity, S3
  save/reload, independent-device restore/continue, branches, no global mock API
  traffic and no published demo manifest.
- Packaged Chromium extension: real brokers, private headers, signed B2 versioned
  checkpoints, reload/history continuation and continued interaction during save denial.

Remote services are controlled fixtures in these tests. Native wire emulation and
an iOS bundle export are not installed-device acceptance. Actual user inference,
B2 credentials, physical cross-device behavior and release installation need
separate verification.
