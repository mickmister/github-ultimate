# Bounded direct-S3 issue mappings (foundation, not deployed UI)

`hosted/external-issue-mappings.ts` is browser-safe shared source. No Node server,
AgentDB, credentials in browser code, separate reverse object, or unconditional
write fallback. Integrate `MappingS3Adapter` with the existing privileged bridge's
request function and its **actual** operation-support discovery; do not supply an
optimistic support implementation in production. Test clients deliberately supply
a controlled broker's support set. Adapter discovery additionally requires the
broker's `s3ConditionalOutcomesV1`, `s3ConditionalUpload`, and `s3AllowMissing`.
Existing `hosted/client.ts` deserializes typed conditional errors.

## Contract

- Caller supplies **previously verified** issue `(provider, authority, stableID)`
  and workspace `(storage authority, repository, namespace)` identities, version 1.
  No URL/provider inference, branch identity, or local attachment-alias identity.
  Canonical namespaces such as `ws-demo` are valid; structured storage authority,
  repository and namespace—not a prefix heuristic—define identity. Strings are
  trimmed nonblank (rejected rather than silently rewritten), NFC,
  control/surrogate-free, <=512 characters. SHA-256 of tagged,
  versioned JSON arrays defines portable keys; every stored key is checked.
- Sole authority: `<selected prefix>/external-issue-mappings/v1/snapshot.json`.
  Strict schema: <=1 MiB UTF-8, 2,000 retained issue records, 64 active links per
  issue. Empty records remain after unlink. Duplicate records/links fail closed.
  **Existing broker buffers up to 8 MiB**; the adapter's 1 MiB dataset limit is
  applied after broker transport, not a narrower streaming limit.
- `observe()` is an online conditional-cache-revalidated read, never cache-only.
  Only actual whole-object absence returns `absent`; corrupt/auth/network/size/
  missing or non-strong ETag errors throw. No separate HEAD establishes the CAS.
- `forward` and `reverse` use the same immutable validated observation. Selectors
  are 1..50 and <=64 KiB raw JSON **before dedupe**. Reverse any/all results sort
  by issue hash; page size 1..200 (default 50). Cursors bind instance, observation,
  normalized selector set, mode and page size. Handles are weakly held; no global
  cache or retained pagination result arrays. Detached/cloned handles are rejected.
  Detached returned values are deeply frozen. Queries use bounded local scans,
  not a separate authoritative reverse index.
- `prepare(observation, action, issue, workspace)` returns a deeply immutable
  intent with exact bytes, digest, UUID operation/nonce, absent/ETag precondition;
  or `null` for **observed no-op**, not applied/fresh state. Retain that intent
  **before** calling `execute`. Retrying the same handle never rebases or changes
  bytes/nonces. Fresh explicit observation/intent is required to repair a conflict.
  No durable pending queue or cross-process intent restoration is implemented;
  serializable intent fields support caller inspection/persistence, but reconstructed
  handles are intentionally not accepted by this instance.
- Actual changes always get a new nonce. No routine deletion, tombstone eviction,
  or nonce reuse. Global CAS means disjoint edits contend; conflicts are surfaced.
  Successful receipt means applied at that instant, not eternally current.
- `reconcile` only reads. It proves `latest-matching` only if latest operation,
  nonce and SHA-256 of the **actual received UTF-8 bytes** match the prepared
  payload digest. Schema-normalized JSON is never reserialized for that proof;
  whitespace, property-order or state changes with reused operation/nonce are unknown. Superseded/absent is `unknown`,
  never historical exactly-once proof. Reconciliation errors throw, not false empty.
  Invalid receipts, generic errors and denial are conservatively `uncertain`
  (including pre-send denial; the library deliberately does not overclaim certainty).
- `close()` permanently invalidates handles/new operations; in-flight writes cannot
  be undone and report uncertain on completion after closure. Revocation/config
  changes are enforced by the broker on transport. Already-read offline queries
  are historical data, not fresh authority; owners should close instances
  on local store/config changes. Outstanding reads check closure before publishing.

Every cold read transfers the **whole snapshot**, even for forward50; every change
writes the whole snapshot. Both indexes derive from the same validated bytes;
reverse posting unions/intersections consider at most 2,000 candidate records. This
is a bounded foundation with global conflict contention, not arbitrary-scale storage
or a performance SLO. No UI/tracker/extension deployment is included.

## Reproduction and compact findings

Use this worktree's pinned dependencies (`pnpm install --frozen-lockfile`).

```sh
pnpm exec vitest run tests/external-issue-mappings.test.ts tests/external-issue-mappings-corrections.test.ts tests/s3-connections.test.ts tests/storage-outcome-transport.test.ts
MAPPING_QUALIFICATION_RESULTS=/absolute/private/results node scripts/qualify-mapping-browser.mjs
pnpm exec esbuild tests/qualify-external-issue-mappings.ts --bundle --platform=node --format=esm --banner:js='import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' --outfile=/tmp/qualify-direct-s3-mappings.mjs
# Trusted Varlock-provided AWS/S3 environment only; never print secrets.
MAPPING_QUALIFICATION_RESULTS=/absolute/private/results node /tmp/qualify-direct-s3-mappings.mjs
```

Chromium executes the actual browser bundle and nine assertions against a
**controlled fixture**, not provider/deployed acceptance. Broker-backed tests use
actual signing, conditional headers and typed error serialization, including CAS,
repair, ABA, dropped *application acknowledgment* (not a real network fault),
malformed data, queries, cursor isolation and lifecycle failures.

Correction qualification diagnosed the original rejection: `application/json`
GET had gzip encoding and a weak quoted ETag (length 36), whereas PUT had a
strong quoted ETag (length 34). Uploading the same JSON bytes as
`application/octet-stream` produced unencoded GET bodies and strong quoted ETags.
Only the mapping adapter's media type changed; no broad broker change, forbidden
Accept-Encoding request header, validator normalization, or HEAD substitution.
Existing JSON objects with weak GET validators still fail closed; no automatic
migration or write fallback is offered.

Selected R2 qualification then passed through the production adapter and signer:
separate-process absent and same-ETag barriers, one-winner create and replacement,
explicit repair, unlink/relink ABA, stale retry conflict, superseded unknown, and
fresh third-process coherent forward50/reverse. Every acknowledged write was
read back as the latest exact matching payload before proceeding. The final dataset
had **four stored mappings**, not 50: cold forward50 plus reverse cost one GET,
1,627 response-body bytes, zero request-body bytes, about 698 ms on that run
(no SLO). Entire final qualification: 30 requests including marker/cleanup,
10,635 request-body bytes, 17,887 response-body bytes, about 8.4 seconds.
Body counts are application/decompressed bytes, not TLS/header/compressed-wire cost.

The harness bounds at most three workers x24 requests plus eight parent requests
(80 total), 8 MiB aggregate request/response body budgets, 120 seconds of writer
lifetime plus bounded cleanup. All attempts used fresh UUID prefixes with
conditional ownership markers. Writers stopped before deleting only the exact two
owned keys; HEAD confirmed both absent. Reports retain sanitized response shapes,
execution outcomes/readbacks, actual counters, exact keys and cleanup status.
Original failed evidence is preserved; corrected attempts use separate directories.
This is bounded provider qualification, not deployed browser acceptance, arbitrary
scale, real network-fault injection or historical exactly-once proof.

Root extension build passed. Root TypeScript check is blocked by pre-existing UI
TSX-without-JSX and missing mdast dependencies. Hosted build completed its Vite
stages but failed at Pi Web's `next: not found`; no frontend source was changed.
