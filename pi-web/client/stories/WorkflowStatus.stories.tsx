import type { Meta, StoryObj } from '@storybook/react-vite';
import { WorkflowStatus } from '../chat/WorkflowStatus.view';
import { RunsView } from '../chat/Runs.view';
import { changes, runRow, storyNow, useStoryRuns, workflow, workflowNotices } from './runs-fixture';

type State = 'dispatched' | 'running' | 'delivered' | 'complete' | 'failed' | 'cancelled' | 'missing' | 'offline' | 'stale' | 'revoked' | 'partial-jobs' | 'consumed' | 'rerun' | 'multiple' | 'ci-pending' | 'ci-failed' | 'ci-partial' | 'commits-partial' | 'no-summary';
function WorkflowStory({ state = 'complete', width }: { state?: State; width?: number }) {
  const runs = useStoryRuns();
  const item = workflow(['dispatched', 'running', 'delivered', 'complete', 'failed', 'cancelled', 'missing'].includes(state) ? state as Parameters<typeof workflow>[0] : state === 'stale' || state === 'offline' || state === 'revoked' || state === 'partial-jobs' ? 'running' : 'complete');
  if (state === 'stale') item.observedAt = new Date(storyNow - 120000).toISOString();
  if (state === 'revoked') item.error = 'Workflow status unavailable. Last observation retained; check the original connection and refresh.';
  if (state === 'partial-jobs' && item.observation) { item.observation.jobsPartial = true; item.observation.jobs = undefined; }
  if (state.startsWith('ci-') && item.observation) item.observation.sourceCi = { repository: changes.repository, sha: changes.candidate, ref: changes.candidate, checkedAt: new Date(storyNow - 1000).toISOString(), state: state === 'ci-failed' ? 'failure' : state === 'ci-pending' ? 'pending' : 'unknown', partial: state === 'ci-partial', checks: [{ id: 'build', name: 'Source build', state: state === 'ci-failed' ? 'failure' : 'pending', detail: state === 'ci-failed' ? 'failure' : 'in_progress' }], errors: state === 'ci-partial' ? ['Commit statuses unavailable.'] : [] };
  if (state === 'commits-partial' && item.observation?.result?.delivery?.status === 'delivered') item.observation.result.delivery.commitsPartial = true;
  const items = state === 'multiple' ? [item, workflow('running', 1, 126)] : state === 'rerun' ? [workflow('failed'), workflow('complete', 2)] : [item];
  const notices = ['running', 'dispatched', 'missing', 'stale', 'offline', 'revoked', 'partial-jobs'].includes(state) ? [] : workflowNotices(item, state === 'consumed');
  if (state === 'failed' || state === 'cancelled') { notices.splice(1); notices[0].text = `Workflow navigation-3 finished: ${state === 'cancelled' ? 'cancelled' : 'failure'}. Delivery: blocked.`; }
  return <div style={{ width: width ?? '100%', maxWidth: '100%', padding: 16 }}>
    {runs.detail || runs.review ? <RunsView model={runs} global /> : <WorkflowStatus model={{ workflows: items, now: storyNow, offline: state === 'offline', error: state === 'revoked' }} rows={state === 'no-summary' ? [] : [runRow(2), runRow(3)]} notices={notices} onChanges={runs.openExecution} onReview={runs.openReview} />}
  </div>;
}
const meta = { title: 'Pi Web/Workflows/Inline status', component: WorkflowStory, args: { state: 'complete' }, parameters: { docs: { description: { component: 'Application-authored workflow updates remain distinct from human/model messages. Read-only Storybook actions open pinned changes and reviews; consumed notifications remain visible, and no story starts inference.' } } } } satisfies Meta<typeof WorkflowStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Dispatched: Story = { args: { state: 'dispatched' } };
export const FourEvaluatorProgress: Story = { args: { state: 'running' } };
export const DeliveredAnalysisRunning: Story = { args: { state: 'delivered' } };
export const FinishedWithReviewNotice: Story = {};
export const FailedCandidateRetained: Story = { args: { state: 'failed' } };
export const Cancelled: Story = { args: { state: 'cancelled' } };
export const MissingObservation: Story = { args: { state: 'missing' } };
export const Offline: Story = { args: { state: 'offline' } };
export const StaleObservation: Story = { args: { state: 'stale' } };
export const AuthorizationRevoked: Story = { args: { state: 'revoked' } };
export const PartialJobs: Story = { args: { state: 'partial-jobs' } };
export const ConsumedHintRemainsVisible: Story = { args: { state: 'consumed' } };
export const SeparateRerunAttempts: Story = { args: { state: 'rerun' } };
export const MultipleLaunches: Story = { args: { state: 'multiple' } };
export const DeliveredCommitCiPending: Story = { args: { state: 'ci-pending' } };
export const DeliveredCommitCiFailed: Story = { args: { state: 'ci-failed' } };
export const DeliveredCommitCiPartial: Story = { args: { state: 'ci-partial' } };
export const PartialCommitList: Story = { args: { state: 'commits-partial' } };
export const MissingChangeSummary: Story = { args: { state: 'no-summary' } };
export const PhoneCompletionAndReview: Story = { args: { width: 390 } };
