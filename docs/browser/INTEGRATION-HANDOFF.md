# Lane C: capture and finalization handoff

## Provenance

Assigned HEAD exactly `d0a368332617282a8668e0b09ebc0374cd6c9b27`. Fetched and
inspected full exact **unaccepted** `7b67a98acf23e6656ddde1d1e6c24a2958f6a4dd`
diff (parent fe02e64). Selectively reused isolated builder, scoped Nix pin,
reporter/capture/witness/upload conventions and scoped test hunks. No reset,
historical workflow replay, or historical acceptance claim. Root manifests,
production client/hosted/src, Devframe/Runs/native/signed-fetch source unchanged.

## Lane A: precise compatibility change and incomplete gate

Preserved 7b67a98 had `run.json`, context `identity.json`, reporter
`results/identities/<sha256(test-id:retry)>.json` and recursive upload receipts,
**not** a bounded manifest. These identity files/receipt fields remain. Additive
`repeatEachIndex` distinguishes repetitions; attachment paths now relative to
results instead of absolute. Every command gets a new UUID, failed retries retain
paths. No remembered/model-supplied invocation is authoritative.

New additive root contract:

```
manifest.json = {
  schemaVersion: 1,
  source: "40 lowercase hex HEAD observation",
  run: "local-<uuid>",
  attempt: "numeric CI attempt or 1",
  files: [{path: "results/.../context-0/page-0.webm", sha256: "64 lowercase hex", size: 123}]
}
```

Paths POSIX relative, unique, no empty/dot/dotdot components, backslashes,
controls/colons. Limits: 256 files, 64 MiB/file, 256 MiB total, 256 KiB manifest,
16 levels, 1024 visited entries. Ancestor/leaf symlinks rejected. Root
`manifest.json` and `publication.json` excluded from collection, other identity
and nested results manifests inventoried. Recheck actual bytes at trust boundary.
Context and reporter identity files describe project/test/retry/repeat; identity
is itself hashed inventory content, not inferred from a filename. Reporter writes
`results/manifest.json` for direct Playwright invocation; wrapper root inventory
covers the whole command. Local source is HEAD plus observed uncommitted source,
not an exact frozen-candidate attestation.

`publication.json` stays `{status, receipts}`. Verified receipts contain
`source, run, attempt, file, key, sha256, size, versionId, verified: true`.
Context JSON no longer merges over receipt identity: untrusted metadata cannot
override invocation identity. Test metadata remains in hashed identity files.
Keys: `<configured-prefix>/<run>/<sha256>`, conditional create plus full bounded
GET hash/size readback, accepting existing bytes only if matching. Receipts do not
approve test/source delivery.

Trusted host must collect on nonzero command finalization, validate bounds,
paths/content and inject/bind actual command/session/cycle/provider and candidate
identity from its own records. `PI_BROWSER_*`, JSON and model assertions are not
host authority. Keep credentials out of workers/pages. Host repeated-command
idempotency/authorization belongs to lane A. C cannot edit the sibling
`gh-agentic-workflows/source.ts` credential stripping or install that trusted
bridge. **Actual agent-upload and backend live-service combined qualification is
incomplete**, independent of browser/CI fixture success. No live authorization
was available here; immutable remote receipts have not been verified.

## Lane B: stable fixture API and blocker

Import `test, expect` from `tests/browser-support/capture.ts`; ordinary page and
`browser.newContext()` are automatically captured. Persistent contexts use
`captureContext(await chromium.launchPersistentContext(...))` and
`recordVideo: videoOptions(info)`, closed before profile removal.
`PI_WEB_BUILD_DIR` selects static output. No overlapping production patch.

Packaged-extension production test fails: **New conversation remains disabled**
at existing 5s assertion. Reproduced with original HEAD test/config against current
production build and with candidate capture fixtures. Candidate run
`local-d34d0db5-589f-420f-b7a4-46caaeb1cb5e` retained 3 playable videos/1 trace;
all local inventory hashes/sizes verified. Baseline trace is private HOME
`baseline-extension-results`; candidate trace is in private results. No provider
success fabricated, assertion weakened or timeout increased. Lane B owns causal
production investigation. This observation alone does not establish root cause.

## Actual evidence, not independent approval

- Parent check, client typecheck/lint, production pi-web build, isolated loop build
  and extension build passed. 59 related Pi/native/S3/Runs/telemetry unit tests
  passed, plus 22 dedicated diagnostic tests.
- Diagnostic coverage: healthy conditional PUT and existing-object 412/readback
  receipts; missing auth/no fetch; PUT failure; mismatched/oversized readback;
  changed file; mismatched identity; traversal/duplicate/count/size/total/manifest/
  symlink bounds; nonzero child exit; deadline; cancellation; upload-failure health;
  repeated invocation uniqueness. Upload tests use deterministic adapters, not S3.
- Original HEAD chat/config against current production build: Chromium restored
  polling and two-tab refresh, 2 repetitions each, **4 passed**, with per-step trace.
  Candidate loop same focus/repetition: **4 passed**. Existing polling/suspend/
  offline/reload/no-inference/no-replay assertions unchanged. No demonstrated
  causal synchronization repair, so none made.
- Candidate WebKit same focus/2 repeats attempted native and scoped Nix: blocked
  at launch by missing native libraries. Downloaded MiniBrowser overwrites Nix
  LD_LIBRARY_PATH. No validation bypass/binary patch used. Known intermittent
  restored-workflow timeout is **not reproduced or resolved**; need valid WebKit
  environment and controlled baseline/candidate repetition.
- Witness `local-141258de-1306-4cb4-a139-58e543ac95a1`: 3 intentional attempt-zero
  failures, all retries passed, packaged extension serviceworker loaded. Retained
  7 finalized playable VP9 videos (1.00–1.40s), 5 valid trace ZIP/JSON files;
  maintained checker verified **every** manifest hash/size. Separate actual
  extension-failure media verified as above.
- Headed loop under Xvfb passed `new is only a draft`, run
  `local-8ff72216-e64c-4ca2-91bf-c8ff8b66f197` (not human desktop/device acceptance).
- Static dev server reached its isolated port and finalized at a bounded 3s
  deadline, exit 124 as designed.
- All local publications `missing-grant`. Host finalization/live service upload,
  real immutable remote receipts, exact frozen/merged SHA, fresh reviewers/tester
  and non-force delivery remain parent gates. No commit/delivery/other-role
  approval claimed.

Latest post-repair recheck: witness
`local-f9d63d53-ea0d-458d-accc-dbd28f3e7cf6` again passed retries and validated
7 videos/5 traces plus all manifest hashes/sizes. Candidate Chromium focused
2x polling/2x two-tab run `local-c5f3601d-7e00-4cfb-8ae6-8c15f7a13302` passed.
These are local ignored results, not published receipts or frozen-SHA verdicts.
