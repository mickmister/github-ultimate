# Local EditCopy (Vite + optional Chrome helper)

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
