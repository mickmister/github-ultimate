import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
// Execute the real TSX modules with tiny host/hook doubles, not copies of handlers.
// Browser smoke additionally exercises React + RN Web + DOM from the Metro export.
function harness() {
  const slots: any[] = [];
  let cursor = 0;
  let context: any;
  let dismissals = 0;
  let timerId = 0;
  const timers = new Map<number, () => void>();
  const react = {
    ...require('react'),
    use: () => context,
    useRef: (initial: any) => {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useState: (initial: any) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value: any) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useMemo: (fn: () => any) => {
      const index = cursor++;
      return slots[index] ??= fn();
    },
    useCallback: (fn: any) => fn,
    useEffect: (fn: () => void) => fn(),
  };
  const native = { TextInput: 'TextInput', Pressable: 'Pressable', View: 'View', Text: 'Text', Keyboard: { dismiss: () => dismissals++ } };
  function load(path: string, extra: Record<string, any> = {}) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText;
    const exports: any = {};
    const mocks: Record<string, any> = {
      react, 'react-native': native,
      '@/utils/tailwind': { cn: (...classes: string[]) => classes.join(' ') },
      './submit-accepted': path.endsWith('submit-accepted.ts') ? {} : load('../src/components/chat/submit-accepted.ts'),
      './chat-context': { useChatContext: () => context },
      'react-native-reanimated': { __esModule: true, default: { createAnimatedComponent: (c: any) => c, View: 'AnimatedView' }, FadeIn: {}, FadeOut: {} },
      ...extra,
    };
    runInNewContext(code, {
      exports,
      require: (id: string) => id in mocks ? mocks[id] : id === 'react/jsx-runtime' ? require(id) : {},
      setTimeout: (fn: () => void) => { timers.set(++timerId, fn); return timerId; },
      clearTimeout: (id: number) => timers.delete(id),
      console,
    });
    return exports;
  }
  return { load, tick: () => { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); }, render: (fn: () => any) => { cursor = 0; return fn(); }, setContext: (value: any) => { context = value; }, dismissals: () => dismissals };
}

test('actual mock controller accepts synchronously, clears draft, and locks until streaming finishes', async () => {
  const h = harness();
  // Only this module's VM has virtual timers; no process-global mocks.
  {
    const screen = h.load('../src/app/index.tsx', {
      '@/components/chat': { createStreamingStore: () => ({ set: () => {} }) },
      'expo-haptics': { impactAsync: async () => {}, notificationAsync: async () => {}, ImpactFeedbackStyle: {}, NotificationFeedbackType: {} },
    });
    let chat = h.render(screen.useMockChat);
    assert.equal(chat.onSend(), false);
    chat.setInput('   ');
    chat = h.render(screen.useMockChat);
    assert.equal(chat.onSend(), false);
    assert.equal(h.render(screen.useMockChat).input, '   ');
    chat.setInput(' hello ');
    chat = h.render(screen.useMockChat);
    assert.equal(chat.onSend(), true);
    assert.equal(chat.onSend(), false, 'same callback before React renders');
    chat = h.render(screen.useMockChat);
    assert.equal(chat.input, '');
    assert.equal(chat.isGenerating, true);
    assert.equal(chat.messages.filter((m: any) => m.role === 'user').length, 1);
    chat.setInput('next draft');
    chat = h.render(screen.useMockChat);
    assert.equal(chat.onSend(), false);
    assert.equal(h.render(screen.useMockChat).input, 'next draft');
    for (let i = 0; i < 300; i++) { h.tick(); await Promise.resolve(); }
    chat = h.render(screen.useMockChat);
    assert.equal(chat.isGenerating, false);
    assert.ok(chat.messages.at(-1).content.length > 0);
  }
});

for (const platform of ['native', 'web']) {
  test(`${platform}: real provider and composer route accepted/rejected sends and share input ref`, () => {
    const h = harness();
    const { ChatProvider } = h.load('../src/components/chat/chat-context.tsx');
    let accepted = false;
    let sends = 0;
    let blurs = 0;
    const value = { input: 'draft', setInput: () => {}, isGenerating: false, onSend: () => { sends++; return accepted; } };
    const provider = h.render(() => ChatProvider({ value, children: null }));
    const ctx = provider.props.value;
    ctx.composerRef.current = { blur: () => blurs++, clear: () => {} };
    h.setContext(ctx);
    const composer = h.load(`../src/components/chat/prompt-input${platform === 'web' ? '.web' : ''}.tsx`);
    const input = composer.PromptInputTextarea({});
    const button = composer.PromptInputSubmit();
    assert.equal(input.props.ref, ctx.composerRef);
    assert.equal(input.props.maxLength, 1000);
    assert.equal(button.props.accessibilityLabel, 'Send message');
    assert.equal(button.props.onPress(), false);
    assert.equal(blurs, 0);
    assert.equal(h.dismissals(), 0);
    assert.equal(ctx.input, 'draft');
    accepted = true;
    assert.equal(button.props.onPress(), true);
    assert.equal(blurs, 1);
    assert.equal(h.dismissals(), 1);
    if (platform === 'web') {
      for (const modifiers of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }]) {
        input.props.onKeyPress({ nativeEvent: { key: 'Enter', ...modifiers }, preventDefault: () => assert.fail('newline/composition must not be prevented') });
      }
      assert.equal(sends, 2);
      let prevented = false;
      input.props.onKeyPress({ nativeEvent: { key: 'Enter' }, preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true);
      assert.equal(sends, 3);
    } else {
      assert.equal(input.props.multiline, true);
      assert.equal(input.props.submitBehavior, 'newline');
    }
    for (const state of [{ input: '  ', isGenerating: false }, { input: 'draft', isGenerating: true }]) {
      h.setContext({ ...ctx, ...state });
      assert.equal(composer.PromptInputSubmit().props.disabled, true);
    }
  });
}
