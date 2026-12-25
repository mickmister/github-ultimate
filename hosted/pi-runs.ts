import { z } from 'zod';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { PiBridge } from './pi-transport';
import type { DefaultWorkspaceStore, PiRuns, RunRow, RunDetail, RunChanges } from './pi-runs-contract';
import type { PublicS3Connection, S3Listing, S3Object } from '../src/s3-protocol';
import type { HostedConnection } from '../src/hosted-protocol';
import { WorkspaceReader } from './workspaces';
import { ReviewReader, validateReviewSave } from './reviews';
import { parseReviewArtifact, type ReviewReceipt } from '../src/review-protocol';
import type { HydratedPageStorage } from '../src/page-storage';
import type { ActionRun, ActionJob } from '../src/actions-protocol';

const settingKey = 'pi-web:default-workspace-store:v1';
const storeSchema = z.object({ connectionId: z.string().uuid(), installationId: z.number().int().positive(), repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/), evidenceId: z.string().uuid(), root: z.string().min(1).max(1024) }).strict();
const bindingSchema = z.object({ workspace: z.string().regex(/^[\w-]+$/), workspace_ref: z.string().regex(/^ws-[a-f0-9]{32}$/), process: z.string().regex(/^[\w-]+$/), thread: z.string().optional(), bead: z.string().optional() }).passthrough();
const changesSchema = z.object({ repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/), base: z.string().regex(/^[a-f0-9]{40}$/), candidate: z.string().regex(/^[a-f0-9]{40}$/), fileCount: z.number().int().nonnegative(), additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative(), commitCount: z.number().int().nonnegative().optional(), reference: z.string().optional(),
  files: z.array(z.object({ path: z.string().max(4000), status: z.string().max(100), binary: z.boolean(), additions: z.number().int().nonnegative(), deletions: z.number().int().nonnegative() })).max(2000).optional(), filesPartial: z.boolean().optional(), patch: z.string().max(2_500_000).optional(), patchUnavailable: z.string().optional() }).passthrough();
const rowSchema = z.object({ schemaVersion: z.literal(1), binding: bindingSchema, executionId: z.string().regex(/^\d+-\d+$/), repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/), reference: z.string().regex(/^development\/[a-f0-9]{64}$/), createdAt: z.string().datetime(),
  task: z.string().max(500).optional(), changes: changesSchema.optional(), progress: z.object({ status: z.string().optional(), cycle: z.number().int().nonnegative().optional(), currentStep: z.string().optional(), nextStep: z.string().optional(), candidate: z.string().optional() }).optional(), result: z.object({ status: z.string().optional(), delivery: z.object({ status: z.string(), url: z.string().optional() }).passthrough().optional(), analysis: z.string().optional(), reviewUrl: z.string().optional(), reviewRequestId: z.string().optional() }).optional() }).passthrough();
const object = z.record(z.string(), z.unknown());

export class BrowserRuns implements PiRuns {
  constructor(private send: PiBridge, private preferences: () => Promise<HydratedPageStorage>) {}
  private async configured() {
    const settings = await this.preferences(), raw = settings.getItem(settingKey);

    if (!raw) throw Error('Set the default workspace store in Settings → Runs.');

    const store = storeSchema.parse(JSON.parse(raw));
    const connections = await this.send<HostedConnection[]>({ operation: 'connections' });

    if (!connections.some(c => c.id === store.connectionId && c.installation?.id === store.installationId)) throw Error('The default workspace store connection is unavailable. Update Settings → Runs.');

    const evidence = (await this.send<PublicS3Connection[]>({ operation: 's3Connections' })).find(c => c.id === store.evidenceId && c.allowRead);

    if (!evidence || !store.root.startsWith(evidence.prefix)) throw Error('Default workflow evidence grant is unavailable. Update Settings → Runs.');

    return { store, evidence };
  }
  async setup() {
    const [connections, evidence, preferences] = await Promise.all([this.send<HostedConnection[]>({ operation: 'connections' }), this.send<PublicS3Connection[]>({ operation: 's3Connections' }), this.preferences()]);
    const raw = preferences.getItem(settingKey);

    if (raw) return { current: storeSchema.parse(JSON.parse(raw)), connections, evidence: evidence.filter(c => c.allowRead) };

    const navigation = await this.send<{ connectionId: string; installationId: number; repository: string } | null>({ operation: 'loadNavigation' });
    const readable = evidence.filter(c => c.allowRead);

    if (navigation && readable.length === 1) {
      const current = { connectionId: navigation.connectionId, installationId: navigation.installationId, repository: navigation.repository, evidenceId: readable[0].id, root: `${readable[0].prefix}qrspi-hosted/` };

      await this.configure(current);

      return { current, connections, evidence: readable };
    }

    return { connections, evidence: readable, suggestedRepository: navigation?.repository };
  }
  async configure(input: DefaultWorkspaceStore) {
    const value = storeSchema.parse(input);

    if (!value.root.endsWith('/') || value.root.includes('..') || value.root.startsWith('/') || /[\\\0]/.test(value.root)) throw Error('Use a prefix-relative workflow root ending in /.');

    const connections = await this.send<HostedConnection[]>({ operation: 'connections' });

    if (!connections.some(c => c.id === value.connectionId && c.installation?.id === value.installationId)) throw Error('Choose an authorized workspace connection.');

    const repos = await this.send<{ full_name: string }[]>({ operation: 'repositories', id: value.connectionId });

    if (!repos.some(r => r.full_name.toLowerCase() === value.repository.toLowerCase())) throw Error('Workspace store repository is not available.');

    const evidence = (await this.send<PublicS3Connection[]>({ operation: 's3Connections' })).find(c => c.id === value.evidenceId && c.allowRead);

    if (!evidence || !value.root.startsWith(evidence.prefix)) throw Error('Workflow root must be within a read-enabled S3 connection prefix.');

    const settings = await this.preferences();

    settings.setItem(settingKey, JSON.stringify(value)); await settings.flush();
  }
  private reader(store: DefaultWorkspaceStore, workspace?: string) { return new WorkspaceReader(this.send, store.connectionId, store.repository, store.installationId, workspace); }
  private async json(connection: PublicS3Connection, key: string, optional = false) {
    if (!key.startsWith(connection.prefix)) throw Error('Workflow data is outside the configured grant.');

    const result = await this.send<S3Object | { key: string; missing: true }>({ operation: 's3Read', id: connection.id, revision: connection.revision, key, ...(optional ? { allowMissing: true } : {}) });

    if ('missing' in result) { if (optional && result.key === key) return undefined;

      throw Error('Workflow record missing.'); }

    if (result.key !== key || result.size > 3_000_000 || result.base64.length > 4_000_000) throw Error('Workflow record exceeds its read bound.');

    const bytes = Uint8Array.from(atob(result.base64), c => c.charCodeAt(0));

    if (bytes.length !== result.size) throw Error('Workflow object size mismatch.');

    return object.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  }
  async list(workspace?: { repository: string; workspace: string }) {
    await this.setup(); const { store, evidence } = await this.configured();

    if (workspace && workspace.repository.toLowerCase() !== store.repository.toLowerCase()) throw Error('This workspace is outside the default workspace store.');

    const available = (await this.reader(store).discover()).filter(w => w.documents).map(w => w.name);

    if (workspace && !available.includes(workspace.workspace)) throw Error('The workspace is unavailable.');

    const prefix = `${store.root}run-index/`, entries: { key: string; size: number }[] = [], tokens = new Set<string>(); let continuationToken: string | undefined;

    do {
      const page: S3Listing = await this.send({ operation: 's3List', id: evidence.id, revision: evidence.revision, prefix, continuationToken });

      for (const item of page.objects) if (item.key.startsWith(prefix) && /^ws-[a-f0-9]{32}\/\d+-\d+\.json$/.test(item.key.slice(prefix.length))) entries.push(item);
      continuationToken = page.continuationToken;

      if (continuationToken && tokens.has(continuationToken)) throw Error('Storage repeated a run inventory page. Retry refreshing.');

      if (continuationToken) tokens.add(continuationToken);

      if (entries.length > 1000) throw Error('Run inventory exceeds 1,000 entries. A paginated workspace index is required; history was not silently truncated.');
    } while (continuationToken);

    const rows: RunRow[] = [], notices: string[] = [];

    // Only compact index records are read here, never transcripts or per-role evidence.
    for (const entry of entries) {
      if (entry.size > 16000) throw Error('Run index entry exceeds 16 KB.');

      const raw = await this.json(evidence, entry.key), parsed = rowSchema.parse(raw);
      // Binding digest is over the original JSON property order, not a Zod projection.
      const row = { ...parsed, binding: raw!.binding } as RunRow;
      const hash = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(row.binding))));

      if (row.reference !== `development/${hash}` || !entry.key.endsWith(`/${row.binding.workspace_ref}/${row.executionId}.json`)) throw Error('Run index binding mismatch.');

      if (available.includes(row.binding.workspace) && (!workspace || row.binding.workspace === workspace.workspace)) rows.push(row);
    }

    if (!entries.length) notices.push('No indexed executions. Existing development records need the run-index backfill; this is not proof that no workflows ran.');

    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.executionId.localeCompare(a.executionId));

    return { rows, workspaces: available, notices };
  }
  private async open(row: RunRow) {
    rowSchema.parse(row); const { store, evidence } = await this.configured();

    if (!(await this.reader(store).discover()).some(w => w.name === row.binding.workspace && w.documents)) throw Error('Run workspace is unavailable.');

    const read = (suffix: string) => this.json(evidence, `${store.root}${row.reference}/${suffix}`, true);
    const identity = await read('identity.json');

    if (!identity || identity.executionId !== row.executionId || JSON.stringify(identity.binding) !== JSON.stringify(row.binding) || row.reference !== `development/${bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(identity.binding))))}`) throw Error('Execution identity mismatch.');

    return { store, evidence, read, identity };
  }
  async detail(row: RunRow): Promise<RunDetail> {
    const { read, identity } = await this.open(row);
    // Native Pi has two bounded transfer slots, shared with the live chat.
    const resolved = await read('source-vector.json'), progress = await read('progress.json'), result = await read('result.json'), analysis = await read('analysis/result.json');
    const notices: string[] = []; let changes: RunChanges | undefined;
    const cycle = Number(progress?.cycle ?? 0);

    if (Number.isSafeInteger(cycle) && cycle > 0 && cycle <= 100) { const raw = await read(`cycles/${cycle}/changes.json`);

      if (raw) changes = changesSchema.parse(raw); }

    if (progress && (progress.executionId !== row.executionId || JSON.stringify(progress.binding) !== JSON.stringify(row.binding))) throw Error('Progress execution binding mismatch.');

    if (result && result.executionId !== row.executionId) throw Error('Result execution binding mismatch.');

    if (analysis?.resultContract && object.parse(analysis.resultContract).executionId !== row.executionId) throw Error('Analysis execution binding mismatch.');

    if (changes && changes.candidate !== progress?.candidate) throw Error('Change summary candidate mismatch.');

    let metadata: ActionRun | undefined, jobs: ActionJob[] | undefined;

    try {
      const connections = await this.send<HostedConnection[]>({ operation: 'connections' });
      const choices = [];

      for (const connection of connections) {
        if (!connection.installation) continue;

        const repos = await this.send<{ full_name: string }[]>({ operation: 'repositories', id: connection.id });

        if (repos.some(r => r.full_name.toLowerCase() === row.repository.toLowerCase())) choices.push(connection);
      }

      if (choices.length !== 1) throw Error('Select one authorized Actions connection for this repository.');

      const [run, attempt] = row.executionId.split('-').map(Number), connection = choices[0];
      const request = { operation: 'actionsRead' as const, id: connection.id, installationId: connection.installation!.id, repository: row.repository, run, attempt, page: 1 };

      metadata = await this.send({ ...request, kind: 'run' });
      const found = await this.send<{ jobs: ActionJob[]; total_count: number }>({ ...request, kind: 'jobs' });

      jobs = found.jobs;

      if (jobs.length < found.total_count) notices.push('Job list is partial (first 100 jobs).');
    } catch (error) { notices.push(error instanceof Error ? error.message : 'Actions metadata unavailable.'); }

    if (!changes && progress?.candidate && resolved?.request) {
      const request = object.parse(resolved.request), members = z.array(z.object({ path: z.string(), repository: z.string(), commit: z.string() }).passthrough()).parse(resolved.members);
      const member = members.find(m => m.path === request.member);

      if (member && typeof request.baseCommit === 'string' && typeof progress.candidate === 'string') {
        try {
          const { ciReader } = await import('./ci-status'); const connection = await ciReader(this.send).connectionFor(member.repository);

          changes = await this.send({ operation: 'sourceCompare', id: connection.id, installationId: connection.installation!.id, repository: member.repository, base: request.baseCommit, candidate: progress.candidate });
        } catch { notices.push('Change statistics unavailable: the exact base/candidate comparison could not be read.'); }
      }
    }

    if (analysis?.resultContract) {
      const contract = object.parse(analysis.resultContract);

      row = { ...row, result: { ...row.result, analysis: typeof contract.analysis === 'string' ? contract.analysis : undefined } };
    }

    return { row, inputs: identity.request ? object.parse(identity.request) : {}, resolved, progress, result, analysis, changes, metadata, jobs, notices };
  }
  async review(link: string) {
    const { review, reader } = await this.openReview(link);
    const documents: { title: string; text: string }[] = [], forms: { title: string; text: string }[] = [];

    for (const member of review.request.members) {
      if (member.kind === 'document') documents.push({ title: member.label, text: await reader.read(member.target) });
      else if (member.kind === 'form') forms.push({ title: member.label, text: await reader.read(member.dsl) });
    }

    return { title: review.request.title, documents, forms };
  }
  private async openReview(link: string) {
    const url = new URL(link), { store } = await this.configured();
    const route = /^\/reviews\/([\w-]+)\?(.*)$/.exec(url.hash.slice(1));

    if (!route) throw Error('Review link must identify an exact review request.');

    const params = new URLSearchParams(route[2]), workspace = params.get('workspace');

    if (params.get('repository')?.toLowerCase() !== store.repository.toLowerCase() || !workspace) throw Error('Review is outside the default store.');

    const reader = new ReviewReader(this.reader(store, workspace), workspace);
    const review = await reader.open({ resource: `review-requests/${route[1]}/request.json`, version_kind: 'git-blob', version: params.get('version')!, snapshot: params.get('snapshot')! });

    return { reader, review, store };
  }
  async respond(link: string, comment: string, acknowledge: boolean) {
    const { reader, review, store } = await this.openReview(link);

    if (review.request.members.some(member => member.kind === 'form')) throw Error('This request contains forms. Form responses are not yet supported in Pi Web.');

    if (!acknowledge && !comment.trim()) throw Error('Enter feedback or acknowledge the review.');

    if (comment.length > 3000) throw Error('Feedback exceeds 3,000 characters.');

    const connection = (await this.send<HostedConnection[]>({ operation: 'connections' })).find(c => c.id === store.connectionId);

    if (!connection?.user) throw Error('Sign in to the default workspace store.');

    const id = bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([review.pin, connection.user.id, comment, acknowledge]))));
    const value = parseReviewArtifact(JSON.stringify({ schema_version: 1, transport: 'workspace-resources', kind: 'review-response', id: `response-${id}`, request: { id: review.request.request_id, version: review.pin.version, snapshot: review.pin.snapshot },
      reviewer: `github:${connection.user.id}`, intent: acknowledge ? 'acknowledgement' : 'feedback', forms: [], progress: acknowledge ? review.request.members.map(member => member.id) : [], comments: comment.trim() ? [{ id: `comment-${id}`, member_id: review.request.members[0].id, text: comment }] : [] }));

    await validateReviewSave(reader, value);
    // Content-derived stable identity makes retry/reload of the same answer idempotent.
    const receipt = await this.send<ReviewReceipt>({ operation: 'reviewWrite', id: store.connectionId, installationId: store.installationId, repository: store.repository, workspace: review.request.workspace, text: JSON.stringify(value), expected: null });

    return `Response saved.${receipt.dispatch ? ` Follow-up: ${receipt.dispatch.state}. ${receipt.dispatch.message ?? ''}` : ''}`;
  }
  async evidence(row: RunRow, kind: 'spans' | 'chunks', token?: string) {
    const { store, evidence } = await this.open(row);
    const prefix = `${store.root}${row.reference}/evidence/${kind}/`;
    const listing = await this.send<S3Listing>({ operation: 's3List', id: evidence.id, revision: evidence.revision, prefix, continuationToken: token });
    const rows: Record<string, unknown>[] = [];

    // A local offset over one immutable list page prevents thousands of GETs.
    for (const item of listing.objects.slice(0, 20)) {
      if (!item.key.startsWith(prefix) || item.size > 256000) throw Error('Evidence record exceeds its read bound.');

      const value = await this.json(evidence, item.key);

      if (value) rows.push(value);
    }

    return { rows, next: listing.objects.length > 20 ? undefined : listing.continuationToken, notice: listing.objects.length > 20 ? `Sampled the first 20 of ${listing.objects.length} listed records; this is not complete execution evidence.` : undefined };
  }
}
