import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { openExactReview, parseReviewLocation, resolveReviewAppLink, resolveReviewConnection, reviewAppLink, reviewRoute } from '../ui/src/reviews/exact-review';
import { MobileGitHub } from '../src/mobile-github';
import { Connections, type ConnectionRecord } from '../src/connections';
import type { HostedConnection } from '../src/hosted-protocol';
import type { GitTransport } from '../hosted/workspaces';

const id = 'a6075abf-226e-4c88-977c-e11404e59f32';
const connection: HostedConnection = { id, name: 'Controlled local account', user: { id: 1, login: 'fixture' }, installation: { id: 9, account: 'fixture' } };
const hash = (text: string) => createHash('sha1').update(text).digest('hex');

function fixture(workspace = 'controlled') {
  const blobs = new Map<string, string>();
  const entries: Record<string, unknown>[] = [];

  const add = (resource: string, text: string) => {
    const sha = hash(`blob ${Buffer.byteLength(text)}\0${text}`);

    blobs.set(sha, text); entries.push({ path: 'documents/' + resource, type: 'blob', mode: '100644', sha, size: Buffer.byteLength(text) });

    return sha;
  };

  const memberSnapshot = hash('member snapshot');
  const memberVersion = add('threads/task/doc.md', '# Controlled document\n\nExact pinned bytes.');

  add('workspace/manifest.json', JSON.stringify({ schema_version: 1, workspace, observed_at: '2026-11-12T00:00:00Z', purpose: 'Controlled review' }));
  const member = { id: 'doc', kind: 'document' as const, label: 'Controlled document', target: { resource: 'threads/task/doc.md', version_kind: 'git-blob' as const, version: memberVersion, snapshot: memberSnapshot } };
  const request = { kind: 'review-request', schema_version: 1, request_id: 'controlled-request', revision_id: 'r1', workspace, bead_id: 'task', thread: 'threads/task', title: 'Controlled private review', purpose: 'Test exact reader', question: 'Read these bytes', status: 'published', change_kind: 'proposal', members: [member] };
  const version = add('review-requests/controlled-request/request.json', JSON.stringify(request));
  const location = { repository: 'owner/storage', workspace: 'controlled', request: 'controlled-request', version, snapshot: hash('request snapshot') };
  const calls: any[] = [];

  const send: GitTransport = async (input: any) => {
    calls.push(input);

    if (input.operation === 'gitRefs') throw Error('Latest discovery is forbidden');

    if (input.operation === 'gitCommit') return { sha: input.oid, tree: { sha: hash('tree') } } as any;

    if (input.operation === 'gitTree') return { sha: hash('tree'), truncated: false, tree: entries } as any;

    const text = blobs.get(input.oid);

    if (!text) throw Error('Unknown exact blob');

    return { sha: input.oid, encoding: 'base64', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') } as any;
  };

  return { send, calls, location, member };
}

test('Expo exact reader opens the historical request before discovery, reads only canonical members and verifies bytes', async () => {
  const f = fixture();
  const review = await openExactReview(f.send, f.location, connection);

  expect(f.calls.some(call => call.operation === 'gitRefs')).toBe(false);
  expect(await review.readMember(f.member)).toContain('Exact pinned bytes.');
  expect(() => review.readMember({ ...f.member, target: { ...f.member.target, resource: 'foreign.md' } })).toThrow(/does not belong/);
  await expect(openExactReview(f.send, { ...f.location, version: '0'.repeat(40) }, connection)).rejects.toThrow(/Pinned document is unavailable/);
  await expect(openExactReview(f.send, { ...f.location, request: 'foreign' }, connection)).rejects.toThrow(/Pinned document is unavailable/);
  await expect(openExactReview(fixture('foreign').send, f.location, connection)).rejects.toThrow();
});

test('navigation pins round-trip on cold/warm/duplicate links, missing pins never become latest and hints never confer authority', () => {
  const { location } = fixture();
  const link = reviewAppLink(location);

  expect(resolveReviewAppLink(link)).toBe(reviewRoute(location));
  expect(resolveReviewAppLink(link)).toBe(resolveReviewAppLink(link));
  expect(parseReviewLocation(new URLSearchParams(reviewRoute(location).split('?')[1]))).toEqual(location);
  expect(() => parseReviewLocation(new URLSearchParams('repository=owner/storage&request=controlled-request'))).toThrow(/No latest fallback/);
  expect(() => parseReviewLocation(new URLSearchParams(reviewRoute(location).split('?')[1] + '&snapshot=' + location.snapshot))).toThrow(/Duplicate/);
  expect(() => resolveReviewAppLink(link + '&operation=disconnect')).toThrow(/Unsupported/);
  expect(() => resolveReviewAppLink(link.replace('alohak-v3:', 'alohak:'))).toThrow();
  expect(() => resolveReviewConnection([], id)).toThrow(/not locally authorized/);
  expect(() => resolveReviewConnection([connection, { ...connection, id: 'b' }])).toThrow(/Choose/);
  expect(resolveReviewConnection([connection], id)).toEqual(connection);
});

test('production native engine denies absent grants, foreign installations and in-flight revocation', async () => {
  let record: ConnectionRecord = { id, name: 'Fixture', user: { id: 1, login: 'fixture' }, tokens: { accessToken: 'private-fixture', expiresAt: 1e15 }, installation: { id: 9, account: 'fixture' }, hostedGrants: [] };
  const store = { all: async () => [structuredClone(record)], get: async () => structuredClone(record), put: async (value: ConnectionRecord) => { record = value; }, remove: async () => {} };
  const native = new MobileGitHub(new Connections(store));
  const principal = 'https://alohak-v3.invalid/reviews/';

  await expect(native.hosted(principal, { operation: 'connections' }, () => true)).rejects.toThrow(/no approved/);
  await native.settings({ operation: 'grantOrigin', id, origin: new URL(principal).origin, subpath: '/reviews/' });
  expect(await native.hosted(principal, { operation: 'connections' }, () => true)).toEqual([expect.objectContaining({ id })]);
  await expect(native.hosted(principal, { operation: 'gitCommit', id, installationId: 10, repository: 'owner/storage', workspace: 'controlled', oid: hash('commit') }, () => true)).rejects.toThrow(/installation changed/);
  const pending = native.hosted(principal, { operation: 'connections' }, () => true);
  const revoke = native.settings({ operation: 'revokeOrigin', id, origin: new URL(principal).origin, subpath: '/reviews/' });

  await expect(pending).rejects.toThrow(/access changed/);
  await revoke;
  await expect(native.hosted(principal, { operation: 'connections' }, () => true)).rejects.toThrow(/no approved/);
});
