# GitHub Ultimate reference

**Coding agents in GitHub Actions, with Pi Web and human review.** The maintained
v2 application is [Pi Web](docs/pi-web-demo.md): streaming chat, durable S3
conversations, scoped workspace tools and workflow launch/status interfaces.
Extension and native hosts provide protected credentials and authorized transport.
The extension also renders decision forms and saved workflow records in ordinary
GitHub comments; that renderer itself needs no application backend or API token.
See [connections](docs/connections.md) for authentication and host boundaries.

Current workspace Documents use Git and tasks use Beads/Dolt through published
nugs. The TypeScript/BacklogHQ/S3-backed AgentDB migration is tracked in
[workspace-nuggets #2](https://github.com/mickmister/workspace-nuggets/issues/2).
It has not switched production authority. Shared Devframe workflow capabilities,
CI-published Kody access for ChatGPT and deployment-owned plugins have separate
integration/release gates. The target exposes shared operations directly to Pi and
Actions, without requiring Kody for either path.

## Application surfaces

- `pi-web/client/`: maintained application UI. Port new workspace views here.
- `hosted/` and `src/`: shared runtime, protocol and trusted host/broker adapters.
- `webapp/`: frozen hosted workspace UI; existing pinned review links remain useful.
- `src/` extension renderer: comment forms, immutable response summaries and saved
  workflow presentation. Forms remain multi-select; answers are evidence, not
  independent workflow execution authority.

Installed/mobile/live-provider acceptance is tracked separately from source and
synthetic browser tests. [Pi work #7](https://github.com/mickmister/github-ultimate/issues/7)
and [architecture #5](https://github.com/mickmister/github-ultimate/issues/5)
record the remaining scope.

## Install

1. Download the ZIP from [GitHub Releases](https://github.com/mickmister/github-ultimate/releases/latest).
2. Extract it to a persistent folder.
3. Open `chrome://extensions` and enable **Developer mode**.
4. Choose **Load unpacked**, then the extracted folder containing `manifest.json`.
5. Open a GitHub PR or issue conversation. Use **PR workspace** at the bottom right.

For updates, replace the extracted files and click **Reload** on the extension card. This is a developer-mode ZIP, not a Web Store-signed CRX.

Open the extension's toolbar popup to identify the installed build, for example **Version 0.1.1+abc12345**. Generated manifests also carry this display string in `version_name`; the browser-required numeric `version` stays `0.1.1`. The hash identifies the source commit. Local builds with uncommitted changes add `-dirty` so they can be distinguished from a clean release build.

**Safari on iPhone/iPad:** `pnpm run build:safari` produces `dist-safari/` for later Xcode conversion/signing. See [Safari iOS preparation and verification](docs/safari-ios.md). These resources are not an installable iOS app.

## What works

- **Forms in comments:** BeadsForm-style textareas and checkbox choices, recommendations, assumptions, pros/cons, contextual notes and Next Instruction. Multiple selections are always allowed; author single-choice groups are guidance. Every choices question includes **Other**, with space to explain.
- **Focused questions:** multi-question forms have a question index, Previous/Next navigation and a final review. Browse or skip questions freely; unanswered requested questions are listed and recorded. Global notes stay outside the step count.
- **Zen view:** open the same form in a focused overlay without losing answers or position. Its outer size stays stable as the mobile keyboard opens; the inner scroll window adapts to keep the field and Close control usable. Escape closes it and restores focus. Offscreen pending forms have a sticky **Go to form** control, with a selector when several need input; it stays out of the way during response composition. Zen never opens automatically.
- **Submitted answers:** matching posted responses collapse the form into a read-only summary. Expand the answer history or choose **Submit another response** for a separate submission with a new ID.
- **Explicit intent:** “Continue discussion” generates `/github-ultimate discuss`; “Approved for next steps” generates `/github-ultimate approve`. Both include readable structured answers, source-comment SHA-256 and task/session references.
- **Native submission:** review the generated comment, copy it or insert it into GitHub's existing editor without replacing your draft, then click GitHub's Comment button. Nothing auto-submits.
- **Draft recovery:** form values, notes and wizard position survive reloads in extension-local browser storage. Persistence quietly saves snapshots independently of text editing, without routine save/restore messages or processing unfinished IME composition. Pending edits flush when a page is hidden or leaves. Changes to the source record start a separate revision-bound draft.
- **PR workspace:** forms, saved responses, attention counts, latest task state, complete loaded run history, bead progress and private Tailscale dashboard links.
- **SPA-safe UI:** initial load, navigation, edited comments, lazy-loaded records, light/dark themes, native fallback and settings.

## Try it now

Paste these complete comment bodies into any GitHub PR or issue conversation:

1. [Decision form — pretty JSON](docs/examples/form-comment.md)
2. [Follow-up question — YAML frontmatter](docs/examples/yaml-comment.md)
3. [Saved workflow and beads — JSON](docs/examples/workflow-comment.md)

Comment records can be authored manually or published with the CLI below. The extension can render and compose responses before workflow handlers exist. After posting a generated response and loading that comment, the form is marked submitted and collapsed. Posted submissions are immutable in the extension; **Submit another response** starts a separate answer rather than editing history. Previewing, copying or inserting a comment does not mark the form submitted.

The CLI publishes readable questions alongside the structured form, and generated responses include a readable answer summary. Both use native GitHub disclosure sections so comments remain useful without the extension. Contextual notes use **Leave a comment** buttons with accessible contextual labels, and keyboard input within the extension stays isolated from GitHub shortcuts.

Only comments loaded in the GitHub page are included. Use GitHub's **Load more** controls to include older records. **Rescan** reindexes the loaded DOM; it does not contact workflow APIs. Snapshot timestamps show freshness rather than pretending a stopped runner is live. The extension also works on issue conversations for easy testing.

## Authoring protocol

### Publish with one command

```sh
./bin/github-ultimate-form path/to/form.json
# or: pnpm run form --file path/to/form.yaml
```

The publisher validates the DSL, uses `gh` to find the current repository/PR,
and posts the form comment. File/stdin input, preview/dry-run, JSON output,
retry keys and automatic GitHub Actions context are supported. A reusable
form-posting composite action uses the same operation. See [form CLI and
Actions usage](docs/form-cli.md).

Use a fenced `github-task` block for a standard form, `github-workflow` for a saved run, or `github-response` for answers. JSON is recommended for question arrays: **pretty-print it rather than minifying it**. YAML documents, including frontmatter followed by Markdown instructions, are supported for input definitions. A normal `json`/`yaml` fence is also discovered when its data explicitly declares the supported record type.

See [the versioned protocol](docs/protocol.md) for supported fields, bounds and dispatch semantics. Raw source remains available with **Show / hide original record**. Unknown fields/versions are rejected with an error while preserving the original code.

Records are untrusted presentation data. A saved response/run does not prove who
executed it. Workflow admission must independently verify requester permission,
exact source/review revision, allowed action and execution context, then reconcile
prior effects before continuation. The supported execution engine is Spec Kit
with pinned Pi integration in
[gh-agentic-workflows](https://github.com/mickmister/gh-agentic-workflows).
Rendering or submitting an ordinary comment alone does not establish dispatch.
Execution state, native sessions and telemetry belong in private S3.

## Privacy and permissions

The extension uses `storage` and host access to `https://github.com/*` and `https://api.github.com/*`. It injects on GitHub for PR navigation. The optional connections page uses a privileged broker for device authentication and fixed API operations. There is no external executable code. Device authorization polling runs while the connections page is open. There is no account-wide background polling. Settings and form drafts stay in your browser profile and are not encrypted. Use the toolbar popup to disable persistence or clear saved drafts. Connection credentials are stored separately in extension-origin IndexedDB and are not exposed to content scripts. Do not enter credentials into public forms. Drafts are scoped by repository, thread, comment, form and source revision, not by signed-in GitHub account. Users sharing a browser profile share its drafts. Generated response IDs and canonical comments are stored only when **you** submit through GitHub.

GitHub API diagnostics are on by default in the extension and the mobile companion. They record request method, duration, status, service version and API/OAuth category. They exclude URLs, credentials, request bodies, response text and error messages. Bounded OpenTelemetry batches export as Parquet through your existing S3/R2 connector, under its allowed prefix at `telemetry/extension/` or `telemetry/mobile/`. Automatic selection uses the first connection with uploads enabled and overwrites disabled. An explicit destination does not fall back to another bucket if removed or disabled. Without an eligible connection, diagnostics stay in a bounded memory buffer. Export failures count dropped spans and do not retry the failed batch.

In extension connection settings, clear **Collect and upload GitHub API diagnostics**, then select **Save diagnostics settings** to opt out. In mobile Pi connections, turn off **Collect and upload API diagnostics**. The choice persists in that browser profile or app installation across restarts and connection changes. Turning diagnostics off clears buffered spans and stops collection and future exports. An upload already in progress can finish. Existing explicit mobile upload opt-outs remain off after migration. This setting covers host API diagnostics. Page and agent performance captures have separate controls. The separate v3 native chat app currently has no GitHub connection path.

Dashboard links accept private `https://node.tailnet.ts.net/` hosts without query strings/credentials; run links must point into the current repository's Actions runs. The extension doesn't create tunnels or make private links public. Native GitHub content stays available if you disable the extension.

## Development and verification

### Hosted bridge demo

`pnpm run hosted:build` builds the existing hosted pages in `hosted/` and the
new [TanStack Start SPA](docs/webapp.md) at `app/` inside each branch preview.
`pnpm run pages:build` also includes the mock-data web-app Storybook at
`storybook/`; CI publishes both through the same GitHub Pages branch preview.
The [S3-backed Pi Web chat](docs/pi-web-demo.md) is published at `pi-web/`.
Run `pnpm run pi-web:install` once before building hosted pages locally; its
independent npm lockfile pins the retained frontend dependencies.
CI maintains one current preview per branch in `gh-pages` and publishes the
assembled site through GitHub Pages. Origin-to-connection grants are configured
in the extension; hosted pages never receive credentials. See
[hosted demo, deployment and storage policy](docs/hosted-pages.md).

### Storybook

```sh
pnpm install --frozen-lockfile
pnpm run storybook
```

Open `http://127.0.0.1:6006`. Storybook uses the **shipping parser, Shadow DOM
renderer and styles**, with 48 interactive stories. By default, records appear
inside a **mock GitHub conversation**: repository/PR or issue header, timeline
comments, metadata sidebar, and a native-looking Write/Preview comment editor.
The desktop discussion/timeline column is capped at **814px** and shrinks on
smaller screens; the metadata sidebar sits alongside it.
The surrounding GitHub UI is a visual fixture; form/zen and record rendering use
production code. A styled workspace scaffold and offscreen pending-form control
let you explore their placement in the conversation.

- **GitHub conversation:** PR, response composition, posted response timeline,
  issue, long thread, workspace panel, dark mobile and isolated renderer.

- **Forms:** pending, multiple selections/automatic Other, seeded draft, second
  question, review with omissions, filled review, response preview, zen, phone,
  dark phone, submitted, immutable history, new response, superseded,
  discussion-only, single question, authored Other, YAML, long content and
  unavailable storage.
- **Workflow snapshots:** all eight lifecycle statuses, stale/offline dashboard,
  no beads, dark phone and unavailable links.
- **Responses:** discussion, approval, new session, Other explanation and dark
  phone.
- **Fallbacks:** unsupported fields/version, malformed JSON and unsafe Markdown.

Use the theme, canvas width, stage, source and seed controls to explore variants.
In **Controls**, expand **Raw JSON** to inspect the record tree, or use its
**Edit source as JSON** toggle to view/edit the full JSON text. JSON is kept as
an object in the controls and serialized only when rendering, so this is the
same data shown in the story. YAML and malformed-source stories retain their
original text.
The `layout` control switches between the mock GitHub page and an isolated
renderer; `thread`, `conversation` and `workspaceOpen` select context variants.
Forms include a local comment composer that preserves a fictional existing
draft. **Preview** renders safe Markdown; **Comment** adds an ordinary comment
or generated response to the local timeline and exercises submitted-answer
history without making GitHub requests. Draft fixtures are seeded; normal stories do not use
extension storage. The unavailable-storage story deliberately exercises the
real save-failure message. This is a UI test environment, not an agent runner.

`pnpm run storybook:build` creates `storybook-static/`. `pnpm run test:storybook`
checks every story and exercises composition/history, native preview/posting,
workspace/pending navigation, phone/zen and inert
fallbacks. Set `STORYBOOK_URL` to test a running preview instead of starting a
local server. The managed preview uses the injected `PORT` and
`STORYBOOK_PREVIEW=1`; it disables Vite HMR, so refresh after source edits.

### Styling playground

```sh
pnpm install --frozen-lockfile
pnpm run playground
```

Open `http://localhost:5173`. The Vite playground uses the extension's **actual**
parser, Shadow DOM renderer and `src/workspace.css`, with no Chrome installation
or GitHub login required. Choose a story, edit pretty JSON or YAML frontmatter,
then click **Render source**. Theme/width controls and live CSS overrides let you
iterate without clearing form answers. Try the local GitHub comment editor to
inspect generated slash commands without posting anything.

Examples cover decisions, a multi-question wizard, collapsed submitted forms,
YAML follow-ups, saved workflow/bead snapshots, responses, superseded forms,
long content and validation failures. Source/style
edits are saved in your browser. **Export CSS/source** produces files to use in
a fork or contribution; preview edits do not modify repository files. **Copy
share link** includes your current source/styles in its URL fragment, so only
share non-sensitive example data. Add exported rules to `src/workspace.css` when
you want the extension build to include them.

`pnpm run playground:build` creates a standalone static `playground-dist/` site;
`pnpm run test:playground` tests it in a normal browser. In a managed preview,
the server uses the assigned `PORT` and supports the `*.jamtools.dev` host.

### Extension checks

Requires Node 22 and Chrome/Chromium 120+.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run check
pnpm test
pnpm run build
pnpm exec playwright install chromium
pnpm run test:browser
pnpm run package
```

Load `dist/` unpacked for development. `release/` contains the ZIP and checksum. Packaging is deterministic with a fixed archive timestamp and a locked dependency graph. Each extension ZIP contains MIT project licensing and complete runtime dependency licenses.

Playwright loads the **actual built extension** in an isolated Chromium profile against controlled GitHub-shaped pages, covering native draft composition/no auto-submit, intent and session serialization, drafts/notes/wizard position, immutable submissions and revision matching, zen focus/Escape, multiple pending forms, capture-phase keyboard isolation, progress/dashboard links, SPA cleanup and malicious records. This is complemented by a public-GitHub DOM smoke check during release preparation; authenticated native-editor behavior still merits checking in your own account when GitHub changes its DOM.

CI runs type checks, protocol/publisher tests, packaged Chrome tests, mobile WebKit/Chromium checks and creates the Chrome ZIP. It also retains unsigned Safari resources for later Xcode packaging. Every successful branch-push run publishes one **prerelease** with the tested Chrome ZIP and SHA-256 checksum. Tags use `continuous-<branch-slug>-<workflow-run-id>`: separate pushes get separate releases, while rerunning a workflow repairs the same release. Release notes identify the branch, exact commit, workflow run and installation steps. Prereleases do not replace the latest stable release; their manifest version remains the package version.

Pull-request and manual verification runs do not publish prereleases. Failed verification does not publish a release. Publishing starts as a draft and becomes public after both assets upload successfully. Pushing a matching `v<package version>` tag publishes the verified artifact as a stable GitHub Release. CI uses its own repository-scoped release token; no deployment secret is required.

Both branch prereleases and tagged releases put **Download Chrome extension (ZIP)** and **SHA-256 checksum** links at the top of the release description. Links target that exact release tag and its verified uploaded filenames, so older releases continue to download their own builds.

## Scope and research

The original Chrome comment renderer remains supported alongside Pi Web. Native
and extension builds, installed-device acceptance and live-provider checks have
distinct evidence requirements. Account-wide workflow aggregation, Notifications
enrichment and native-editor Monaco integration remain scoped follow-on work
(`task-h1i.17`, `.18`, `.19`); existing editor use elsewhere does not complete them.
Deployment plugin composition remains tracked in
[issue #10](https://github.com/mickmister/github-ultimate/issues/10).

- [Initial research](docs/intake-analysis.md) — historical intake; later decisions are tracked in beads.
- [Original standalone decision form](docs/intake-form.json)
- [Third-party provenance](THIRD_PARTY_NOTICES.md)

Workspace beads: epic `task-h1i`; Chrome milestone `task-h1i.28`; CI/release delivery `task-h1i.29`. Run `bd` from the workspace root, not this repository subdirectory.
