import 'fake-indexeddb/auto';
import { expect, test, vi } from 'vitest';
import { InstanceApprovals } from '../src/instance-approvals';
import { IndexedInstanceApprovalStore } from '../src/indexed-instance-approvals';
import { compileInstanceDescriptor } from '../src/instance-config';
import { instanceConfigurationGate } from '../hosted/instance-configuration';
import type { HostedRequest } from '../src/hosted-protocol';
import { instanceDescriptor, instancePin } from './fixtures/instance-config';

test('durable approvals use atomic generations, retain revoke tombstones and never modify connection stores', async () => {
  const first = new IndexedInstanceApprovalStore(), second = new IndexedInstanceApprovalStore();
  const descriptor = instanceDescriptor();

  descriptor.application.origin = 'https://durability.example.test';
  const created = await first.change(descriptor, null, true);

  expect(created.generation).toBe(1);
  expect((await second.all()).find(record => record.descriptor.application.origin === descriptor.application.origin)).toEqual(created);
  const updated = { ...descriptor, configurationRevision: instancePin('b') };
  const mutations = await Promise.allSettled([first.change(updated, 1, true), second.change(updated, 1, true)]);

  expect(mutations.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(mutations.filter(result => result.status === 'rejected')).toHaveLength(1);
  await expect(second.change(descriptor, 2, false)).rejects.toThrow('different');
  const revoked = await second.change(updated, 2, false);

  expect(revoked).toMatchObject({ enabled: false, generation: 3 });
  const fetch = vi.fn<typeof globalThis.fetch>();
  const service = new InstanceApprovals(new IndexedInstanceApprovalStore(), fetch);

  await expect(service.authorize(`${descriptor.application.origin}${descriptor.application.basePath}`)).rejects.toThrow('not approved');
  await expect(service.authorize(`${descriptor.application.origin}/outside/`)).rejects.toThrow('not approved');
  expect(fetch).not.toHaveBeenCalled();
  await expect(first.change(updated, null, true)).rejects.toThrow('changed');
  expect((await first.change(updated, 3, true)).generation).toBe(4);
});

test('rejects overlapping scopes, stale deployment rollback and revocation during verification', async () => {
  const store = new IndexedInstanceApprovalStore();
  const descriptor = instanceDescriptor();

  descriptor.application.origin = 'https://races.example.test';
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(compileInstanceDescriptor(descriptor)));
  const service = new InstanceApprovals(store, fetch);

  await service.approve(descriptor, null);
  const broader = structuredClone(descriptor);

  broader.application.basePath = '/team/';
  await expect(service.approve(broader, null)).rejects.toThrow('overlap');
  const nested = structuredClone(descriptor);

  nested.application.basePath += 'nested/';
  await expect(service.approve(nested, null)).rejects.toThrow('overlap');
  const pageUrl = descriptor.application.origin + descriptor.application.basePath + 'reviews/one';

  await expect(service.authorize(pageUrl, true)).resolves.toEqual(descriptor);
  const next = { ...descriptor, configurationRevision: instancePin('b') };

  await service.approve(next, 1);
  await expect(service.authorize(pageUrl, true)).rejects.toThrow('does not match');
  await service.approve(descriptor, 2); // deliberate operator-approved rollback
  fetch.mockImplementation(async () => {
    await service.revoke(descriptor, 3);

    return new Response(compileInstanceDescriptor(descriptor));
  });
  await expect(service.authorize(pageUrl, true)).rejects.toThrow('changed during');
});

test('unconfigured origins retain legacy mode, but metadata and private operations never fall back', async () => {
  const store = new IndexedInstanceApprovalStore();
  const descriptor = instanceDescriptor();

  descriptor.application.origin = 'https://request-guard.example.test';
  const pageUrl = descriptor.application.origin + descriptor.application.basePath;
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(compileInstanceDescriptor(descriptor)));
  const service = new InstanceApprovals(store, fetch);

  await expect(service.authorizeRequest(pageUrl, 's3Connections')).resolves.toBeUndefined();
  await expect(service.authorizeRequest(pageUrl, 'instanceConfiguration')).rejects.toThrow('not approved');
  expect(fetch).not.toHaveBeenCalled();
  await service.approve(descriptor, null);
  await expect(service.authorizeRequest(pageUrl, 'instanceConfiguration')).resolves.toEqual(descriptor);

  for (const operation of ['workflow_start', 'connections', 'inferenceConnections', 's3Connections', 'kvSnapshot']) {
    await expect(service.authorizeRequest(pageUrl, operation)).rejects.toThrow('bindings are not supported');
  }
});

test('configured runtime requires matching independent host approval, including after restart', async () => {
  const expected = instanceDescriptor();
  const calls: HostedRequest[] = [];

  const request = async <T>(value: HostedRequest): Promise<T> => { calls.push(value);

    return expected as T; };

  await instanceConfigurationGate(undefined, request)();
  expect(calls).toHaveLength(0);
  await instanceConfigurationGate(compileInstanceDescriptor(expected), request)();
  expect(calls).toEqual([{ operation: 'instanceConfiguration' }]);
  const changed = { ...expected, instanceId: 'other-installation' };

  await expect(instanceConfigurationGate(compileInstanceDescriptor(changed), request)()).rejects.toThrow('does not match');
  await expect(instanceConfigurationGate(compileInstanceDescriptor(expected), async () => { throw new Error('Old host'); })()).rejects.toThrow('Old host');
});
