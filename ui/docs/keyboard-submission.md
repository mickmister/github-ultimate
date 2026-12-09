# Composer submission

`ChatContextValue.onSend` returns **synchronous boolean acceptance**, not a promise
for generation completion. The sender owns validation, an immediate duplicate-send
lock, and clearing the accepted draft. A rejected send leaves the draft untouched.
`ChatProvider` wraps that result and only on acceptance blurs its shared composer
ref and calls `Keyboard.dismiss()`. Both platform inputs and send buttons use this
provider; streaming continues independently. No real Pi engine changes are included.

- Web: Enter sends; Shift+Enter inserts a newline. Composing Enter (including the
  legacy key-code 229 fallback) does not submit. Mouse-down on the send button
  preserves input focus until acceptance decides whether to blur.
- Native: multiline Return inserts a newline; the accessible Send message button
  submits. The existing imperative empty-input clear and conversation scrolling
  remain in place.
- Empty/whitespace and busy sends preserve draft/focus. The limit remains 1000
  characters. The fixture is still local-only.

## Local checks

From `ui/`:

```sh
pnpm check
pnpm test:keyboard
pnpm test:release
CI=1 EXPO_OFFLINE=1 pnpm exec expo export --platform web --max-workers 2
pnpm test:browser
CI=1 EXPO_OFFLINE=1 pnpm exec expo export --platform ios --platform android --max-workers 2 --output-dir dist-native
```

The focused tests execute real controller/provider/composer TSX with lightweight
host/hook doubles and deterministic stream timers. They are not a native renderer.
Browser smoke runs the actual Metro-exported React/RN Web app at desktop and phone
viewport sizes, including acceptance during streaming, duplicate Enter, rejection,
IME, newlines and button submission. A phone viewport is not a mobile OS keyboard.

Actual iOS/Android keyboard dismissal, multiline Return, ref clearing and scroll
position must still be checked on devices; Linux JS export cannot qualify those.
