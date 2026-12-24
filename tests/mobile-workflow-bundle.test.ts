import { expect, test, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

test('native workflow prebundle preserves canonical validation, authorization and invocation', async () => {
  execFileSync(process.execPath, ['scripts/build-mobile-workflow.mjs'], { stdio: 'pipe' });
  const { invoke, definitions } = await import(pathToFileURL(resolve('mobile/.generated/workflow-definitions.mjs')).href);

  expect(definitions.some((definition: { name: string }) => definition.name === 'workflow_list')).toBe(true);
  const authorize = vi.fn(), service = vi.fn(async () => ({ workflows: [] }));
  const context = { actor: 'github:20', callId: 'mobile-call', signal: new AbortController().signal,
    authorize, services: { workflow_list: service } };

  expect(await invoke(context, 'workflow_list', { workspace: 'test' })).toEqual({ workflows: [] });
  expect(authorize).toHaveBeenCalledWith('workflow_list', { workspace: 'test' });
  expect(service).toHaveBeenCalledOnce();
  await expect(invoke(context, 'workflow_list', { workspace: 'test', actor: 'admin' })).rejects.toThrow();
  const denied = { ...context, authorize: vi.fn(async () => { throw Error('Denied'); }) };

  await expect(invoke(denied, 'workflow_list', { workspace: 'test' })).rejects.toThrow('Denied');
  expect(service).toHaveBeenCalledOnce();
});
