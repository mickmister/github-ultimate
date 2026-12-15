# Static source-search qualification

Owner: `task-3vt.52.4`. Isolated prototype for browser Pi and local agents.
Search runs in a browser Web Worker or Node process. An HTTP host only serves
immutable bytes. Production Pi tools and S3 connections are not activated here.

## Reproduce

Use Node 22 and Python 3 with SQLite FTS5/trigram support:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

Playwright must have its matching Chromium and WebKit installed. The test does not
skip missing browsers. It builds an index of the repository's committed HEAD,
serves it through an ephemeral loopback HTTP range fixture, and searches the same
snapshot in Node and both browser workers. Assertions compare file/line/text
against independent `git grep`, including an absent identifier, escaped regex,
alternatives, case-insensitive matching, literal punctuation, blank lines, path
selection, context and result limits. Negative tests reject HTTP 200 in place of
206, corrupted blocks, and download-budget exhaustion, then prove recovery.

Build a persistent local index for another committed revision:

```sh
python3 index.py --repo ../.. --revision HEAD --output output/my-snapshot
```

The output directory must not already exist. Publish `source.sqlite` before
`manifest.json`, both under a commit-specific immutable prefix. The script reads
Git blobs, not uncommitted files. It reports excluded paths explicitly. Prototype
policy includes selected text extensions, excludes vendor/experiments/lockfiles,
and excludes non-UTF-8, nonregular and over-1MB blobs. `complete: true` means a
complete result within this published corpus, not every repository file.

A local agent can call the Node CLI against a range-capable HTTP host:

```sh
node cli.mjs https://INDEX-HOST/COMMIT/manifest.json 's3Read|s3Upload' --regex
```

The sample CLI uses ordinary fetch and does not implement S3 credential discovery.
Private access belongs in the injected transport, not in the agent's query input.
The library takes `openSearch(manifest, readRange, options)`, where `readRange`
receives an inclusive start, exclusive end and optional AbortSignal. Local agents
can inject a signed S3 reader or a filesystem reader. The browser must use the
trusted extension/mobile host's range operation. Credentials stay in that host.
`httpRangeTransport` validates 206, exact range and byte length and sets a finite
10-second request deadline. The manifest carries SHA-256 hashes for 32KiB blocks.
The VFS verifies every new block and bounds its memory cache. The trusted caller
must authorize and pin the manifest, connection revision and corpus identity.

## Reused engine and query behavior

`@journeyapps/wa-sqlite@2.0.11` supplies SQLite/Asyncify with working FTS5.
It is a published distribution, not a source-built runtime. The upstream npm
`wa-sqlite@1.0.0` build was checked and failed `CREATE VIRTUAL TABLE ... USING fts5`
with `no such module: fts5`. This is why this prototype uses the published
PowerSync-maintained distribution. Dependencies and integrity are in the lockfile.

FTS5 stores original and ASCII-folded trigrams without positions. Candidate
queries intersect grams and then verify the original source. We retain column
identity (`detail=column`) but avoid adjacency/position payloads. Original source
appears once, separately from the contentless trigram index. Case-insensitive
ASCII candidate selection also scans files containing non-ASCII characters, so
Unicode folding cannot silently omit a valid result. This conservative fallback
costs bandwidth and remains an optimization target.

RE2JS 2.10.0 matches the existing application's dependency. Literal regexes and
literal alternatives use the trigram path. Other regexes, non-ASCII
case-insensitive patterns, and literals shorter than three Unicode characters
use a bounded scan. No guessed mandatory-literal extraction is used. Regex syntax
is RE2JS, not PCRE. Searches are line-oriented and reject multiline query input.

`pathGlob` uses SQLite GLOB semantics (`*` includes `/`), not Git pathspec or
gitignore semantics. One include pattern is supported. Context is 0–10 lines.
Every result includes the source commit, Git blob identity, path and line number.
Source/context lines are clipped at 2,000 characters. Results include the query
plan, downloaded index bytes, request count, elapsed time, corpus exclusions and
an explicit `complete` status. Result/file/download limits never mean no matches.
Searches on one instance serialize because Asyncify connections are not reentrant.

## Evidence and integration boundary

The initial passing run indexed commit
`6a4ad152cec3db436acc01f1339b7caae3c5d5fe`: 948 files / 4,611,379 UTF-8 source
bytes, with 119 excluded paths. The position-free index was 10,121,216 bytes.
An earlier positional/duplicated-source layout was 30,494,720 bytes and exhausted
the 8MiB per-query budget on case-insensitive search. That failure drove the
layout change; increasing the budget was not the fix.

In the first passing local run, the rare exact string fetched 1,077,248 index
bytes in 33 requests, after opening. Its observed query times were 194ms in Node,
246ms in Chromium, and 252ms in WebKit. These are single-run loopback observations,
not a deployed R2 latency claim. Queries later in the sequence share a cache.
The final repeated rare query required zero additional network bytes. The test
reports startup index reads and WASM size separately from per-query index reads.
It does not measure real WAN latency, TLS overhead, extension message transport,
or persistent cross-session caching. No UI or visual acceptance is claimed.

The existing bridge in `src/s3-protocol.ts` exposes only whole-object `s3Read`.
`src/s3-connections.ts` signs requests with the saved connection credentials and
enforces prefix/origin/revision grants. Production integration needs a bounded
range-read operation there, shared by extension and mobile hosts, rather than
giving browser agent code raw credentials. Existing `hosted/source-search-worker.ts`
and source object integrity/cache rules are reuse points. Per-commit Actions
publication, deployed private R2 verification, Pi tool registration and native
mobile WebView acceptance remain follow-up work. Kody is deferred per user scope.

Next performance work: reduce cold-start round trips and candidate text reads,
measure actual R2 requests, and compare both against current fetch-before-search.
Do not claim this layout solves download latency solely because functional tests pass.
