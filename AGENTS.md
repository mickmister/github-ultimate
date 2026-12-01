# Frontend ownership

When a request mentions **pi-web**, **Pi Web**, or the **browser Pi UI**, make UI
changes in `pi-web/client/` and follow `pi-web/AGENTS.md`. This is the maintained
production frontend, adapted from the upstream in-browser `demo/`. The duplicated
upstream root frontend and Node server were retired; their original source is
preserved in Git history, with exact pins in `pi-web/UPSTREAM.md`.

The Chat and Beads workspace tabs live in `pi-web/client/chat/`. Runtime adapters
and contracts live in `hosted/pi-web-runtime.ts` and `hosted/pi-chat-contract.ts`;
shared host/broker changes may also be needed for a Pi Web feature.

The separate hosted workspace app is `webapp/` (follow `webapp/AGENTS.md`). Its
`webapp/src/features/runs/` feature and `hosted/workflow-runs.ts` provide existing
workflow-run functionality to reuse. It is not the default Pi Web UI target.
Generated output directories such as `hosted-dist/` are build products.
