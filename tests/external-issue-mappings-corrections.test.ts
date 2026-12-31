import { expect, test } from 'vitest';
import { ExternalIssueMappings, MappingS3Adapter } from '../hosted/external-issue-mappings';

// Raw wire fixture: byte-altered readback and invalid receipt tests, not provider proof.
test('exact received payload digest, caller input isolation, and malformed receipts', async () => {
  const scope = { id: crypto.randomUUID(), revision: crypto.randomUUID(), prefix: 'owned/' };
  const original = { ...scope };
  let raw: string | undefined, malformed: unknown;
  const sent: unknown[] = [];
  const mapping = new ExternalIssueMappings(new MappingS3Adapter({ supports: () => true, async request(r) {
    if (r.operation === 's3Capabilities') return { protocolVersion: 1, capabilities: ['s3AllowMissing', 's3ConditionalUpload', 's3ConditionalOutcomesV1'] };

    if (r.operation === 's3Read') return raw === undefined ? { key: r.key, missing: true } : { key: r.key, etag: '"read"', size: new TextEncoder().encode(raw).length, base64: btoa(String.fromCharCode(...new TextEncoder().encode(raw))), contentType: 'application/octet-stream' };

    if (r.operation !== 's3ConditionalUpload') throw new Error('unexpected operation');

    expect(r.contentType).toBe('application/octet-stream');
    expect('Accept-Encoding' in r).toBe(false);
    sent.push(r);
    raw = atob(r.base64);

    return malformed ?? { key: r.key, etag: '"write"', size: new TextEncoder().encode(raw).length };
  } }, scope));
  const issue = { version: 1 as const, provider: 'verified', authority: 'org', stableID: '1' };
  const workspace = { version: 1 as const, authority: 'store', repository: 'repo', namespace: 'ws-demo' };
  const intent = mapping.prepare(await mapping.observe(), 'link', issue, workspace)!;

  issue.stableID = 'changed'; workspace.namespace = 'changed'; scope.id = crypto.randomUUID(); scope.revision = crypto.randomUUID(); scope.prefix = 'changed/';
  expect((await mapping.execute(intent)).outcome).toBe('applied');
  expect(raw).toBe(intent.bytes);
  expect(sent[0]).toMatchObject({ id: original.id, revision: original.revision, key: 'owned/external-issue-mappings/v1/snapshot.json' });
  expect((await mapping.reconcile(intent)).outcome).toBe('latest-matching');
  raw = '\ufeff' + intent.bytes;
  expect((await mapping.reconcile(intent)).outcome).toBe('unknown');
  raw = JSON.stringify(JSON.parse(intent.bytes), null, 2);
  expect((await mapping.reconcile(intent)).outcome).toBe('unknown');
  const parsed = JSON.parse(intent.bytes);

  raw = JSON.stringify({ records: parsed.records, operation: parsed.operation, nonce: parsed.nonce, version: parsed.version });
  expect((await mapping.reconcile(intent)).outcome).toBe('unknown');
  parsed.records[0].links = [];
  raw = JSON.stringify(parsed);
  expect((await mapping.reconcile(intent)).outcome).toBe('unknown');

  for (const receipt of [{}, { key: mapping.adapter.key, etag: 'W/"weak"', size: intent.bytes.length }, { key: 'wrong', etag: '"ok"', size: intent.bytes.length }, { key: mapping.adapter.key, etag: '"ok"', size: 0 }]) {
    malformed = receipt;
    expect((await mapping.execute(intent)).outcome).toBe('uncertain');
  }
});
