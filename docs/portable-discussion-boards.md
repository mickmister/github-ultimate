# Portable discussion boards and native presentation

The review route keeps its DOM editor mounted; discussion controls/transcript use the app's React Native components and canonical ConversationController outside that DOM surface. Phones use a right drawer, wide screens a side-by-side panel. Closing the panel preserves editor instance/history/camera and composer state; Escape/native Back closes it and returns focus to the controls toggle on web. The editor starts quiet on an edge-to-edge `#161b26` backing. Show controls exposes navigation back to the app. No global theme or dependency change is required.

## Explicit actions and storage

1. Select inference, chat storage, and workspace in Conversations. Use create-only chat storage for normal checkpoints.
2. Open controls → Open discussion. Choose a separate currently authorized board profile with read, upload **and deliberate overwrite** enabled. The profile editor exposes these grants, never upgrades them implicitly. Configured profile updates preserve explicit grant booleans.
3. Share/copy the stable board UUID. Another device selects that identity using its own authorized profiles. The UUID is not a capability or credential.
4. Reload remote board explicitly, then Save full board conditionally. A missing head authorizes a first `If-None-Match:*` write; an existing head uses its opaque ETag with `If-Match`. Full documents use portable payload version 2 inside the existing version-1 immutable revision envelope. Legacy contexts-only payloads remain readable by BoardStore but are rejected for full-scene overwrite by this UI.
5. Adding selection only edits the ordered unsent draft. Opening a linked conversation does not retarget it. Choose a destination explicitly; Send is the only session-allocation/model-effect action. Sessions/Stop stay keyed independently.

The document includes scene, camera, document notes/answers, ordered composite draft, failed recovery, destination, retained creation allocation IDs, context/session/checkpoint references, exact immutable image source identities/digests and logical chat/source storage identities. It excludes profile IDs, current scope epochs, credentials, executable authority and transcript/pixel checkpoints. Scene files necessarily contain board-owned pixels, not model checkpoint pixels. BoardStore rejects documents over 4 MiB before capability or upload effects.

Remote reload durably writes a complete pre-mutation recovery before preparation; a failed recovery write prevents application. Draft/failed-draft destinations, retained allocations, links and source board bindings are prepared before editor mutation. Remote restoration keeps saves blocked through catalog preparation, canonical opens and mounted-editor scene acknowledgement; only the final synchronous application adopts the loaded head. The editor independently fences local edits during asynchronous host permission. Its staged scene disables canvas input and all editor-mutating controls (including an already-open Reset confirmation, note changes, camera/fit/focus, tools and local saves) while awaiting acknowledgement. Such actions are unavailable, not accepted and later discarded; Reset works once the stage settles. Ref guards also reject callbacks queued before controls paint disabled. Focus camera moves are synchronous, and asynchronous selection preparation is fenced against intervening restorations/edits. Already accepted local bridge writes drain before a stage snapshots rollback state. Navigation and the native discussion panel remain reachable so authority cancellation is still possible. The host returns an explicit boolean across the native asynchronous boundary: missing/cancelled acknowledgements are non-success, never an implicit resolved success. Stage ownership lasts until its own rollback/release. At explicit document boundaries (incoming application, same-board rollback, and explicit Reset), the adapter replaces only the Excalidraw instance inside the still-mounted board/Expo DOM surface. The pinned public API merges binary files and cannot replace the dictionary coherently in place. A synchronous renderer-generation fence rejects every retired instance's output, including pending picker, decode, paste, file/drop/import, library and gesture completions. Pending input crossing that boundary is deliberately rejected, not accepted into the new document; retry it after settlement. Each new instance starts with the exact authoritative elements and complete files dictionary (including legitimate deleted-element/undo bytes), camera and transparent renderer background over the selected `#161b26` backing. A generation-local representation adapter computes the pinned public `restoreElements` baseline (`repairBindings: true`) before mounting, rather than treating the first `onChange` as trustworthy initialization. For an otherwise identical whole element, empty `boundElements: null → []` and fractional ordering-index synchronization with unchanged ID order (including its upstream version/nonce/timestamp bookkeeping bump) are representation-only; exact authoritative incoming/rollback values remain stored. The computed public-restored elements are supplied as detached renderer initialData so its second restoration is idempotent rather than generating another random index-repair nonce. Membership loss, geometry/text/source/live-binding/deletion repairs or other unexpected restoration differences are explicit errors, not silently hidden content inconsistencies. Any later element difference, even without a version bump, permanently retires that element's baseline exception and persists the renderer output; new/removed elements and changed/removed files are admitted normally. Untouched legitimate deleted elements and all original binary files survive unrelated edits. File metadata changes count as real file changes; camera and notes are independently admitted. Both renderer input and baseline values are detached snapshots so renderer mutation cannot alter authority. No stored-schema canonicalization, private renderer internals or file filtering are used. Explicit boundaries start new renderer history, including cancelled application; pre-boundary undo history is not retained. Ordinary drawer, controls, focus and orientation changes do not replace the instance or clear history/camera. Same-board cancellation restores the complete prior scene, notes, files and camera; effect supersession releases that stage before a newer stage snapshots local state. Only the originating stage can clear suppression or unlock input. It never rolls back over newer input or a superseding board. Operation/edit/lifecycle fences reject overlapping, superseded or newly edited preparations. A captured save excludes reload until it settles; suspension invalidates late completions. Failed application retains recovery and does not adopt a remote head. Restoration discovers sessions through the canonical authorized catalog, reconstructs local destinations against the current controller scope, and retains missing allocation identities without creating replacement sessions. Source references are admitted only against current scene membership. Reads recheck exact source provenance, immutable bytes/digest and selected current authority. Continuing an old-device admission requires reauthorization of every source, never acceptance of its saved scope. Missing/non-source historical admissions fail closed and need an explicit current-board admission.

## Conflict and lifecycle behavior

The chosen initial scene is announced separately from renderer edits and legacy
persistence, including when the first renderer output is unchanged. Initialization
does not increment the local-edit counter. DOM load epochs and host authority,
edit and restoration-operation ownership reject stale initial deliveries rather
than replacing a newer incoming scene. Unchanged connection-catalog polling
preserves the selected board profile's complete public value and its sync owner;
any actual profile field/revision/grant change still replaces that owner. Object
allocation alone is not an authority transition.

Browser image/history/pose fixtures seed both the legacy scene and the complete
current local recovery document coherently. They do not delete recovery or expect
the legacy key to override a valid full-board envelope on reload. The first-Save
regression disables incidental renderer publication and legacy persistence, and
the renderer-admission journey explicitly completes a real connection refresh
while acknowledgement is held, before checking the unchanged inert stage.

Polling is foreground-only and never autosaves/reloads. Remote change/access loss blocks saves without replacing local data. Save captures a document/edit counter so an older receipt cannot clear newer edits. Suspend aborts operations and fences completions; resume requires deliberate inspection. Local full-board recovery is separate from the legacy pilot scene key. Selecting another board or explicitly reloading preserves a pre-reload recovery document. Both current local recovery and pre-reload conflict recovery have explicit restore actions.

An uncertain write rejects even if suspension/disposal invalidates its acknowledgement, retains its exact originating attempt, and disables new writes. Process-local shared lookup keyed by board UUID and logical source storage exposes that attempt after screen remount under the same selected authority, including remount before the old acknowledgement settles. A shared pending-write fence blocks that replacement's load/save/reconcile until acknowledgement; late uncertainty notifies current owners and remains blocking until read-only reconciliation. A different board/storage cannot inherit it. This metadata is not a grant. **Process termination does not persist this attempt handle**: after a cold restart, inspect/reload the remote head explicitly; do not replay the prior write. Reconcile performs reads only, then requires explicit reload before another save. No timer, restoration, resume or reconciliation sends/replays a prompt, allocates a session, or retries an uncertain write. The crop boundary uses a shared tested FIFO PixelQueue: IDs/results remain independent under simultaneous occupancy; stale replies and closed authority cannot consume another request.

## Dependency-closure verification

The root and UI static-check jobs install independent graphs. Shared portable
schemas keep one implementation in `src/`; UI TypeScript explicitly resolves
`zod` from `ui/node_modules`, matching Metro's existing UI-first production
resolution. The Node strip-types pilot/chat tests use
`ui/scripts/register-shared-dependencies.mjs` because Node does not read
TypeScript paths. That hook resolves only dependencies declared by the UI owner;
it does not install packages or borrow the root graph.

On Linux with bubblewrap, from the repository root:

```sh
node scripts/check-dependency-closures.mjs root
node scripts/check-dependency-closures.mjs ui
```

These execute the actual root compiler/workflow-package check and the actual UI
deny-warning check plus static-CI test sequence, with the opposite dependency
directory hidden in a private child mount. Installed files and symlinks are not
modified. A missing dependency fails the real tool rather than a config-string
assertion. `ui-types` and `ui-export` modes additionally expose broader native
runtime closure limitations: standalone UI `tsc` follows native host/workflow type
imports, and Metro currently prepares native bundles using root-owned build tools
and workflow definitions even on web exports. Those paths still require the
existing root build graph; the UI static job does not install it. A passing static
closure is not a claim that standalone native preparation is UI-only.

## Pinned-renderer and acceptance limits

Excalidraw 0.18.1 has **no supported API to hide its canvas link handle**. This implementation preserves real links, does not strip scene data or patch renderer internals, and does not claim that pinned limitation is fixed. The native context block precedes the composition/settings scroll area and remains above typing. It displays source-verified original pixels and, for a selected region, actual cropped pixels resolved through the same scoped source read/FIFO pixel path used by the model tool. Object/thread changes clear prior pixels immediately; authority/membership loss and superseded asynchronous results cannot publish replacement pixels. The transcript background is locally dark without changing the global theme.

Automated journeys use actual production exports, SDK and native broker with local controlled storage/provider fixtures; they are not installed-device acceptance. Offline iOS/Android exports are build checks only. Installed-device keyboard/safe-area/gesture/accessibility acceptance, live authorized R2 interoperability and paid/provider behavior remain outstanding. No live resources are needed for the functional suite (`pnpm test`, `pnpm --dir ui run test:chat`, `pnpm run test:discussion`). The discussion suite is an ordinary CI browser matrix member.
