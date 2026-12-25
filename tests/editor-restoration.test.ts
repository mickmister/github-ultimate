import { expect, test } from 'vitest';
import { EditorRestoration } from '../ui/src/review-pilot/editor-restoration';

function deferred() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; });

  return { promise, resolve }; }

test('actual editor-local fence rejects newer DOM input during asynchronous host permission', async () => {
  const editor = new EditorRestoration(), permission = deferred(); let scene = 'local notes/camera/elements';
  const transaction = editor.begin();
  const apply = (async () => { await permission.promise; transaction.guard(); scene = 'remote'; })();

  editor.edited(); scene = 'newer DOM input'; permission.resolve();
  await expect(apply).rejects.toThrow('Editor changed'); expect(scene).toBe('newer DOM input');
});
test('queued asynchronous selection continuation cannot cross a stage even after it settles', async () => {
  const editor = new EditorRestoration(), delay = deferred();
  const current = editor.checkpoint(); let accepted = false;
  const pending = (async () => { await delay.promise;

    if (current()) accepted = true; })();

  editor.begin(); editor.invalidate(); delay.resolve(); await pending;
  expect(accepted).toBe(false);
  const edited = editor.checkpoint();

  editor.edited(); expect(edited()).toBe(false);
  expect(editor.checkpoint()()).toBe(true);
});
test('late rejection rollback cannot overwrite newer input, overlapping restore or lifecycle invalidation', () => {
  const editor = new EditorRestoration(); const first = editor.begin();

  expect(first.current()).toBe(true);
  editor.edited(); expect(first.current()).toBe(false);
  const second = editor.begin();

  editor.begin(); expect(second.current()).toBe(false);
  const third = editor.begin();

  editor.invalidate(); expect(third.current()).toBe(false);
});
