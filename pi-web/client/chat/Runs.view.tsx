import type { RunsModel } from './Runs.hooks';
import type { RunChanges, RunRow } from '../../../hosted/pi-runs-contract';
import { runActive } from '../../../hosted/pi-runs-contract';
import { MarkdownBody } from '../components/MarkdownBody';
import './runs.css';

export function ChangeSummary({ changes }: { changes?: RunChanges }) {
  return <strong className="pi-run-changes">{changes ? `${changes.filesPartial ? 'At least ' : ''}${changes.fileCount} files · +${changes.additions} / −${changes.deletions}${changes.commitCount !== undefined ? ` · ${changes.commitCount} commits` : ''}` : 'Change summary not retained'}</strong>;
}
export function RunsSettings({ model: m }: { model: RunsModel }) {
  return <section className="pi-runs-settings" aria-label="Default workspace store"><h3>Runs · Default workspace store</h3>
    <button type="button" disabled={m.busy} onClick={() => void m.load()}>Load store settings</button>
    {m.setup && <form onSubmit={event => { event.preventDefault(); void m.saveConfig(); }}>
      <label>GitHub connection<select aria-label="Workspace store connection" value={m.config.connectionId ?? ''} onChange={event => { const connection = m.setup?.connections.find(c => c.id === event.target.value); m.setConfig({ ...m.config, connectionId: connection?.id, installationId: connection?.installation?.id }); }}><option value="">Choose connection</option>{m.setup.connections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Workspace store repository<input aria-label="Workspace store repository" value={m.config.repository ?? ''} placeholder="owner/workspace-storage" onChange={event => m.setConfig({ ...m.config, repository: event.target.value })} /></label>
      <label>Workflow evidence connection<select aria-label="Workflow evidence connection" value={m.config.evidenceId ?? ''} onChange={event => { const evidence = m.setup?.evidence.find(c => c.id === event.target.value); m.setConfig({ ...m.config, evidenceId: evidence?.id, root: evidence ? `${evidence.prefix}qrspi-hosted/` : '' }); }}><option value="">Choose read-enabled S3 connection</option>{m.setup.evidence.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Workflow record prefix<input aria-label="Workflow record prefix" value={m.config.root ?? ''} onChange={event => m.setConfig({ ...m.config, root: event.target.value })} /></label>
      <button disabled={m.busy} type="submit">Save default store</button>
    </form>}
    {m.error && <p role="alert">{m.error}</p>}
  </section>;
}
function reviewURL(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return;
  const result = value as Record<string, unknown>, review = result.review as Record<string, unknown> | undefined;
  return typeof result.reportUrl === 'string' ? result.reportUrl : typeof review?.link === 'string' ? review.link : undefined;
}
function RunCard({ row, open }: { row: RunRow; open(): void }) {
  return <article className="pi-run-card"><header><h2>{row.task || row.binding.process}</h2><span>{row.binding.workspace}</span></header>
    <ChangeSummary changes={row.changes} /><button type="button" onClick={open}>Review changes</button>
    <p>{row.progress?.currentStep ?? 'Execution admitted'} · {row.result?.delivery?.status ?? row.progress?.status ?? 'Status not observed'}{row.progress?.cycle ? ` · Cycle ${row.progress.cycle}` : ''}</p>
    <small>{row.repository} · {row.executionId} · <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time></small>
  </article>;
}
export function RunsView({ model: m, global = false }: { model: RunsModel; global?: boolean }) {
  if (m.review) return <section className="pi-runs pi-run-review" aria-label="Workflow review request"><button onClick={m.back}>Back to runs</button><h1>{m.review.title}</h1>
    {m.review.documents.map((doc, i) => <section key={i}><h2>{doc.title}</h2><MarkdownBody>{doc.text}</MarkdownBody></section>)}
    {m.review.forms.map((form, i) => <details key={i}><summary>{form.title} · form definition</summary><pre>{form.text}</pre><p>Form responses are not yet supported in Pi Web.</p></details>)}
    {!m.review.forms.length && <form onSubmit={event => { event.preventDefault(); void m.respond(); }}><h2>Your response</h2><label>Feedback<textarea aria-label="Review feedback" maxLength={3000} value={m.comment} onChange={event => m.setComment(event.target.value)} /></label><label><input type="checkbox" checked={m.acknowledge} onChange={event => m.setAcknowledge(event.target.checked)} />I have reviewed these documents</label><button disabled={m.busy || Boolean(m.responseNotice)} type="submit">Submit review response</button><p role="status">{m.responseNotice}</p></form>}
    {m.error && <p role="alert">{m.error}</p>}</section>;
  if (m.detail) {
    const d = m.detail, link = reviewURL(d.analysis) ?? reviewURL(d.result) ?? d.row.result?.reviewUrl;
    return <section className="pi-runs pi-run-detail" aria-label="Run detail"><header><button onClick={m.back}>Back to runs</button><h1>{d.row.binding.process}</h1><p>{d.row.binding.workspace} · {d.row.executionId}</p><ChangeSummary changes={d.changes ?? d.row.changes} /></header>
      {link && <button className="pi-run-review-cta" onClick={() => void m.openReview(link)}>Review request</button>}
      <h2>Assignment</h2><MarkdownBody>{typeof d.inputs.task === 'string' ? d.inputs.task : d.row.task ?? 'Assignment not retained.'}</MarkdownBody>
      {Array.isArray(d.inputs.acceptanceCriteria) && <><h3>Acceptance criteria</h3><ul>{d.inputs.acceptanceCriteria.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></>}
      <h2>Code changes</h2>{d.changes ? <><p><code>{d.changes.repository}</code> · <code>{d.changes.base.slice(0, 12)}</code> → <code>{d.changes.candidate.slice(0, 12)}</code></p><p>{d.changes.patchUnavailable}</p><ul>{d.changes.files?.map(file => <li key={file.path}><code>{file.path}</code> · {file.status} · {file.binary ? 'Binary changed' : `+${file.additions} / −${file.deletions}`}</li>)}</ul>{d.changes.filesPartial && <p>Changed-file inventory is partial.</p>}<pre className="pi-run-patch" aria-label="Pinned source diff">{d.changes.patch ?? 'Patch not retained.'}</pre></> : <p>Changes not retained or exact source commits unavailable.</p>}
      <details><summary>Workflow inputs · retained validated request</summary><pre>{JSON.stringify(d.inputs, null, 2)}</pre></details>
      <details><summary>Resolved source and configuration</summary><pre>{JSON.stringify(d.resolved, null, 2)}</pre></details>
      <h2>Progress</h2><p>GitHub: {d.metadata?.status ?? 'Unavailable'} {d.metadata?.conclusion ?? ''}</p>
      {d.jobs?.map(job => <details key={job.id} open><summary>{job.name} · {job.status} · {job.conclusion ?? ''}</summary><ol>{job.steps?.map(step => <li key={step.number}>{step.name} · {step.status}{step.conclusion ? ` · ${step.conclusion}` : ''}</li>)}</ol></details>)}
      <details><summary>Workflow progress and candidate evaluations</summary><pre>{JSON.stringify(d.progress, null, 2)}</pre></details>
      <details><summary>Delivery and results</summary><pre>{JSON.stringify(d.result ?? d.row.result, null, 2)}</pre></details>
      <details><summary>Deferred analysis</summary><pre>{JSON.stringify(d.analysis, null, 2)}</pre></details>
      <h2>Execution evidence</h2><button disabled={m.busy} onClick={() => void m.loadEvidence('spans')}>Inspect timing spans</button><button disabled={m.busy} onClick={() => void m.loadEvidence('chunks')}>Inspect execution events</button>
      {m.evidence && <><p>{m.evidence.notice}</p><pre>{JSON.stringify(m.evidence.rows, null, 2)}</pre></>}
      {d.notices.map((notice, i) => <p key={i} role="status">{notice}</p>)}{m.error && <p role="alert">{m.error}</p>}
    </section>;
  }
  const active = m.rows.filter(runActive);
  const recent = m.rows.filter(row => !active.includes(row));
  return <section className={`pi-runs ${global ? 'pi-runs-global' : 'pi-runs-local'}`} aria-label={global ? 'All workspace runs' : 'Conversation runs'}><header><h1>Runs</h1><button onClick={() => void m.load()} disabled={m.busy}>{m.busy ? 'Loading…' : 'Refresh runs'}</button></header>
    <div className="pi-runs-filters">{global ? <label>Workspace<select aria-label="Workspace" value={m.filter} onChange={event => { m.setPage(0); m.setFilter(event.target.value); }}><option value="">All workspaces</option>{m.workspaces.map(w => <option key={w}>{w}</option>)}</select></label> : <label>Show runs for<select aria-label="Run scope" value={m.scope} onChange={event => { m.setPage(0); m.setScope(event.target.value as 'chat' | 'workspace'); }}><option value="chat">Current chat</option><option value="workspace">Current workspace</option></select></label>}
      <label>Search<input type="search" value={m.search} onChange={event => { m.setPage(0); m.setSearch(event.target.value); }} /></label><label>Status<select value={m.status} onChange={event => { m.setPage(0); m.setStatus(event.target.value); }}><option value="">All</option><option value="active">Active</option><option value="recent">Recent</option></select></label></div>
    {m.error && <p role="alert">{m.error}</p>}{m.notices.map((notice, i) => <p role="status" key={i}>{notice}</p>)}
    {!m.busy && !m.total && <p>No runs in this scope.</p>}
    {!!active.length && <><h2>Active</h2>{active.map(row => <RunCard key={`${row.repository}/${row.executionId}`} row={row} open={() => void m.open(row)} />)}</>}
    {!!recent.length && <><h2>Recent</h2>{recent.map(row => <RunCard key={`${row.repository}/${row.executionId}`} row={row} open={() => void m.open(row)} />)}</>}
    <nav aria-label="Run pages"><button disabled={m.page === 0} onClick={() => m.setPage(m.page - 1)}>Previous</button><span>{m.page + 1}</span><button disabled={(m.page + 1) * 20 >= m.total} onClick={() => m.setPage(m.page + 1)}>Next</button></nav>
  </section>;
}
