# Discussion foundation (non-rendering)

This document records the original non-rendering storage foundation. The controlled source now includes portable full-scene restoration and native drawer/contextual transcript presentation; see [portable discussion boards](portable-discussion-boards.md) for current status and acceptance limits and [image discussions](image-discussions.md) for media policy. This does not imply deployed, installed-device or live-provider acceptance. The foundation alone added session-keyed controller actions, plain unsent composite drafts, and conditional board reference storage. Pi remains the transcript owner. The historical foundation limits below describe that original module, not the current entire app.

## Authority and profile requirements

Use an explicitly selected, authorized existing R2/S3 connection. `BoardStore` takes the device-local connection ID/revision and granted prefix; board documents contain neither credentials nor device-local profile IDs. Its namespace is `<granted-prefix>/discussion-boards/v1/<board UUID>/`, distinct from Pi checkpoints.

Creating immutable revisions and an absent head requires upload permission. Replacing a head requires **overwrite permission**, enforced even though the write is conditional. Use a separate appropriately scoped read/upload/overwrite-enabled board profile if necessary. Pi checkpoints still require their existing read/upload/create-only profile. This code provisions no profiles and migrates no conversations.

`If-None-Match: *` creates an absent object; `If-Match` uses the exact quoted opaque ETag returned by HEAD/PUT. ETags are not assumed to be MD5 or content hashes. No GET/check/PUT substitute, unconditional fallback, or automatic retry is permitted. R2 object versions remain unsupported: revisions use unique immutable keys, not version IDs. Provider support for portable S3 conditionals must be qualified separately; the capability advertises broker protocol support, not a provider probe.

## Save/read contract

The initial board payload deliberately contains only ordered object/image/region and logical storage/session/checkpoint references. Strict versioned schemas exclude transcript and credential fields. It does not yet serialize a full canvas scene or composite draft. Regions use source-local coordinates, but image bounds, rendering and crop geometry await the media slice. Exact missing source identities stay unavailable (`require_board_source`); this store never resolves to latest pixels or retains a second discussion copy.

A caller passes an explicit base revision + ETag, or `null` for an absent board. Save writes a unique create-only revision, verifies its exact readback and validator, and publishes a conditional head. Stale heads produce `BoardConflict`; callers retain their local payload. Saves require `s3Head`, `s3ConditionalUpload` and `s3ConditionalOutcomesV1` capability support before any PUT. Extension failures and native Pi commit failures carry only a strict version-1 storage outcome (`conflict`, `denied`, or `uncertain`), reconstructed as a typed client error. Old hosts without outcome support cannot save; missing, malformed or unknown error metadata never asserts definite rejection and remains uncertain after a write attempt. Human-readable messages do not determine certainty. The adapter does not mutate local state. Orphan revisions after failed/conflicting saves are left untouched; garbage collection is not implemented.

The broker distinguishes missing HEAD, denied authority, conflict, and uncertain delivery. Invalid/missing strong validators fail closed. Unexpected receipts and network loss are uncertain. `BoardWriteUncertain.attempt` can be passed to `reconcile`, which performs only HEAD/GET and reports whether that exact revision is current. A superseded attempt cannot prove whether it was historically published. Neither result authorizes automatic replay. Revocation after a request can prevent readback; local work must still be retained.

## Browser boundary and feature budget

Shared browser consumers use dependency-light outcome contracts and canonical error classes, not the storage broker or workflow runtime. The real four-entry browser compilation test rejects broker/workflow/devframe inputs and Node/external runtime imports; no polyfills or externalization substitute for that boundary.

The legacy hosted payload budget in `tests/pages.test.ts` explicitly increases from 66 KiB (67,584 bytes) to 67 KiB (68,608 bytes), a one-KiB feature allowance for strict conditional-storage error handling. This is a documented feature-budget change, not a claim of optimization: the reviewed first-stage browser assets increased from 57,554 to 58,110 bytes (+556), and the full legacy payload measured 68,049 bytes (465 above the former limit). Strict metadata validation, operation eligibility, canonical error identity and uncertainty semantics are retained. Isolation, aggregate preview, inference, checkpoint, object and all other limits remain unchanged.

## Foreground ownership

Construct a store per authorized scope with a `current` predicate. Forward the optional bridge `AbortSignal` into the trusted broker's `current` callback (native) or the existing transport cancellation/lifecycle fencing. `BoardPoller` polls only HEAD, never overlaps polls, and suppresses cancelled results. Stop it on foreground suspend/disposal/scope change and dispose the old store; restart explicitly on resume. An already transmitted request may finish, but cancelled results are not published. No background scheduler is added.

Polling emits `dirty-conflict` instead of changing dirty local state; even clean changes are notifications, not automatic replacement. The caller owns deliberate reload/recovery. Capability discovery rejects old hosts explicitly. Actual Expo lifecycle integration and rendering are dependent slices, not supplied by this module.

## Controller and drafts

Use `setSessionDraft`, `sendSession`, `continueSession`, `stopSession`, `restoreSession`, and `retrySessionSave` with the admitted controller entry identity. `createSession()` returns identity without selecting it; old `create()` retains selection behavior. Existing selected-session methods delegate to the same path. Never switch `selected` to target a context or call runtime handles directly. Keep the controller scope with persisted destination identities and discard/re-admit references after scope changes.

Composite drafts are DOM/native independent values with text, ordered context references, revision, and an explicit new/existing destination. Source image identity/revision participates in context identity. Editing or selecting an object has no sending side effect. A later composer integration must capture draft revision across asynchronous destination creation, admit contexts to the destination and explicitly send; these primitives do not claim pixels can be sent.
