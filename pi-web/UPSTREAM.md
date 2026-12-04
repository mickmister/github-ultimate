# Upstream provenance and local adaptation

- Source: https://github.com/agegr/pi-web
- Imported revision: `432366bd510c72ce7b678a6cb1220f9cac1ed56c`
- License: MIT, copyright 2026 agegr; retained in `LICENSE`.
- Original import is preserved in this repository's Git history at
  `74df9c6b45cad8b0489cdbd3b5b10a5df1d12685`.

The first evaluation built the upstream static demo with ten allowlisted public
files. The production conversion supersedes that demo: `demo/` became `client/`,
with one browser frontend, direct Pi/S3 adapters and a real empty state. The global
mock API/EventSource installer, tutorial scripts, fake models/usage/files/terminal,
snapshot generator and generated public demo files were removed.

The production frontend retains the adapted message/Markdown/diagram/code renderers,
their static assets and runtime/type dependency closure. TypeScript reachability
and an esbuild entry dependency graph were inspected before pruning. The unused
duplicated root frontend, Node API/session manager, CLI, container packaging and
upstream-only tests/workflows were retired. Their exact historical source remains
at the pins above. This is a maintained selective fork, not a pristine vendor tree.

The original `SessionSidebar.tsx` was not retained wholesale: it couples session
rows to the Node session API, filesystem explorer, project/worktree operations and
terminal controls. `client/chat/SessionSidebar.view.tsx` adapts its compact title,
time/message-count and selected-row presentation to canonical S3 conversations,
with search and actions owned by the shared feature hook. Original source remains
recoverable at the import pin for further selective reuse.

The visual shell now adapts upstream sidebar width, branding, selected rows,
toolbar, centered transcript and rounded composer; original theme behavior and
ThemeIcon are reused. MessageView and its thinking/tool/diff/code/Markdown
renderers remain upstream-derived. Its former deferred-thinking and full-output
HTTP calls have been replaced by optional host-supplied display loaders. Storybook
uses the same views/styles/renderers with isolated fixture data, independently of
the production runtime and the workspace app's Storybook.

The parent builds Pi 1.5.2 separately and keeps provider/S3 credentials in the
extension or Alohak native host. UI sessions use the versioned `pi-web-chat-1`
profile. The older hosted workspace agent and its checkpoint reader have been
retired; their source remains in Git history before the removal (workspace commit
`cb1774b`). Pi Web does not migrate or resume those legacy scratch checkpoints.
