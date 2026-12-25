'use client';
import { useRef, useState } from 'react';
import { runtime } from './runtime';
import type { CanonicalWorkflowTool } from '../../../src/workflow-canonical';
type Pending = { key: string; task: string; member: string; workspace: string; receipt?: Record<string, unknown>; evidence?: unknown };
/** Owned above responsive views: uncertainty retains original intent, not a new key. */
export function useCanonicalWorkflow() {
  const [task, setTask] = useState(''), [member, setMember] = useState(''), [workspace, setWorkspace] = useState('');
  const [pending, setPending] = useState<Pending>(), [history, setHistory] = useState<Pending[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const active = useRef(false);
  async function invoke(tool: CanonicalWorkflowTool) {
    if (active.current) return;
    const intent = pending ?? { key: crypto.randomUUID(), task, member, workspace };
    if (tool !== 'workflow_run' && !intent.receipt) return;
    active.current = true; setBusy(true); setError('');
    let attempted = !!pending;
    try {
      const api = await runtime();
      if (!api.workflowAction) throw Error('Workflow operator setup is unavailable. Configure the privileged host.');
      const input = { workspace: intent.workspace, key: intent.key, workflow: 'development', input: { task: intent.task, repos: [intent.member] } };
      if (tool === 'workflow_run' && !pending) {
        // Canonical validate resolves/authenticates only: it cannot admit or
        // dispatch. Rejection (even a transport error) leaves a safe draft.
        const validation = await api.workflowAction('workflow_validate', input);
        if (!validation || typeof validation !== 'object' || !('valid' in validation) || validation.valid !== true)
          throw Error('Workflow preflight did not validate the draft.');
        setPending(intent);
        attempted = true; // Before invoking run, whose errors may follow admission.
      }
      const value = await api.workflowAction(tool, tool === 'workflow_run' ? input : { id: intent.receipt!.id });
      if (tool === 'workflow_evidence') setPending({ ...intent, evidence: value });
      else setPending({ ...intent, receipt: value as Record<string, unknown> });
    } catch (failure) {
      setError(`${String(failure)} ${attempted ? 'Original key retained; retry reconciles the same intent.' : 'No launch attempted. Correct the draft or host setup and try again.'}`);
    } finally { active.current = false; setBusy(false); }
  }
  // Only positively completed executions enable new work. Failed/canceled can
  // retain unresolved effects and deliberately do not get a reset shortcut.
  const canBeginNew = pending?.receipt?.state === 'completed' && !busy;
  function beginNew() {
    if (active.current || !pending || pending.receipt?.state !== 'completed') return;
    setHistory(previous => [...previous, pending]);
    setPending(undefined); setTask(''); setError('');
  }
  return { task, setTask, member, setMember, workspace, setWorkspace, pending, history, busy, error, evidence: pending?.evidence, invoke, canBeginNew, beginNew };
}
export type CanonicalWorkflowModel = ReturnType<typeof useCanonicalWorkflow>;
