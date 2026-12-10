import type { CanonicalWorkflowModel } from './CanonicalWorkflow.hooks';
export function CanonicalWorkflow({ model: m }: { model: CanonicalWorkflowModel }) {
  return <details><summary>Run development workflow</summary>
    <form onSubmit={event => { event.preventDefault(); void m.invoke('workflow_run'); }}>
      <label>Configured workspace<input required value={m.workspace} disabled={!!m.pending || m.busy} onChange={e => m.setWorkspace(e.target.value)} /></label>
      <label>Source member<input required value={m.member} disabled={!!m.pending || m.busy} onChange={e => m.setMember(e.target.value)} /></label>
      <label>Task<textarea required value={m.task} disabled={!!m.pending || m.busy} onChange={e => m.setTask(e.target.value)} /></label>
      <button disabled={m.busy} type="submit">{m.pending ? 'Retry same workflow' : 'Run workflow'}</button>
    </form>
    {m.pending && <p>Logical key: <code>{m.pending.key}</code></p>}
    {m.error && <p role="alert">{m.error}</p>}
    {m.pending?.receipt && <><button disabled={m.busy} onClick={() => void m.invoke('workflow_status')}>Refresh workflow status</button><button disabled={m.busy} onClick={() => void m.invoke('workflow_evidence')}>View workflow evidence</button><pre aria-label="Workflow receipt">{JSON.stringify(m.pending.receipt, null, 2)}</pre></>}
    {m.evidence !== undefined && <pre aria-label="Workflow evidence">{JSON.stringify(m.evidence, null, 2)}</pre>}
    {m.canBeginNew && <button onClick={m.beginNew}>Begin new task</button>}
    {m.history.map(item => <section key={item.key} aria-label="Previous workflow"><p>Previous logical key: <code>{item.key}</code></p><pre aria-label="Previous workflow intent">{JSON.stringify({ workspace: item.workspace, member: item.member, task: item.task }, null, 2)}</pre><pre aria-label="Previous workflow receipt">{JSON.stringify(item.receipt, null, 2)}</pre>{item.evidence !== undefined && <pre aria-label="Previous workflow evidence">{JSON.stringify(item.evidence, null, 2)}</pre>}</section>)}
  </details>;
}
