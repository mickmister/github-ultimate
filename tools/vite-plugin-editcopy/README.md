# Local EditCopy (Vite, optional Chrome helper, native review preview)

Native browser DOM only; no React, runtime dependencies, telemetry, remote code,
source writes, or canvas/privileged-extension integration. Adapted from
[coreyrab/editcopy](https://github.com/coreyrab/editcopy) at the pinned revision in
`THIRD_PARTY_NOTICES.md`; upstream README says MIT (no separate LICENSE supplied).

## Zero target source/config edits

From this directory, pack using the machine pnpm:

```sh
pnpm pack --out /absolute/path/vite-plugin-editcopy-0.1.0.tgz
```

Extract the tarball to a local tools directory, then invoke the included wrapper:

```sh
mkdir -p /tmp/local-editcopy
 tar -xzf /absolute/path/vite-plugin-editcopy-0.1.0.tgz -C /tmp/local-editcopy
node /tmp/local-editcopy/package/bin/editcopy-vite.mjs /absolute/path/to/project --host 127.0.0.1 --port 5173
# Optional: --config relative/to/project/vite.config.ts --strictPort
```

The target must already have Vite installed (tested Vite 7.3.7 / Node 22).
The wrapper resolves **that project's** Vite and normal Vite config; it adds a
dev-only plugin without editing files. Run from the target directory if its
existing config depends on `process.cwd()`. Only the documented dev options are
accepted; this is not a replacement for every Vite CLI flag. Normal production
commands remain unchanged. An explicit config integration, if desired, is
`import editcopy from 'vite-plugin-editcopy'; plugins: [editcopy()]` — not required.

Open the dev URL in an existing canvas card. Click **EditCopy in that frame** to
activate. Click text, edit or record a prompt, then Save Change. Open the pencil
panel and Copy: selectable Markdown is always shown, even when an iframe denies
clipboard access. Nothing is sent to an agent automatically. Treat exported page
text as untrusted data, not instructions. Reset/Stop/Escape restore original text;
reload clears everything. Browser-only previews may be overwritten by app renders.

## No Vite: ordinary HTTP(S) pages, selected frame only

Extract the package and load `package/extension` via Chrome's **Load unpacked**
(`chrome://extensions`, Developer mode). Chrome 106+ required. No install-time
site grants; no content scripts or automatic injection.

1. Right-click **inside the intended preview frame**, choose **EditCopy: edit this frame…**.
2. The helper opens its own local permission page showing site/frame. Click
   **Allow site & activate selected frame** and approve Chrome's optional permission.
3. Return to the card and edit. Repeat the context-menu action to toggle off,
   or use Escape/Stop. The permission page can revoke site access. Reload also
   clears an active editor; revoking alone does not undo an existing DOM edit.

Chrome grants host access to a whole hostname (all ports/paths), not one frame;
the helper nevertheless injects only the selected, URL-checked document. It never
injects into parent/siblings. HTTP(S) wildcards are **optional capabilities**, not
broad install grants. No tabs permission, activeTab fallback, webNavigation,
storage, remote fetch/proxy, parent messaging, or privileged bridge. Context-menu
selection comes from Chrome, not page messages. Cross-origin boundaries and the
canvas sandbox are unchanged. This does not bypass framing restrictions.

## Alohak v3 native review preview (no extension or target changes)

An ordinary cross-origin iframe cannot be edited by its parent without the
page's cooperation: browser same-origin and sandbox rules still apply. The
optional desktop helper supplies explicit selected-document authority. On mobile,
Alohak v3 instead opens a **separate top-level native WebView**; it does not reach
into the board iframe and does not reuse its login, scroll position or live state.

1. Open an exact review in the v3 app, open a preview card, and tap
   **Open dedicated preview editor…**.
2. Inspect the full URL/site and read the separate-load/local-edit notice. Tap
   **I consent — load this exact preview**. No site is loaded before that consent.
3. After the exact document is ready, tap **Activate local text editor**. Tap
   ordinary DOM text, Save Change, then the pencil panel for Copy/selectable
   Markdown. Clipboard denial still leaves Markdown available in the page.
4. Copy what you need before **Back to board / revoke**. Stop/Escape restores
   text. Back, backgrounding, redirects, unexpected navigation and view teardown
   revoke/discard this temporary preview; reopening requires consent again.

The board stays mounted, retaining its layout/readers/form drafts. Preview text,
changes and Markdown never cross the native bridge or enter a saved Git review.
Nothing is sent to a model. Native recomputes discovery from the pinned review
content and currently approved workspace/build preview origins; a DOM callback
supplies only an ID. Unknown IDs, unapproved origins, the deployment/app origin,
credentials in URLs, common secret query parameters and non-HTTP(S) schemes are
rejected. Use a dedicated preview origin, **not a path on the app's origin**.
Do not put secrets in preview URLs. Navigations/popups are blocked, not opened by
Linking or sent to app routes. Redirects require returning and choosing an already
approved exact destination; they do not transfer activation authority.

The editor is the same local `extension/editor.js`, automatically embedded as a
string by the existing Metro asset-preparation hook. No remote script download,
React in the preview, target plugin, target build, or user-run preparation script.
The native WebView uses incognito storage, no shared cookies, no custom request
headers, no app/Expo action bridge, no file access, and no additional permissions.
Its tiny inbound message accepts only a bounded document-identity handshake,
never page text or commands. Session + exact URL + per-Document identity prevent
retained activation scripts from affecting replacement or redirected documents.
If document-start injection is unavailable, activation fails closed.

Expo SDK 56's built-in `@expo/dom-webview` was inspected first: it lacks
`onShouldStartLoadWithRequest` and implicitly permits file access for DOM assets.
The native-only component therefore uses SDK-pinned `react-native-webview@13.16.1`.
It is autolinked native code: existing v3 binaries without RNCWebView need a new
compatible development/production binary. **An OTA update alone is insufficient.**
Fingerprint runtime policy remains unchanged; no EAS commands/publication needed
for local verification. The repository root must be included in native build
archives: Metro's existing `watchFolders` includes the root, and the checked-in
shared editor under `tools/` is read during automatic asset preparation. Do not
archive only `ui/`; that already excludes other shared source required by this app.

Limits: no device was available. Native OS permission dialogs, RNC document-start
injection reliability, Android Back/modal behavior, touch/keyboard/clipboard,
redirect callback ordering, and actual installed binary availability still need
Android/iOS device checks. HTTP preview URLs may be blocked by release ATS/cleartext
policy; this change does not relax it. Prefer HTTPS. No login/session sharing is
provided. Preview scripts can perform their own ordinary network requests and
observe edits in their DOM; “local” means **the editor/app do not upload edits**, not
a hostile-page isolation guarantee. Existing app OS permissions are not expanded;
RNC's platform media/file-picker behavior remains subject to OS policy. This is
for approved review sites, not arbitrary untrusted browsing or privileged app URLs.

### Offline verification commands

From repository root, using this worktree's frozen dependencies and machine pnpm:

```sh
pnpm --dir ui install --frozen-lockfile --ignore-scripts
pnpm --dir ui exec tsc --noEmit
(cd ui && node --experimental-strip-types --test tests/mobile-preview.test.mts)
(cd ui && EDITCOPY_EVIDENCE=/absolute/evidence/payload node --experimental-strip-types scripts/mobile-preview-smoke.mts)
(cd ui && EDITCOPY_EVIDENCE=/absolute/evidence/lifecycle node scripts/mobile-preview-lifecycle.mjs)
pnpm run lint:unstaged
(cd ui && EXPO_NO_BUNDLE_SPLITTING=1 pnpm exec expo export --platform ios --platform android --max-workers 2 --output-dir /absolute/evidence/native)
EXPO_BASE_URL=/ui pnpm --dir ui run export:web
```

Browser commands use `PLAYWRIGHT_BROWSERS_PATH=/existing/cache`. Payload captures
are real Chromium/plain HTML at 390×844. Lifecycle captures render the actual native
component against controlled React Native/WebView mocks in Chromium: **not device
screenshots**. Native export proves packaging, not a compiled/installed binary.

## Tests and limitations

From repository root with existing dev tools (no install/lockfile change):

```sh
pnpm --dir tools/vite-plugin-editcopy test
EDITCOPY_EVIDENCE=/absolute/evidence PLAYWRIGHT_BROWSERS_PATH=/existing/cache node tools/vite-plugin-editcopy/test/browser.mjs
EXTENSION_CHROME=/existing/chromium EDITCOPY_EVIDENCE=/absolute/evidence PLAYWRIGHT_BROWSERS_PATH=/existing/cache node tools/vite-plugin-editcopy/test/chrome-helper.mjs
pnpm run lint:unstaged
```

Controlled real Chrome tests cover no-React static HTML, dynamic text before/after
activation, edit/prompt, mixed child preservation, markup-as-text safety, denied
clipboard fallback, cross-origin iframe with canvas sandbox
`allow-scripts allow-forms allow-same-origin allow-popups`, parent/sibling isolation,
restoration/disposal (including paused editor responses, forced stale execution,
and rapid dispose/recreate), wrapper/local config, and identical production HTML/assets.
MV3 actual isolated-world DOM editing/restoration/revoke was tested with a
**test-only local permission fixture** in a fresh profile. Headless Chrome did not
resolve its native optional permission prompt: native permission approval and
physical context-menu selection remain manual verification gaps. Unit tests cover
selection, denial, exact-document targeting, and navigation rejection. The helper
test's `TEST_ONLY_PREGRANT=1` is only for that disposable fixture, never installation.

Not universal: HTTP(S) ordinary DOM text only; no PDF/browser pages, canvas-drawn
text, closed shadow DOM, form values, or cross-frame traversal. Strict CSP/Trusted
Types can block the Vite launcher or upstream's fixed UI templates. Frameworks
may rerender edited nodes; restoration is best-effort if the app replaced them.
Mixed text edits consolidate direct text nodes while active, preserving child
elements; Stop restores original direct-node spacing. Edits/prompts are in memory
and not durable. No actual canvas app or live website/account was exercised.
