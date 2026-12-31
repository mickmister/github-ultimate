/** Opt-in selected-provider qualification. Node is a test client, never a service. */
import { fork } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { AwsClient } from 'aws4fetch';
import { S3Connections, type S3ConnectionRecord } from '../src/s3-connections';
import { s3BucketURL, type PublicS3Connection } from '../src/s3-protocol';
import { ExternalIssueMappings, MappingS3Adapter, type PreparedIntent, type Observation } from '../hosted/external-issue-mappings';
import { StorageOutcomeError } from '../src/storage-outcome-error';
import { S3ConditionalError } from '../src/connection-errors';

const env = process.env;
const config = { name: 'Owned mapping qualification', endpoint: env.AWS_ENDPOINT_URL_S3!, region: env.AWS_DEFAULT_REGION!, bucket: env.S3_CACHE_BUCKET!, addressing: env.S3_CACHE_PATH_STYLE === 'false' ? 'virtual' as const : 'path' as const, prefix: env.MAPPING_QUALIFICATION_PREFIX!, accessKeyId: env.AWS_ACCESS_KEY_ID!, secretAccessKey: env.AWS_SECRET_ACCESS_KEY!, allowRead: true, allowUpload: true, allowOverwrite: true };
const issue = (n: number) => ({ version: 1 as const, provider: 'qualification', authority: 'verified-fixture-org', stableID: String(n) });
const workspace = { version: 1 as const, authority: 'qualification-storage', repository: 'owned-repository', namespace: 'shared' };

function assert(ok: unknown, label: string): asserts ok { if (!ok) throw new Error(label); }

const budget = { requests: 80, responseBytes: 8 * 1048576, requestBytes: 8 * 1048576, milliseconds: 120000, workers: 3 };

function shape(r: Request, response: Response) {
  const etag = response.headers.get('etag');
  const encoding = response.headers.get('content-encoding');
  const type = response.headers.get('content-type')?.split(';')[0];

  return { method: r.method, status: response.status, etag: { present: etag !== null, length: etag?.length ?? 0, weak: etag?.startsWith('W/') ?? false, quoted: etag?.startsWith('"') && etag.endsWith('"'), weakQuoted: etag?.startsWith('W/"') && etag.endsWith('"') }, encoding: !encoding ? 'absent' : ['gzip', 'br', 'deflate'].includes(encoding) ? encoding : 'other', type: ['application/json', 'application/octet-stream'].includes(type ?? '') ? type : 'other' };
}

async function measuredBody(response: Response, remaining: number) {
  let length = 0;
  const reader = response.body?.getReader();

  if (!reader) return 0;

  try { for (;;) { const chunk = await reader.read();

 if (chunk.done) break;

 length += chunk.value.length;

 if (length > remaining) throw new Error('Qualification response byte budget'); } }
  finally { await reader.cancel(); }

  return length;
}

if (env.MAPPING_QUALIFICATION_WORKER) {
  const records = new Map<string, S3ConnectionRecord>();
  const metrics = { requests: 0, responseBytes: 0, requestBytes: 0 };
  const shapes: ReturnType<typeof shape>[] = [];
  const started = Date.now();
  const broker = new S3Connections({ async all() { return [...records.values()]; }, async get(id) { return records.get(id); }, async put(r) { records.set(r.id, r); }, async remove(id) { records.delete(id); } }, async input => {
    if (Date.now() - started > budget.milliseconds || metrics.requests >= 24) throw new Error('Qualification worker budget');

    metrics.requests++;
    const request = input as Request;

    if (request.method === 'PUT') metrics.requestBytes += (await request.clone().arrayBuffer()).byteLength;

    if (metrics.requestBytes > 2 * 1048576) throw new Error('Qualification request byte budget');

    const response = await fetch(request, { signal: AbortSignal.timeout(20000) });

    shapes.push(shape(request, response));
    metrics.responseBytes += await measuredBody(response.clone(), 2 * 1048576 - metrics.responseBytes);

    if (metrics.requestBytes > 2 * 1048576) throw new Error('Qualification request byte budget');

    return response;
  }, async () => true);
  const connection = await broker.handle({ operation: 'add', ...config }) as PublicS3Connection;
  const url = 'https://qualification.example/mappings/';

  await broker.handle({ operation: 'grantOrigin', id: connection.id, origin: 'https://qualification.example', subpath: '/mappings/' });
  const mapping = new ExternalIssueMappings(new MappingS3Adapter({ supports: () => true, async request(r) {
    try { return await broker.handleHosted(url, r); }
    catch (e) { if (e instanceof S3ConditionalError) throw new StorageOutcomeError(e.outcome, e.message);

 throw e; }
  } }, connection));
  let observation: Observation;
  const intents = new Map<string, PreparedIntent>();

  process.on('message', async (message: { id: number; method: string; n?: number; action?: 'link' | 'unlink'; name?: string }) => {
    try {
      let result: unknown;

      if (message.method === 'metrics') result = { metrics, shapes };
      else if (message.method === 'observe') { observation = await mapping.observe(); result = observation; }
      else if (message.method === 'prepare') { const i = mapping.prepare(observation, message.action!, issue(message.n!), workspace);

 assert(i, 'Expected actual change'); intents.set(message.name!, i); result = { expected: i.expected, digest: i.digest, bytes: new TextEncoder().encode(i.bytes).length }; }
      else if (message.method === 'execute') {
        const intent = intents.get(message.name!)!;
        const outcome = await mapping.execute(intent);

        if (outcome.outcome === 'applied') {
          const readback = await mapping.reconcile(intent);

          assert(readback.outcome === 'latest-matching', 'Accepted exact payload readback');
          result = { ...outcome, readback: readback.outcome };
        } else result = outcome;
      }
      else if (message.method === 'reconcile') result = await mapping.reconcile(intents.get(message.name!)!);
      else if (message.method === 'batch') {
        const before = { ...metrics }, start = performance.now();

 observation = await mapping.observe();
        const forward = mapping.forward(observation, Array.from({ length: 50 }, (_, n) => issue(n + 1)));
        const reverse = mapping.reverse(observation, [workspace], 'all');

        result = { linkedIDs: reverse.issues.map(r => r.identity.stableID).sort(), forwardLinks: forward.reduce((n, r) => n + r.links.length, 0), selectors: 50, ms: performance.now() - start, requests: metrics.requests - before.requests, responseBytes: metrics.responseBytes - before.responseBytes, requestBytes: metrics.requestBytes - before.requestBytes };
      } else throw new Error('Unknown qualification command');

      process.send!({ id: message.id, result, metrics, shapes });
    } catch (e) { const issues = (e as { issues?: { code: string; path: unknown[] }[] }).issues;

 process.send!({ id: message.id, metrics, shapes, error: `Qualification worker ${message.method} failed: ${issues ? JSON.stringify(issues.map(i => ({ code: i.code, path: i.path }))) : e instanceof Error && /^(Expected actual change|Unsupported|S3 |Mapping|Invalid)/.test(e.message) ? e.message.slice(0, 200) : 'provider details suppressed'}` }); }
  });
  process.send!({ ready: true });
} else {
  const prefix = `agentic/build-cache/v1/qualifications/task-0wr.15.15/${crypto.randomUUID()}/`;
  const marker = prefix + 'ownership.json', snapshot = prefix + 'external-issue-mappings/v1/snapshot.json';
  const started = Date.now();
  const parentMetrics = { requests: 0, responseBytes: 0, requestBytes: 0, cleanupDeletes: 0, cleanupHeads: 0 };
  const childMetrics = new Map<number, unknown>();
  const report: Record<string, unknown> = { budget, fixture: false, providerQualification: true, prefix, attemptedKeys: [marker, snapshot], createdKeys: [], checks: [], cleanup: false };
  const created = report.createdKeys as string[], checks = report.checks as string[];
  const signer = new AwsClient({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, service: 's3', region: config.region });
  const workers: ReturnType<typeof fork>[] = [];
  const watchdog = setTimeout(() => { for (const child of workers) child.kill('SIGTERM'); }, budget.milliseconds);
  const outcomesLog: { method: string; name?: unknown; result: unknown }[] = [];
  const base = s3BucketURL(config);

  async function request(key: string, method: string, body?: string) {
    assert(key === marker || key === snapshot, 'Cleanup/request ownership gate');
    assert(parentMetrics.requests < 8, 'Parent request budget');
    parentMetrics.requests++;

    if (method === 'DELETE') parentMetrics.cleanupDeletes++;

    if (method === 'HEAD') parentMetrics.cleanupHeads++;

    parentMetrics.requestBytes += body ? new TextEncoder().encode(body).length : 0;
    const url = new URL(base);

 url.pathname += key.split('/').map(encodeURIComponent).join('/');

    const response = await signer.fetch(url.toString(), { method, body, headers: body ? { 'If-None-Match': '*', 'Content-Type': 'application/json' } : {}, signal: AbortSignal.timeout(10000) });

    parentMetrics.responseBytes += await measuredBody(response.clone(), 1048576 - parentMetrics.responseBytes);

    return response;
  }

  async function client() {
    assert(workers.length < budget.workers, 'Worker count budget');
    const child = fork(new URL(import.meta.url), [], { env: { ...env, MAPPING_QUALIFICATION_WORKER: '1', MAPPING_QUALIFICATION_PREFIX: prefix }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });

 workers.push(child);
    await new Promise<void>((resolve, reject) => { const t = setTimeout(() => reject(new Error('Worker startup timeout')), 25000);

 child.once('message', () => { clearTimeout(t); resolve(); }); });
    let id = 0;

    return (method: string, args: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
      assert(Date.now() - started < budget.milliseconds, 'Total qualification time budget');
      const current = ++id;
      const t = setTimeout(() => { child.off('message', receive); reject(new Error('Worker command timeout')); }, 25000);

      const receive = (r: any) => { if (r.id !== current) return;

 clearTimeout(t); child.off('message', receive); childMetrics.set(child.pid!, { metrics: r.metrics, shapes: r.shapes });

 if (method === 'execute') outcomesLog.push({ method, name: args.name, result: r.result });

 r.error ? reject(new Error(r.error)) : resolve(r.result); };

      child.on('message', receive); child.send({ id: current, method, ...args });
    });
  }

  try {
    assert((await request(marker, 'PUT', JSON.stringify({ owner: 'task-0wr.15.15', prefix }))).ok, 'Ownership marker creation'); created.push(marker);
    const a = await client(), b = await client();
    const observations = await Promise.all([a('observe'), b('observe')]);

 assert(observations.every(o => o.absent), 'Both processes observed absent');
    await Promise.all([a('prepare', { n: 1, action: 'link', name: 'a' }), b('prepare', { n: 2, action: 'link', name: 'b' })]);
    const outcomes = await Promise.all([a('execute', { name: 'a' }), b('execute', { name: 'b' })]);

    assert(outcomes.filter(o => o.outcome === 'applied').length === 1 && outcomes.filter(o => o.outcome === 'conflict').length === 1, 'Conditional create exactly one winner'); created.push(snapshot); checks.push('separate-process absent barrier: one applied, one conflict');
    const loser = outcomes[0].outcome === 'conflict' ? a : b, loserN = outcomes[0].outcome === 'conflict' ? 1 : 2;

    await loser('observe'); await loser('prepare', { n: loserN, action: 'link', name: 'repair' }); assert((await loser('execute', { name: 'repair' })).outcome === 'applied', 'Explicit create repair');
    const equal = await Promise.all([a('observe'), b('observe')]);

 assert(equal[0].etag === equal[1].etag, 'Same response ETag barrier');
    await Promise.all([a('prepare', { n: 3, action: 'link', name: 'c' }), b('prepare', { n: 4, action: 'link', name: 'd' })]);
    const replace = await Promise.all([a('execute', { name: 'c' }), b('execute', { name: 'd' })]);

    assert(replace.filter(o => o.outcome === 'applied').length === 1 && replace.filter(o => o.outcome === 'conflict').length === 1, 'Conditional replacement one winner');
    const repair = replace[0].outcome === 'conflict' ? a : b, n = replace[0].outcome === 'conflict' ? 3 : 4;

    await repair('observe'); await repair('prepare', { n, action: 'link', name: 'repair2' }); assert((await repair('execute', { name: 'repair2' })).outcome === 'applied', 'Explicit replace repair'); checks.push('same-ETag replacement and explicit repair');
    await a('observe'); await a('prepare', { n: 1, action: 'unlink', name: 'unlink' }); assert((await a('execute', { name: 'unlink' })).outcome === 'applied', 'Unlink');
    await a('observe'); await a('prepare', { n: 1, action: 'link', name: 'relink' }); assert((await a('execute', { name: 'relink' })).outcome === 'applied', 'Relink'); assert((await a('execute', { name: 'unlink' })).outcome === 'conflict', 'Stale unlink ABA'); assert((await a('reconcile', { name: 'unlink' })).outcome === 'unknown', 'Superseded reconcile'); checks.push('unlink/relink ABA and superseded read-only reconcile');
    const fresh = await client(), batch = await fresh('batch');

 assert(batch.linkedIDs.join(',') === '1,2,3,4' && batch.forwardLinks === 4 && batch.requests === 1, 'Fresh coherent forward50/reverse read retains acknowledged intents');
    report.batch50 = batch; checks.push('fresh third process: coherent reverse and forward50, all acknowledged intents retained'); report.passed = true;
  } catch (e) { report.passed = false; report.failure = e instanceof Error ? e.message : 'Qualification failed'; }
  finally {
    clearTimeout(watchdog);
    await Promise.all(workers.map(child => new Promise<void>(resolve => { child.once('exit', () => resolve()); child.kill('SIGTERM');

 if (child.exitCode !== null) resolve(); })));

    // The marker's successful conditional create owns this exact UUID namespace; include attempted snapshot even on an uncertain write.
    if (created.includes(marker)) {
      for (const key of [snapshot, marker]) { const response = await request(key, 'DELETE');

 assert(response.ok || response.status === 404, 'Exact owned key cleanup'); }

      for (const key of [snapshot, marker]) assert((await request(key, 'HEAD')).status === 404, 'Exact owned key absent after cleanup');
      report.cleanup = true;
    }

    report.elapsedMs = Date.now() - started;
    report.parentMetrics = parentMetrics;
    report.executionOutcomes = outcomesLog;
    report.totals = [...childMetrics.values()].reduce((sum: { requests: number; requestBytes: number; responseBytes: number }, value) => {
      const m = (value as { metrics: typeof sum }).metrics;

      return { requests: sum.requests + m.requests, requestBytes: sum.requestBytes + m.requestBytes, responseBytes: sum.responseBytes + m.responseBytes };
    }, { requests: parentMetrics.requests, requestBytes: parentMetrics.requestBytes, responseBytes: parentMetrics.responseBytes });
    report.workers = [...childMetrics.values()];
    report.keyCounts = { attempted: 2, created: created.length, cleanupDeletes: parentMetrics.cleanupDeletes, cleanupAbsentChecks: parentMetrics.cleanupHeads };
    const directory = env.MAPPING_QUALIFICATION_RESULTS!;

 assert(directory, 'Evidence directory required'); await mkdir(directory, { recursive: true }); await writeFile(directory + '/live.json', JSON.stringify(report, null, 2));
  }

  console.log(JSON.stringify(report));

 if (!report.passed || !report.cleanup) process.exitCode = 1;
}
