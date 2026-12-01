# Frontend ownership

When a request mentions **pi-web**, **Pi Web**, or the **browser Pi UI**, make UI
changes in `pi-web/client/` and follow `pi-web/AGENTS.md`. This is the maintained
production frontend, adapted from the upstream in-browser `demo/`. The duplicated
upstream root frontend and Node server were retired; their original source is
preserved in Git history, with exact pins in `pi-web/UPSTREAM.md`.

The Chat and Beads workspace tabs live in `pi-web/client/chat/`. Runtime adapters
and contracts live in `hosted/pi-web-runtime.ts` and `hosted/pi-chat-contract.ts`;
shared host/broker changes may also be needed for a Pi Web feature.

Pi Web is the v2 application. The separate hosted workspace app UI in `webapp/`
is frozen as-is. When a Pi Web feature needs an existing hosted screen (including
workflow detail, telemetry, documents or review content), port that UI into Pi Web
instead of linking users out to the hosted app. Follow `pi-web/AGENTS.md` for the
ported views. Shared services and broker code in `hosted/` and `src/` remain
reusable and may evolve to support Pi Web; the UI freeze does not freeze those
adapters. Existing references include `webapp/src/features/runs/` and
`hosted/workflow-runs.ts`.

Generated output directories such as `hosted-dist/` are build products.
