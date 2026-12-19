import { useEffect, useEffectEvent, useMemo } from 'react';
import { useRuns } from '../chat/Runs.hooks';
import type { PiRuns, RunChanges, RunDetail, RunRow, RunsSetup } from '../../../hosted/pi-runs-contract';
import type { ChatWorkflow } from '../../../hosted/pi-chat-contract';
import type { WorkflowNotice } from '../../../src/workflow-notifications';

// Deliberately invented, deterministic Storybook-only data. No runtime injection,
// network interception, credentials, dispatch or inference is installed here.
export const storyNow = Date.parse('2026-12-03T12:00:00Z');
export const runsWorkspace = { repository: 'example/workspace-store', workspace: 'navigation' };
export const reviewLink = `https://review.example/#/reviews/navigation-review?repository=example%2Fworkspace-store&workspace=navigation&version=${'d'.repeat(40)}&snapshot=${'e'.repeat(40)}`;
export const changes: RunChanges = {
  repository: 'example/product', base: 'a'.repeat(40), candidate: 'b'.repeat(40), fileCount: 3, additions: 42, deletions: 12, commitCount: 2,
  files: [
    { path: 'src/navigation.ts', status: 'M', binary: false, additions: 30, deletions: 10 },
    { path: 'tests/navigation.test.ts', status: 'A', binary: false, additions: 12, deletions: 0 },
    { path: 'src/obsolete.ts', status: 'D', binary: false, additions: 0, deletions: 2 },
  ],
  patch: 'diff --git a/src/navigation.ts b/src/navigation.ts\nindex 1234567..abcdef0 100644\n--- a/src/navigation.ts\n+++ b/src/navigation.ts\n@@ -1,2 +1,3 @@\n-export const section = "chat";\n+export const section = "agents";\n+export const sections = ["agents", "runs"];\n export const retainDraft = true;',
};
export function runRow(index = 0): RunRow {
  return { schemaVersion: 1, binding: { workspace: index === 1 ? 'payments' : 'navigation', workspace_ref: `ws-${String(index).padStart(32, '0')}`, thread: 'browser-work', process: `navigation-${index + 1}` },
    executionId: `${123 + index}-1`, repository: 'example/workflow-engine', reference: `development/${String(index).padStart(64, '0')}`, createdAt: new Date(storyNow - index * 60000).toISOString(),
    task: index === 1 ? 'Verify payment retries' : index > 3 ? `Navigation follow-up ${index + 1}` : ['Retain drafts while browsing Runs', '', 'Add keyboard navigation', 'Recover an interrupted candidate'][index],
    changes: index === 0 ? undefined : changes, progress: { status: index === 0 ? 'running' : index === 3 ? 'uncertain' : 'accepted', cycle: index === 0 ? 2 : 1, currentStep: index === 0 ? 'evaluate' : 'human-review', candidate: index === 0 ? undefined : changes.candidate },
    result: index === 0 ? { analysis: 'pending' } : { analysis: 'complete', delivery: { status: index === 3 ? 'blocked' : 'delivered' }, reviewUrl: reviewLink } };
}
export function runDetail(row: RunRow): RunDetail {
  return { row, inputs: { task: row.task, acceptanceCriteria: ['Keep the launching conversation and draft intact.', 'Review the exact base-to-candidate diff.'], reviewers: 3, maxCycles: 6, delivery: 'pull-request' },
    resolved: { members: [{ path: 'product', repository: changes.repository, commit: changes.base }], configuration: { recipe: 'web', source: 'workspace' } },
    progress: { ...row.progress, evaluations: ['reviewer-1', 'reviewer-2', 'reviewer-3', 'tester'].map(role => ({ role, candidate: changes.candidate, approval: 'approve' })) },
    changes, result: { status: 'accepted', delivery: { status: 'delivered', candidate: changes.candidate, baseCommit: changes.base }, reportUrl: reviewLink },
    analysis: { state: 'complete', findings: ['Draft and workspace identity were retained.'], reportUrl: reviewLink },
    metadata: { id: 125, run_attempt: 1, name: 'Development', display_title: 'Navigation candidate', created_at: new Date(storyNow - 120000).toISOString(), status: 'completed', conclusion: 'success', head_sha: 'c'.repeat(40), head_branch: 'main', html_url: 'https://github.com/example/workflow-engine/actions/runs/125' },
    jobs: [{ id: 17, name: 'Development', status: 'completed', conclusion: 'success', started_at: new Date(storyNow - 120000).toISOString(), completed_at: new Date(storyNow - 1000).toISOString(), steps: [{ number: 1, name: 'Resolve source', status: 'completed', conclusion: 'success' }, { number: 2, name: 'Evaluate candidate', status: 'completed', conclusion: 'success' }] }], notices: [] };
}
export const runsSetup: RunsSetup = {
  current: { connectionId: '11111111-1111-4111-8111-111111111111', installationId: 7, repository: runsWorkspace.repository, evidenceId: '22222222-2222-4222-8222-222222222222', root: 'evidence/qrspi-hosted/' },
  connections: [{ id: '11111111-1111-4111-8111-111111111111', appId: 1, name: 'Workspace GitHub', user: { id: 1, login: 'storybook-reviewer' }, installation: { id: 7, account: 'example' } }],
  evidence: [{ id: '22222222-2222-4222-8222-222222222222', revision: '33333333-3333-4333-8333-333333333333', name: 'Private workflow evidence', endpoint: 'https://s3.example', bucket: 'workflow-evidence', prefix: 'evidence/', region: 'auto', addressing: 'path', allowRead: true, allowUpload: false, allowOverwrite: false, hostedGrants: [] }],
};
export type RunScenario = 'global' | 'current-chat' | 'current-workspace' | 'filtered' | 'search' | 'active' | 'recent' | 'pagination' | 'empty' | 'empty-chat' | 'loading' | 'refreshing' | 'unconfigured' | 'denied' | 'overflow' | 'partial-index'
  | 'detail' | 'detail-active' | 'detail-blocked' | 'detail-uncertain' | 'detail-no-inputs' | 'detail-no-changes' | 'detail-zero' | 'detail-binary' | 'detail-rename' | 'detail-large' | 'detail-partial' | 'detail-jobs-partial' | 'detail-evidence' | 'detail-evidence-empty' | 'detail-evidence-error'
  | 'review' | 'review-multiple' | 'review-forms' | 'review-saving' | 'review-saved' | 'review-failure' | 'settings' | 'settings-unconfigured' | 'settings-no-grants' | 'settings-revoked' | 'settings-invalid';

function fixture(scenario: RunScenario) {
  const rows = Array.from({ length: scenario === 'pagination' ? 45 : 4 }, (_, i) => runRow(i));
  const detail = runDetail(rows[2]);
  const setup = structuredClone(runsSetup);
  if (scenario === 'unconfigured' || scenario === 'settings-unconfigured') delete setup.current;
  if (scenario === 'settings-no-grants') { delete setup.current; setup.connections = []; setup.evidence = []; }
  if (scenario === 'settings-revoked') { setup.connections = []; setup.evidence = []; }
  if (scenario === 'detail-active') { detail.row = rows[0]; detail.progress = { status: 'running', cycle: 2, currentStep: 'evaluate', nextStep: 'collect-evaluations' }; detail.result = undefined; detail.analysis = { state: 'pending' }; detail.changes = undefined; detail.jobs![0].status = 'in_progress'; detail.jobs![0].conclusion = null; detail.jobs![0].completed_at = null; detail.jobs![0].steps![1].status = 'in_progress'; detail.jobs![0].steps![1].conclusion = null; detail.metadata = { ...detail.metadata!, id: 123, status: 'in_progress', conclusion: null }; }
  if (scenario === 'detail-blocked' || scenario === 'detail-uncertain') { detail.result = { status: scenario === 'detail-blocked' ? 'accepted' : 'uncertain', delivery: { status: 'blocked', reason: 'Configured branch moved; candidate retained.' } }; detail.analysis = { state: scenario === 'detail-uncertain' ? 'failed' : 'running' }; detail.metadata = { ...detail.metadata!, status: 'completed', conclusion: 'failure' }; }
  if (scenario === 'detail-no-inputs') { detail.inputs = {}; delete detail.row.task; detail.notices.push('Original inputs were not retained for this historical execution.'); }
  if (scenario === 'detail-no-changes') { detail.changes = undefined; detail.row = { ...detail.row, changes: undefined }; }
  if (scenario === 'detail-zero') detail.changes = { ...changes, fileCount: 0, additions: 0, deletions: 0, commitCount: 0, files: [], patch: '', candidate: changes.base };
  if (scenario === 'detail-binary') detail.changes = { ...changes, fileCount: 1, additions: 0, deletions: 0, files: [{ path: 'assets/diagram.png', status: 'M', binary: true, additions: 0, deletions: 0 }], patch: undefined, patchUnavailable: 'Binary files have no text patch.' };
  if (scenario === 'detail-rename') detail.changes = { ...changes, fileCount: 2, additions: 12, deletions: 12, files: [{ path: 'old name.ts', status: 'D', binary: false, additions: 0, deletions: 12 }, { path: '新しい名前.ts', status: 'A', binary: false, additions: 12, deletions: 0 }] };
  if (scenario === 'detail-large') detail.changes = { ...changes, patch: undefined, patchUnavailable: 'Patch exceeds 2 MB; inspect the pinned commits.' };
  if (scenario === 'detail-partial') detail.changes = { ...changes, fileCount: 300, filesPartial: true, patchUnavailable: 'Some file patches were omitted by GitHub.' };
  if (scenario === 'detail-jobs-partial') { detail.jobs = undefined; detail.metadata = undefined; detail.notices.push('Actions metadata unavailable. Last retained execution evidence is shown.', 'Job list is partial (first 100 jobs).'); }
  let configured = Boolean(setup.current);
  const service: PiRuns = {
    async setup() { if (scenario === 'loading') return new Promise(() => {}); return setup; },
    async configure(value) { if (!value.repository.includes('/') || !value.root.endsWith('/')) throw Error('Use an owner/repository and a prefix ending in /.'); setup.current = value; configured = true; },
    async list(workspace) {
      if (scenario === 'denied' || scenario === 'settings-revoked') throw Error('The default workspace store connection is unavailable. Update Settings → Runs.');
      if (scenario === 'overflow') throw Error('Run inventory exceeds 1,000 entries. A paginated workspace index is required; history was not silently truncated.');
      return { rows: !configured || scenario === 'empty' || scenario === 'empty-chat' ? [] : rows.filter(row => !workspace || row.binding.workspace === workspace.workspace), workspaces: ['navigation', 'payments'], notices: scenario === 'partial-index' ? ['No indexed executions for one source. Existing development records need the run-index backfill; this is not proof that no workflows ran.'] : [] };
    },
    async detail(row) { return scenario.startsWith('detail') ? detail : runDetail(row); },
    async review() { return { title: 'Review the retained navigation candidate', documents: [{ title: 'Delivery report', text: '# Candidate delivery\n\n**3 files · +42 / −12 · 2 commits**\n\nThe exact candidate keeps drafts intact while browsing Runs.\n\n- Source checks passed.\n- Three reviewers and the tester approved the pinned candidate.\n\nThese are invented Storybook observations, not a live workflow.' }, ...(scenario === 'review-multiple' ? [{ title: 'Semantic exit interview', text: '## Findings\n\nSource and chat identity were retained. Billing and unavailable provider spans are not inferred.' }] : [])], forms: scenario === 'review-forms' ? [{ title: 'Follow-up choices', text: '{"format":"standard","id":"follow_up","questions":[]}' }] : [] }; },
    async respond(_url, comment, acknowledge) { if (scenario === 'review-failure') throw Error('Response not saved. Connection unavailable; your feedback is still here.'); if (!comment.trim() && !acknowledge) throw Error('Enter feedback or acknowledge the review.'); return 'Response saved. No agent inference was started.'; },
    async evidence(_row, kind) { if (scenario === 'detail-evidence-error') throw Error('Evidence grant unavailable. Last detail and diff are retained.'); return { rows: scenario === 'detail-evidence-empty' ? [] : kind === 'spans' ? [{ name: 'workspace.operation', startTimeUnixNano: '1000000000', endTimeUnixNano: '1250000000', status: { code: 1 } }] : [{ sequence: 1, role: 'tester', event: 'result-recorded', candidate: changes.candidate }], notice: scenario === 'detail-evidence-empty' ? 'No evidence records retained.' : 'Sampled the first 20 of 42 listed records; this is not complete execution evidence.' }; },
  };
  return { service, rows, detail };
}

export function workflow(state: 'running' | 'dispatched' | 'delivered' | 'complete' | 'failed' | 'cancelled' | 'missing' = 'complete', attempt = 1, runId = 125): ChatWorkflow {
  const execution = { executionReference: `44444444-4444-4444-8444-${String(runId * 100 + attempt).padStart(12, '0')}`, digest: 'f'.repeat(64), workspace: 'navigation', thread: 'browser-work', process: `navigation-${runId - 122}`, engineCommit: 'c'.repeat(40), userId: 1, installationId: 7, attemptedAt: new Date(storyNow - 120000).toISOString(), state: 'dispatched' as const, runId, connectionId: runsSetup.current!.connectionId, storageRepository: runsWorkspace.repository };
  if (state === 'dispatched' || state === 'missing') return { execution };
  const completed = ['complete', 'failed', 'cancelled'].includes(state), delivered = state === 'complete' || state === 'delivered';
  return { execution, observedAt: new Date(storyNow - 1000).toISOString(), observation: { ...execution, attempt, executionState: completed ? 'completed' : 'in_progress', conclusion: completed ? state === 'complete' ? 'success' : state === 'cancelled' ? 'cancelled' : 'failure' : null,
    runUrl: `https://github.com/example/workflow-engine/actions/runs/${runId}`, startedAt: execution.attemptedAt,
    progress: { schemaVersion: 1, workspace: execution.workspace, thread: execution.thread, process: execution.process, executionId: `${runId}-${attempt}`, updatedAt: new Date(storyNow - 1000).toISOString(), currentStep: completed ? 'human-review' : delivered ? 'analysis' : 'evaluate', nextStep: delivered ? 'human-review' : 'collect-evaluations', cycle: 2, maxCycles: 6, roles: ['reviewer-1', 'reviewer-2', 'reviewer-3', 'tester'].map(role => ({ role, status: completed ? 'completed' as const : 'running' as const })), delivery: delivered ? 'delivered' : completed ? 'blocked' : 'pending', analysis: completed ? state === 'complete' ? 'complete' : 'failed' : 'running', ...(delivered ? { reviewUrl: reviewLink } : {}) },
    jobs: [{ id: 17, name: 'Development', status: completed ? 'completed' : 'in_progress', conclusion: completed ? state === 'complete' ? 'success' : 'failure' : null, started_at: execution.attemptedAt, completed_at: completed ? new Date(storyNow - 1000).toISOString() : null, steps: [{ number: 1, name: 'Resolve source', status: 'completed', conclusion: 'success' }, { number: 2, name: 'Evaluate candidate', status: completed ? 'completed' : 'in_progress', conclusion: completed ? 'success' : null }] }],
    ...(delivered ? { review: { url: reviewLink, version: 'd'.repeat(40), snapshot: 'e'.repeat(40) }, result: { schemaVersion: 2 as const, workspace: execution.workspace, thread: execution.thread, process: execution.process, executionId: `${runId}-${attempt}`, status: 'accepted' as const, currentStep: 'delivered', nextStep: 'human-review', cycle: 2, candidate: changes.candidate, testsPassed: true, evaluations: ['reviewer-1', 'reviewer-2', 'reviewer-3', 'tester'].map(role => ({ role, candidate: changes.candidate, approval: 'approve' as const })), delivery: { status: 'delivered' as const, kind: 'pull-request' as const, repository: changes.repository, branch: 'refs/heads/navigation', candidate: changes.candidate, baseCommit: changes.base, commits: [changes.candidate, 'c'.repeat(40)], commitsPartial: false, url: 'https://github.com/example/product/pull/17', receipts: [] }, analysis: completed ? 'complete' as const : 'running' as const, reviewRequestId: 'navigation-review' } } : {}),
  } };
}
export function workflowNotices(value = workflow(), consumed = false): WorkflowNotice[] {
  const base = { executionReference: value.execution.executionReference, runId: value.execution.runId ?? 125, attempt: value.observation?.attempt ?? 1, createdAt: new Date(storyNow - 1000).toISOString(), consumed };
  return [{ ...base, id: 'finished', kind: 'finished', text: 'Workflow navigation-3 finished: success. Delivery: delivered.' }, { ...base, id: 'review', kind: 'review', text: 'Review request ready for workflow navigation-3. Next step: review the request.', reviewUrl: reviewLink }];
}

export function useStoryRuns(scenario: RunScenario = 'global', global = true) {
  const f = useMemo(() => fixture(scenario), [scenario]);
  const model = useRuns(runsWorkspace, scenario === 'empty-chat' ? [] : [workflow()], false, global, async () => f.service);
  const initialize = useEffectEvent(async () => {
    await model.load();
    if (scenario === 'current-workspace') model.setScope('workspace');
    if (scenario === 'filtered') model.setFilter('payments');
    if (scenario === 'search') model.setSearch('keyboard');
    if (scenario === 'active' || scenario === 'recent') model.setStatus(scenario);
    if (scenario.startsWith('detail')) await model.open(f.detail.row);
    if (scenario.startsWith('review')) await model.openReview(reviewLink);
  });
  useEffect(() => { void initialize(); }, [global]);
  return { ...model,
    busy: scenario === 'refreshing' || scenario === 'review-saving' ? true : model.busy,
    error: scenario === 'settings-invalid' ? 'Use a prefix-relative workflow root ending in /.' : scenario === 'review-failure' && !model.error ? 'Response not saved. Connection unavailable; your feedback is still here.' : model.error,
    responseNotice: scenario === 'review-saved' ? 'Response saved. No agent inference was started.' : model.responseNotice,
    evidence: model.evidence ?? (scenario === 'detail-evidence' ? { rows: [{ name: 'workspace.operation', durationMs: 250 }], notice: 'Sampled the first 20 of 42 listed records; this is not complete execution evidence.' } : scenario === 'detail-evidence-empty' ? { rows: [], notice: 'No evidence records retained.' } : undefined),
  };
}
