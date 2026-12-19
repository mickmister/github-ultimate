'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { runtime } from './runtime';
import type { ChatWorkflow, ChatWorkspace } from '../../../hosted/pi-chat-contract';
import type { DefaultWorkspaceStore, PiRuns, RunDetail, RunRow, RunsSetup } from '../../../hosted/pi-runs-contract';
import { runActive } from '../../../hosted/pi-runs-contract';

export function useRuns(workspace: ChatWorkspace | undefined, workflows: ChatWorkflow[], active: boolean, global: boolean, loadService?: () => Promise<PiRuns>) {
  const service = useRef<PiRuns | undefined>(undefined), generation = useRef(0);
  const [setup, setSetup] = useState<RunsSetup>(), [config, setConfig] = useState<Partial<DefaultWorkspaceStore>>({});
  const [rows, setRows] = useState<RunRow[]>([]), [workspaces, setWorkspaces] = useState<string[]>([]), [notices, setNotices] = useState<string[]>([]);
  const [scope, setScope] = useState<'chat' | 'workspace'>('chat'), [filter, setFilter] = useState(''), [search, setSearch] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(0);
  const [detail, setDetail] = useState<RunDetail>(), [review, setReview] = useState<Awaited<ReturnType<PiRuns['review']>>>(), [reviewLink, setReviewLink] = useState('');
  const [evidence, setEvidence] = useState<Awaited<ReturnType<PiRuns['evidence']>>>(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [comment, setComment] = useState(''), [acknowledge, setAcknowledge] = useState(false), [responseNotice, setResponseNotice] = useState('');
  async function api() {
    if (service.current) return service.current;
    if (loadService) return service.current = await loadService();
    const host = await runtime(); if (!host.runs) throw Error('Reload Pi Web and update the host to enable Runs.'); return service.current = await host.runs();
  }
  async function load() {
    const token = ++generation.current; setBusy(true); setError('');
    try {
      const host = await api(), settings = await host.setup();
      if (token !== generation.current) return;
      setSetup(settings); setConfig(settings.current ?? { repository: settings.suggestedRepository, connectionId: settings.connections[0]?.id, installationId: settings.connections[0]?.installation?.id, evidenceId: settings.evidence[0]?.id, root: settings.evidence[0] ? `${settings.evidence[0].prefix}qrspi-hosted/` : '' });
      if (!settings.current) { setError('Choose the default workspace store in Settings → Runs.'); return; }
      const found = await host.list(global ? undefined : workspace);
      if (token !== generation.current) return;
      setRows(found.rows); setWorkspaces(found.workspaces); setNotices(found.notices);
    } catch (cause) { if (token === generation.current) setError(cause instanceof Error ? cause.message : 'Runs unavailable.'); }
    finally { if (token === generation.current) setBusy(false); }
  }
  const workspaceId = workspace ? JSON.stringify(workspace) : '';
  const loadEvent = useEffectEvent(() => { void load(); });
  useEffect(() => {
    const owner = generation;
    generation.current++; setRows([]); setDetail(undefined); setReview(undefined); setEvidence(undefined); setPage(0);
    if (active) loadEvent();
    return () => { owner.current++; };
  }, [active, global, workspaceId]);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => { if (document.visibilityState !== 'hidden' && !busy && !detail) loadEvent(); timer = setTimeout(poll, 15000); };
    timer = setTimeout(poll, 15000); return () => clearTimeout(timer);
  }, [active, busy, detail]);
  async function open(row: RunRow) {
    const token = ++generation.current; setBusy(true); setError(''); setReview(undefined); setEvidence(undefined);
    try { const value = await (await api()).detail(row); if (token === generation.current) setDetail(value); }
    catch (cause) { if (token === generation.current) setError(String(cause)); }
    finally { if (token === generation.current) setBusy(false); }
  }
  async function openExecution(workflow: ChatWorkflow) {
    setError('');
    try {
      const found = await (await api()).list(); setRows(found.rows);
      const id = `${workflow.observation?.runId ?? workflow.execution.runId}-${workflow.observation?.attempt ?? 1}`;
      const row = found.rows.find(row => row.executionId === id && row.binding.process === workflow.execution.process && row.binding.workspace === workflow.execution.workspace);
      if (!row) throw Error('This execution is not indexed yet. Run the existing-record index backfill, then refresh.');
      await open(row);
    } catch (cause) { setError(String(cause)); }
  }
  async function openReview(url: string) {
    const token = ++generation.current; setBusy(true); setError('');
    try { const value = await (await api()).review(url); if (token !== generation.current) return; setReview(value); setReviewLink(url); setComment(''); setAcknowledge(false); setResponseNotice(''); }
    catch (cause) { if (token === generation.current) setError(String(cause)); }
    finally { if (token === generation.current) setBusy(false); }
  }
  async function saveConfig() {
    setBusy(true); setError('');
    try { await (await api()).configure(config as DefaultWorkspaceStore); await load(); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  async function respond() {
    setBusy(true); setError('');
    try { setResponseNotice(await (await api()).respond(reviewLink, comment, acknowledge)); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  async function loadEvidence(kind: 'spans' | 'chunks') {
    if (!detail) return; setBusy(true); setError('');
    try { setEvidence(await (await api()).evidence(detail.row, kind)); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  const related = new Set(workflows.map(w => `${w.observation?.runId ?? w.execution.runId}-${w.observation?.attempt ?? 1}`));
  const filtered = rows.filter(row => (global ? !filter || row.binding.workspace === filter : scope === 'workspace' || related.has(row.executionId)) &&
    (!status || (runActive(row) ? 'active' : 'recent') === status) &&
    `${row.task ?? ''} ${row.binding.workspace} ${row.binding.process} ${row.repository}`.toLowerCase().includes(search.toLowerCase()));
  return { setup, config, setConfig, busy, error, notices, workspaces, scope, setScope, filter, setFilter, search, setSearch, status, setStatus, page, setPage, total: filtered.length, allRows: rows, rows: filtered.slice(page * 20, page * 20 + 20), detail, review, reviewLink, evidence, comment, setComment, acknowledge, setAcknowledge, responseNotice, respond,
    load, open, openExecution, openReview, loadEvidence, saveConfig, back: () => { generation.current++; setDetail(undefined); setReview(undefined); setEvidence(undefined); setBusy(false); } };
}
export type RunsModel = ReturnType<typeof useRuns>;
