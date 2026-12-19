# Browser-compatible Artifacts Git pilot

Owner: `task-3vt.52.2`. Isolated transport proof for document loading and review
response submission. The v1 UI and production storage bindings are not changed.

The same `pilot.ts` uses isomorphic-git's fetch-based web transport in Node and
the browser. `browser.ts` uses LightningFS/IndexedDB, without a CORS proxy or native
Git. Tokens are passed as Bearer headers and kept out of URLs and IndexedDB.

The browser entry includes the Buffer shim required by isomorphic-git's current
StreamReader. Experiment dependencies are exact-pinned dev dependencies.

## Local qualification

```sh
ARTIFACTS_BROWSER_TESTS=1 pnpm exec vitest run tests/artifacts-pilot.test.ts
pnpm exec tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution Bundler --lib ES2022,DOM,DOM.Iterable --skipLibCheck experiments/artifacts/pilot.ts experiments/artifacts/browser.ts
```

The fixture runs native Git's actual HTTP receive/upload-pack services with
synthetic credentials. Tests cover create/update, stale concurrent push rejection,
old revision reads, lost successful push acknowledgement, idempotent same-operation
retry and changed-input rejection. Chromium and WebKit load the browser bundle,
write directly cross-origin, and independently read it back using a fresh database.
A negative CORS control must fail. This proves client behavior, not Cloudflare CORS.

Local qualification on 2026-12-12: all three tests passed, including direct
cross-origin pushes/readback in both Chromium and WebKit. The root `pnpm run check`
and explicit experiment/runner typechecks passed. No Artifacts credentials were
configured in the session, so live Node and live Cloudflare browser probes have
not run. There is no Cloudflare latency or hosted-origin acceptance result yet.

Without `ARTIFACTS_BROWSER_TESTS=1`, ordinary unit runs skip the browser gate;
that skip is not complete pilot qualification. Install Chromium and WebKit through
Playwright before running the explicit command above.

## Live Node experiment

Provision a **disposable** Artifacts repository in the requested
`workspace-storage` namespace, and bind these variables through the secret store:

- `ARTIFACTS_PILOT_REMOTE`: exact remote returned by Cloudflare.
- `ARTIFACTS_PILOT_TOKEN`: short-lived write token for that repository only.
- `ARTIFACTS_PILOT_DISPOSABLE=1`: explicit selection of a disposable repository.

```sh
node --experimental-strip-types experiments/artifacts/run.ts
```

This adds one unique synthetic document and independently verifies the exact
commit/blob/text with a fresh reader. Output contains request timing/byte counts,
not token or response bodies. It does not create namespaces/tokens, change Nugs
bindings or invoke agents. It leaves the disposable remote history available for
inspection, and removes local temporary checkouts. Node uses browser-shaped fetch
but does not enforce CORS. Actual Cloudflare browser acceptance remains required.

For direct Cloudflare writes in Chromium and WebKit with those same bindings:

```sh
node --experimental-strip-types experiments/artifacts/browser-live.ts
```

This serves the module on loopback, writes a unique synthetic document per browser
and verifies from a fresh IndexedDB client. A pass establishes Cloudflare CORS from
loopback, not yet the hosted app's exact origin. Browser tracing/captures are off.

## Boundaries

- Tiny repositories only: 8 MiB request/response bound, 256 KB document bound,
  20-second HTTP deadline and 16 operations per client session.
- Fresh clone on open for this proof; do not treat its times as an optimized
  production adapter. Measurements describe Git transport, not REST read latency,
  GitHub authorization, review validation or agent notification.
- Whole-document expected blob checks and non-force pushes. No automatic merges
  or rebase. Reopen a fresh client after conflict. Uncertain operations must retain
  the same exact input/identity. In-session intent identity is not a durable
  cross-reload admission protocol; browser filesystem objects alone do not restore it.
- `main` branch only for this proof. Custom Nugs ref compatibility is unqualified.
- Authentication uses a pre-authorized repo token. Production integration must
  retain authenticated GitHub reviewer/role checks and trusted review-only writes;
  a repo token grants wider authority and is not a reviewer identity.
- A live Node success cannot establish direct-browser feasibility. Verify real
  Cloudflare GET/POST preflight and response CORS headers from the hosted origin.
