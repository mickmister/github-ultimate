# Pi Web local loop and private failure diagnostics

Setup: Node 22.23.4, existing `pnpm@12.18.0` and root/client locks:

```
pnpm install --frozen-lockfile --ignore-scripts
pnpm run pi-web:install
pnpm exec playwright install chromium webkit
PI_BROWSER_SECONDS=600 node --experimental-strip-types cli/browser/loop.ts fast --grep 'new is only a draft'
```

No manifest changes/new dependencies. `fast` builds current production source in a
bounded private-HOME snapshot then runs Chromium. `headed` runs visibly (requires
a display); `build` only builds; `dev` builds and serves the static export for
bounded interactive inspection. Re-run after edits; this is not hot reload.
`PORT` overrides the worktree-derived dev port. Preview URL including branch base
path is in private `command.log`. The injected-PORT Storybook launcher is unchanged.

The snapshot invokes the **current** production builder, preserving portable
Devframe checks. Only Git-listed source under explicit prefixes is copied;
dependencies are symlinked from locked installs. Webpack is selected only in that
disposable snapshot to resolve external symlinks. Running Next sessions/configs
are untouched. Output: `hosted-dist/browser-loop/<worktree-path-hash>`; results
are unique per command; persistent profiles are temporary. Test servers bind port
zero, dev port collisions fail. Serialize builds in the same worktree.

Tests use maintained Pi/runtime/native/storage/GitHub brokers with explicit
external adapters in `tests/pi-web`. No production global network mock is added.
Interactive dev needs actual extension/native grants; unsupported stays unsupported.
Deterministic adapters are not live provider/storage/device acceptance.

## Scoped Linux environment

`nix/browser/` reuses the preserved candidate's exact nixpkgs pin
`50ab793786d9de88ee30ec4e4c24fb4236fc2674` for ffprobe, Xvfb, ripgrep and native
libraries. Native Node/pnpm and project locks remain authoritative. For untracked
setup, copy **only** `flake.nix`/`flake.lock` to `$HOME/browser-shell`, then:

```
nix develop path:$HOME/browser-shell --no-update-lock-file --command \
  node --experimental-strip-types cli/browser/run.ts pnpm exec playwright test --config playwright.capture.config.ts
```

After freezing, `path:./nix/browser` is also bounded. Never snapshot the checkout
into Nix. Enter explicitly for each command; a child shell does not alter parent
PATH. Browser/npm caches are not Nix derivations.

**WebKit remains blocked here:** validation lacks `libgles2`/`gstreamer1.0-libav`
even inside this shell. Downloaded `minibrowser-wpe/MiniBrowser` also overwrites
`LD_LIBRARY_PATH`. Do not bypass validation or patch installed binaries and claim
qualification. Ubuntu CI retains official HTTPS mirrors and existing
`playwright install --with-deps`. The shell realizes and supports Chromium,
ffprobe/Xvfb, but is not a proven WebKit environment.

## Stable fixture API (lane B)

Import `test, expect` from `tests/browser-support/capture.ts`. Ordinary `page` and
`browser.newContext()` are automatically registered, including extra tabs.
Persistent contexts must use:

```
const context = await captureContext(await chromium.launchPersistentContext(profile, {
  recordVideo: videoOptions(info), args: extensionArguments,
}));
try { /* actual assertions */ } finally { await context.close(); }
```

Register immediately; close before deleting profiles. Do not combine built-in
Playwright tracing with this fixture. Capture starts on attempt zero, saves
screenshots/trace, registers video saves **before** persistent disconnection,
awaits close and finalized saves. Failed retries retain their own directories.
Console/page errors: 100 records of 2,000 characters; error stacks separately
bounded. Use `context.close()`, not external `browser.close()`, for final capture.
SIGKILL cannot finalize media. Other CI suites use finalization but have not all
migrated to this fixture: no broader video guarantee.

Both configs create unique results/identity for direct invocation. Reporter emits
no Actions error annotations. `PI_WEB_BUILD_DIR` selects built assets in tests.

## Command finalization and optional publication

```
PI_BROWSER_SECONDS=600 node --experimental-strip-types cli/browser/run.ts \
  pnpm exec playwright test --config playwright.pi-web.config.ts --project=chromium
```

Child runs once. Private output capped at 2 MiB. Nonzero exit still collects and
publishes. SIGINT/SIGTERM/deadline stop the process group (10s kill fallback), then
finalize. Default 600s, maximum 3600s, positive finite only. Child verdict preserved;
deadline=124, cancellation=130/143. Upload health never becomes test approval.
Host SIGKILL/runner termination cannot guarantee collection.

Dedicated host-only grant: `PI_DIAGNOSTIC_S3_ENDPOINT` (HTTPS), `BUCKET`, `PREFIX`,
`REGION`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`, optional `SESSION_TOKEN` (all with
`PI_DIAGNOSTIC_S3_` prefix). All `PI_DIAGNOSTIC_*` and `AWS_*` are stripped from
workers/page descendants. This is not a same-user adversarial sandbox. Never put
grants in project files/CLI/page. Existing bucket must be private and support
conditional create. The helper shares production's `aws4fetch` signer conventions,
signs all headers, conditionally PUTs content-addressed keys and GET-verifies hash
and size. Application `S3Connections` is a grant/protocol/JSON broker, not a host
file uploader; it remains unchanged. Requests/readback/total publication are bounded.
No bucket provisioning or policy changes. **Expiry fully deferred to
 task-16a.12.7.9.1.1, with no options/defaults.**

Missing authorization=`missing-grant`; rejected manifest/network/readback=
`upload-failed`. Receipts stay in local `publication.json`. Only test exit, upload
health and local result path go to stdout. Raw media/native/OTel stay private, not
Documents or Actions artifacts. Browser diagnostic artifact upload was removed;
existing release asset/Pages artifacts are unrelated and unchanged.

Local source/run/test values are observations, not frozen-candidate or trusted
command/session/cycle/provider authority. Lane A must bind actual host identity.
See `docs/browser/INTEGRATION-HANDOFF.md` for exact compatibility and remaining gates.

## Harness checks

```
pnpm run build
node --experimental-strip-types cli/browser/run.ts pnpm exec playwright test --config playwright.capture.config.ts
nix develop path:$HOME/browser-shell --no-update-lock-file --command \
  node --experimental-strip-types cli/browser/check-media.ts test-results/browser-private/<run>
pnpm exec vitest run tests/browser-private-upload.test.ts tests/browser-manifest.test.ts tests/browser-command.test.ts
```

Witness forces initial failures, passing retry one: ordinary, explicit multi-tab,
and persistent packaged-extension serviceworker contexts. Media checker verifies
all inventory hashes/sizes, playable VP9 via ffprobe and trace ZIP/JSON records.
Local media checks are separate from remote receipt health. Upload unit adapters
are not real S3 authorization. Actual automatic agent upload requires lane A's
trusted bridge and authorized immutable receipts, not fixture success alone.
