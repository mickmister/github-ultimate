# Experimental static source search — semantic-v2

Owner: task-3vt.52.4. Not a production deployment or Pi tool activation.

## Trust and validation

`index.py` reads committed blobs, excludes vendor/experiments/lockfiles,
nonregular, non-UTF8/NUL and >1,000,000-byte files under the fixed extension
policy. Before emitting a manifest or local `authority.json`, it reopens the
final DB, regenerates the corpus from Git, compares exact rows/schema/coverage/
exclusions and compares every FTS vocabulary posting to fresh trusted-tokenizer
output. `--validate-only` validates an existing snapshot (including its hashes).
Missing source rows or postings are publication errors, not something runtime
can promise to discover for unvisited candidates.

Format `static-source-sqlite-v2` and private `semantic-v2` immutable keys separate
this policy from historical products. There is no self-attested validated flag.

`openSearch` requires host-selected expected repository/full commit/database/
size/manifest digest and the matching raw manifest bytes. Select this authority
from your own validated build or an independently authorized descriptor, never
from an arbitrary downloaded manifest. Explicit `untrustedFixture: true` is only
for fault injection. CLI and browser/Node workers do not silently enable it.
CLI usage: `node cli.mjs TRUSTED_LOCAL_AUTHORITY_JSON MANIFEST_URL QUERY`.
The browser host supplies `expected` and `manifestBytes` in its open message.
This is an experimental host contract, not a production authorization adapter.

Opening checks small schema metadata and retains the 4MiB regression guard.
The fixed a2829c177b4bc883ecce9d5ebbaefda5ddc52b73 corpus has 948 files,
4,611,379 source bytes; opening reads 32KiB in one request. Coverage is labeled
published-authorized, not independently recounted. Every fetched block is hashed;
consumed bodies are bounded before materialization and fatal-UTF8 decoded, then
checked for path/OID/type/size/NUL/nonascii invariants. Faults report incomplete.

## Reproduction and isolation

Use Node 22, Python SQLite with FTS5 trigram, and machine pnpm 12.18.0.
This standalone experiment uses only `pnpm-lock.yaml` (the obsolete npm lock is
removed); `packageManager` pins pnpm and its local workspace explicitly permits
only esbuild's install script. Do not change repository-level manager pins.
Exact commands from the repository root:

```sh
cd experiments/static-source-search
pnpm install --frozen-lockfile --store-dir /var/tmp/vibe-kanban/worktrees/.pnpm-store/v11
PLAYWRIGHT_BROWSERS_PATH=/home/vkuser/.cache/ms-playwright pnpm exec playwright install chromium webkit
pnpm run build
PLAYWRIGHT_BROWSERS_PATH=/home/vkuser/.cache/ms-playwright pnpm test
```

Matching Chromium/WebKit must be installed; tests do not skip missing browsers.
The packaging test builds CURRENT hashed worker/WASM and the preserved blob worker
in a newly owned temporary directory, collects copied-WASM licenses, creates its
own validated v2 Git fixture/authority, and tests both preview/instance subpaths.
It never consumes retained `output/packaging` or `dist` packaging assets. Missing
authority must reject before any WASM or database fetch; valid authority must open
and execute a matching query in Chromium and WebKit. Old packaging passes using
retained pre-amendment assets are superseded and are not current-source evidence.
Full-corpus Node/Chromium/WebKit checks compare Git grep and same-matcher scans.

`isolatedSearch` uses `env:{}` and empty `execArgv`; trusted transport stays in
the host. A 30s lifetime includes open/query/repeats and terminates worker and IO,
including synchronous matching. Up to ten warm repeats use the same reader;
qualification uses three. Threads are lifecycle isolation, not a security sandbox.

`qualify-s3.mjs` is run only under the approved Varlock host command with one
configured connection. It creates content-addressed products without overwrite,
reads back manifest/block/aggregate, then runs five fresh-worker cold trials per
case and warm repeats. `--coalesce-256` tests contiguous <=256KiB ranges;
default remains 32KiB. Every overfetched block is verified and charged. Aggregate
control downloads one same-provider SOURCE-ONLY JSON object and uses the same
matcher/results/order/limits; it is NOT the deployed GitHub path. Cold completion
is reported separately from the lifecycle including repeats. WASM asset bytes
are reported separately (locally loaded, not an S3/browser network measurement).
No persistent cache or prefetch was introduced.

The measured aggregate control was faster than both range policies. Coalescing
reduced latency but amplified selective-query transfer substantially, so is not
selected by default. Broad/short result-limit incompleteness remains visible.
Current Pi prepare uses four-way verified-blob preparation/cache, 32-file search
pages and 300-character clipping (`hosted/pi-workspace-context.ts`); no actual
GitHub/Pi credentialed comparison was performed. No deployed speedup is claimed.

`memory-smoke.mjs` reports capability, not a normal-workload failing 64MiB gate.
The published @journeyapps/wa-sqlite@2.0.11 binary is unchanged, ignores supplied
memory and permits a 2GiB maximum. Observed normal WASM was 17,432,576 bytes,
stable through repeats and close. Close does not release linear memory. Samples
at 10ms plus lifecycle boundaries are not true OS peaks, and synchronous CPU
can block interval samples. RSS is process-wide; worker termination is measured
separately. Mobile, integrated app payload/memory, production grant/identity
handoffs, CI publishing and production Pi adapters remain unqualified.

Detailed measurements and limitations are retained in the workspace task evidence,
not raw Documents/GitHub artifacts. Historical full-scan-opening and mandatory
64MiB policies are superseded, not provider/browser limitations.
