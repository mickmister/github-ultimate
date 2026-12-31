# Pi Web Storybook

Pi Web has a separate Storybook for the maintained `pi-web/client/` UI.
Its stories render production views. Runs stories use the production `useRuns`
hook with an explicit, in-memory `PiRuns` service owned by Storybook. The fixture
does not install an extension runtime, intercept network requests, dispatch work,
invoke inference or save remote review responses. Its execution data is invented.

## Run and verify

From the repository root:

```sh
pnpm run pi-web:storybook          # Local development: 127.0.0.1:6012
pnpm run pi-web:storybook:build    # Static build, including the 14 MiB budget check
pnpm run test:pi-web-storybook     # Built stories: Chromium and WebKit
```

The preview-slot command is:

```sh
pnpm run pi-web:storybook:preview
```

The preview launcher requires the platform's injected `PORT`, validates it, and
starts Storybook on `0.0.0.0` at that port. It does not select another port when
`PORT` is absent or invalid. Localhost and the existing `.jamtools.dev` preview
hosts are allowed; preview HMR is disabled. Configure a dedicated Pi Web slot,
rather than repointing the extension or frozen hosted-app Storybooks.

## Runs coverage

| Story group | Cases |
| --- | --- |
| `Pi Web/Runs/Browser` | Global/current-chat/current-workspace scopes; workspace/search/status filters; pagination; empty/loading/refreshing; setup/access/index failures; six device orientations |
| `Pi Web/Runs/Detail` | Delivered, active, accepted-but-blocked and interrupted candidates; retained/missing inputs; exact diff; zero/binary/delete-add rename/Unicode/oversized/partial source changes; missing Actions and sampled/empty/failed evidence |
| `Pi Web/Runs/Review` | Document feedback; multiple documents; unsupported form responses; submitting/saved/failed states; phone layout |
| `Pi Web/Runs/Settings` | Configured/first setup; missing/revoked grants; invalid prefix; loading; phone layout |
| `Pi Web/Workflows/Inline status` | Dispatch, four evaluators, delivery before analysis, completion/review notices, failure/cancellation, missing/stale/offline/revoked status, reruns/multiple launches, consumed notices, delivered-commit CI and partial commit/change coverage |
| `Pi Web/Chat` | Local/global Runs in the production shell; phone/tablet variants; launch-anchored active/completed/failed/multiple workflows; working review/diff actions |

There are **82 Runs-related scenarios**, plus the existing message/chat/recovery
stories. Named loading/submission snapshots remain in that state for inspection.
Filters, paging, detail/review/back, feedback, acknowledgement, settings and
evidence actions otherwise run through the feature hook and fixture service.

Browser checks render every new story and cover the interactive paths, retained
drafts after failed feedback, explicit unsupported-form behavior, and six
orientation/rotation cases in both light and dark themes. These checks establish
UI fixture behavior; production no-wake notification durability and real host
authorization remain covered by their runtime and production-browser tests.
