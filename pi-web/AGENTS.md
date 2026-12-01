# Browser Pi frontend

When a request mentions pi-web or the browser Pi UI, the edit target is
`pi-web/client/` from the repository root (`client/` from this directory), including
the Chat and Beads tabs in `client/chat/`. It is the production adaptation of the
upstream in-browser `demo/`, not a second demo alongside another maintained Pi UI.
The duplicated upstream root frontend and Node server were retired; do not target
historical copies or generated output. The separate hosted workspace UI lives in
`webapp/`; shared runtime/broker adapters live in `hosted/` and `src/`.

Pi Web is v2; the hosted workspace app UI is frozen as-is. Port any hosted UI
needed by a Pi Web feature into this frontend instead of requiring navigation to
the hosted app. Keep workflow inputs, detail, results, telemetry and associated
document/review viewing in-app. Reuse shared services and load heavy features on
demand; ported state/effects and views follow this frontend's ownership rules.

Preserve the upstream MIT license and exact source provenance in UPSTREAM.md.
Removed upstream code remains in Git history.

Use explicit runtime/storage adapters. Never restore a global mock network layer,
canned sessions, fabricated provider usage, simulated tools or sample filesystem.
Unsupported capabilities must remain absent or fail explicitly.

State/effects belong in feature hooks above phone/tablet/desktop view selection;
views are hook-free. Rotation must retain draft, conversation and pending work.
Credentials and connection settings remain in the extension/native host.

Run `npm --prefix pi-web/client run typecheck` and `npm --prefix pi-web/client run lint`,
the parent typecheck and relevant production-browser tests. Build with
`pnpm run pi-web:build` from the parent repository. Never run `next build` while a
Next dev server uses the same checkout; prefer static-export verification here.

Conversation checkpoint and mobile transport changes need meaningful durability,
revocation, size-limit and independent-device tests. Browser emulation does not
establish physical-device or live provider/storage acceptance.
