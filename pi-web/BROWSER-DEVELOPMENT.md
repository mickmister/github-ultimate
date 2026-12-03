# Local Pi Web and private browser diagnostics

Use Node 22 and the repository's `pnpm@12.18.0`; install with
`pnpm install --frozen-lockfile --ignore-scripts` and `pnpm run pi-web:install`.
The root and client locks remain authoritative. No Pages deploy is needed.

* `pnpm run pi-web:dev` bundles the maintained runtime and its real workers,
  then starts Next on a worktree-derived localhost port and prints its URL.
  Configure actual extension/native grants for authenticated use. No inference
  or storage credentials are injected into the page. Re-run after runtime edits;
  Next hot reloads client edits. A port collision fails instead of reusing a server.
* `pnpm run pi-web:local-build` invokes the existing production builder in a
  bounded private-HOME source snapshot, using webpack to support external locked
  dependency symlinks. It does not touch a running dev server's Next directories.
  Output remains worktree-local `hosted-dist/pi-web`.
* After that build, `pnpm run pi-web:fast --grep 'new is only a draft'` runs one
  Chromium chat scenario. `pnpm run pi-web:headed --grep 'new is only a draft'`
  runs it visibly (requires a display). Omit grep to run the maintained suite.
  Test servers bind port zero; results use unique run directories and extension
  profiles use unique temporary directories. Runs never share an existing server.

The maintained tests use real Pi/runtime/broker code with explicit deterministic
external inference/storage/native adapters in `tests/pi-web`. These are **not**
real authenticated-provider, installed-extension, physical-device, or mobile
acceptance evidence. A localhost preview without real grants reports unsupported
capabilities; it does not pretend to have authenticated them.

## Linux browser tools

`nix/browser/` is a scoped, pinned Linux browser-library/ffprobe shell, not a new
Node/package-manager environment. Before untracked files are frozen, copy **only**
its `flake.nix` and `flake.lock` into a private HOME directory, then enter
`nix develop path:$HOME/browser-shell --no-update-lock-file --command ...`.
After freezing, `path:./nix/browser` is a bounded source input. Never snapshot the
whole checkout. Install Playwright binaries using the locked package:
`pnpm exec playwright install chromium webkit`. Native Ubuntu CI continues to use
`playwright install --with-deps`. Nix store packages do not cache npm outputs.

## Capture and publication

`pnpm run browser:verify <executable> [args...]` runs its child exactly once,
waits for its exit, then attempts publication even on a nonzero exit. The child
exit code is preserved. Output is bounded to 2 MiB in a private command log,
not echoed into Actions logs. The wrapper removes private publication and AWS
environment variables before launching tests. Use a dedicated diagnostic grant,
never the application's connection configuration. Avoid placing grants in CLI
arguments or project files. This trusted-host helper is not a sandbox for hostile
source or same-user processes.

Host environment:
`PI_DIAGNOSTIC_S3_ENDPOINT` (HTTPS), `PI_DIAGNOSTIC_S3_BUCKET`,
`PI_DIAGNOSTIC_S3_PREFIX`, `PI_DIAGNOSTIC_S3_REGION`,
`PI_DIAGNOSTIC_S3_ACCESS_KEY_ID`, `PI_DIAGNOSTIC_S3_SECRET_ACCESS_KEY`, and optional
`PI_DIAGNOSTIC_S3_SESSION_TOKEN`. CI reads matching repository variables/secrets.
The existing bucket must already be private and allow conditional PUT and GET.
The helper does not provision storage, change policies, or configure retention.
Expiry is deferred to task-16a.12.7.9.1.1, with no placeholder configuration.

Each object uses a run-scoped SHA-256 key and conditional create. Full GET
readback must match hash and size before a verified receipt is returned. Receipts
are stored in local `publication.json`, never posted to Documents or Actions
artifacts. Test/context identity includes source SHA, run, attempt, project,
test and retry. A local source SHA identifies the base: uncommitted work is not
an exact committed-candidate attestation. Independent qualification must use the
host's frozen exact candidate. Identity manifests are themselves privately uploaded.
Missing credentials yield `missing-grant`; network/auth/readback errors yield
`upload-failed`. Neither changes the test verdict or repeats any tests/effects.
No configured credentials were available during implementation; no live upload
or readback is claimed.

Pi Web tests import `tests/browser-support/capture.ts`. It wraps ordinary and
explicit browser contexts and provides `captureContext` for persistent contexts.
Persistent launch must pass `recordVideo: videoOptions(testInfo)` and immediately
register the context. All pages are observed, including extra tabs. Capture starts
on attempt zero, stops traces before close, registers video saves before persistent
browser disconnection, then awaits closure and saves. Successful context captures
are removed; a passing retry does not remove an earlier failed attempt. Console
and page errors are limited to 100 messages of 2,000 characters each. Media and
trace contents can contain application secrets: keep all diagnostics private.
Other CI suites use the private command runner but have not been migrated to this
capture fixture; no expanded capture guarantee is made for those suites.

`pnpm run browser:witness` runs three tiny sequential forced-failure/recovery
cases (ordinary, explicit multi-tab, persistent). Each fails attempt zero and
passes retry one. Inspect retained videos with `ffprobe`/a player, and validate
trace ZIP integrity plus JSON trace records. This witness is harness evidence,
not authenticated app acceptance. The packaged-extension production test remains
separate and must not be weakened to make capture qualification pass.

## Implementation-cycle evidence (not independent acceptance)

Initial HEAD matched `fe02e64bc4bc8c6aa82ba254e70ca0814e7f5efc`; no drift.
Parent `pnpm run check`, client typecheck/lint, release `pi-web:build`, isolated
`pi-web:local-build`, extension build, and two private-upload unit tests passed.
The deterministic Chromium `new is only a draft` scenario passed both before
and after the isolated build. Dev server reached readiness on localhost:41090.

Witness run `local-b6f31e9e-bd11-4da0-a114-c68f393759ae` retained seven finalized
VP9 videos (1.00–1.52 seconds) and five valid ZIP/JSON traces across the three
first-attempt failures; all three retries passed. Follow-up witness
`local-f49487a1-3fb2-4e11-bbd5-506c0021c800` also returned zero. These are local
ignored results under `test-results/browser-private/`, not published evidence.

Packaged-extension run `local-219f1276-9ef1-4e1d-9e19-47bd121e5490` failed:
`New conversation` remained disabled at the existing 5-second assertion. No
production fix or timeout increase was made. This is consistent with the assigned
separate extension defect work, but baseline equivalence has not been independently
established on an unmodified checkout.

WebKit checks did **not** pass. Native host prerequisites were missing. The pinned
Nix shell realizes and ffprobe works, but Playwright's bundled WebKit launcher
still reports missing native dependencies (`libgles2`/GStreamer); a diagnostic
attempt with host validation disabled fails loading `libevent-2.1.so.7` despite
the Nix library path. Do not use validation bypass as a maintained verification
procedure. The shell is not claimed to solve this bundled-launcher incompatibility.
An initial unstable Nix input also exposed a glibc mismatch with native browser
binaries; the maintained pin uses the older compatible tooling snapshot instead.

No real S3 grant, headed-display check, real authenticated session, installed/mobile
verification, independent review, exact integrated-SHA qualification, or delivery
was performed by this implementer. Those are not implied by local harness checks.
