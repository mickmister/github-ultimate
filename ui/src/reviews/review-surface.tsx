'use dom';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Excalidraw, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { TaskForm } from '../../../src/protocol';
import type { ReviewRequest } from '../../../src/review-protocol';
import { PagedForm, ReviewMarkdown, type FormState } from './form-content';
import { discoverPreviews, safeReviewURL, type ReviewPreview } from './links';
import '@excalidraw/excalidraw/index.css';
import './review-surface.css';

export type ReviewSurfaceProps = {
  dom?: import('expo/dom').DOMProps;
  scope: string; request: ReviewRequest; content: Record<string, string>;
  forms: Record<string, TaskForm>; states: Record<string, FormState>; locked: string[];
  mobile: boolean; detailOnly?: boolean; selected?: string;
  base: string; previewOrigins: string[]; busy: boolean; disabled: boolean;
  notice: string; error: string;
  confirmation?: { id: string; label: string; permission: boolean }[];
  draftConflict: boolean;
  readerOffsets: Record<string, number>;
  onReaderScroll: (id: string, offset: number) => Promise<void>;
  onDiscardConflicts: () => Promise<void>;
  onSelect: (id: string) => Promise<void>;
  onChange: (id: string, state: FormState) => Promise<void>;
  onSave: () => Promise<void>; onReconcile: () => Promise<void>;
  onSubmit: (id: string, all: boolean) => Promise<void>;
  onConfirm: (permissions: Record<string, boolean>) => Promise<void>; onCancel: () => Promise<void>;
};

export default function ReviewSurface(props: ReviewSurfaceProps) {
  const { request, content, mobile, detailOnly, forms, states, locked } = props;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [controls, setControls] = useState(false);
  const [arrange, setArrange] = useState(false);
  const [selected, setSelected] = useState(props.selected);
  const [expanded, setExpanded] = useState<string>();
  const [focusHost, setFocusHost] = useState<HTMLDialogElement | null>(null);
  const returnCamera = useRef<Pick<ReturnType<ExcalidrawImperativeAPI['getAppState']>, 'scrollX' | 'scrollY' | 'zoom'> | null>(null);

  useEffect(() => {
    if (!api) return;

    if (expanded && !returnCamera.current) {
      const { scrollX, scrollY, zoom } = api.getAppState();

      returnCamera.current = { scrollX, scrollY, zoom };
    } else if (!expanded && returnCamera.current) {
      api.updateScene({ appState: { ...returnCamera.current, activeEmbeddable: null } });
      returnCamera.current = null;
    }
  }, [expanded, api]);

  useEffect(() => {
    setFocusHost(expanded && !mobile ? document.querySelector<HTMLDialogElement>('.review-focus-card[open]') : null);
  }, [expanded, mobile]);
  const [previewNotice, setPreviewNotice] = useState('');
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const confirmDialog = useRef<HTMLElement>(null);

  useEffect(() => {
    setPermissions(Object.fromEntries((props.confirmation || []).map(form => [form.id, form.permission])));

    if (!props.confirmation) return;

    const previous = document.activeElement as HTMLElement | null;
    const timer = setTimeout(() => confirmDialog.current?.querySelector<HTMLButtonElement>('button')?.focus(), 0);

    return () => { clearTimeout(timer); previous?.focus?.(); };
  }, [props.confirmation]);
  const alive = useRef(true);
  const previews = useMemo(() => discoverPreviews([
    { id: 'request', text: `${request.purpose}\n\n${request.question}` },
    ...Object.entries(content).map(([id, text]) => ({ id, text })),
    ...Object.entries(forms).map(([id, form]) => ({ id, text: [form.description, ...form.questions.flatMap(q => [q.description, ...(q.type === 'choices' ? q.choices.map(c => c.description) : [])])].filter(Boolean).join('\n\n') })),
  ], props.base, props.previewOrigins), [request, content, forms, props.base, props.previewOrigins]);
  const items = useMemo(() => [...request.members.map(member => ({ id: member.id, label: member.label, kind: member.kind })), ...previews.map(preview => ({ id: preview.id, label: preview.label, kind: 'preview' }))], [request, previews]);
  const [layoutError, setLayoutError] = useState('');
  const layoutKey = `alohak-review-layout:${props.scope}`;
  const cursorKey = `alohak-review-cursors:${props.scope}`;
  const [cursors, setCursors] = useState<Record<string, number>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(cursorKey) || '{}');

      return Object.fromEntries(Object.entries(raw).filter(([, step]) => typeof step === 'number' && Number.isInteger(step) && step >= 0 && step <= 60)) as Record<string, number>;
    }
    catch { return {}; }
  });
  const initial = useMemo(() => {
    try {
      const raw = localStorage.getItem(layoutKey);
      const value = raw ? JSON.parse(raw) : null;

      if (value && Array.isArray(value.elements) && value.elements.length <= 128) {
        const elements = value.elements.filter((element: ExcalidrawElement) => items.some(item => item.id === element.id)).map((element: ExcalidrawElement) => ({ ...element, link: `https://review-card.invalid/${element.id}`, type: 'embeddable' as const, angle: 0 }));

        return { elements, appState: { ...value.camera, viewBackgroundColor: '#101318' } };
      }
    } catch { /* A broken layout never replaces canonical response state. */ }

    return { elements: [], appState: { scrollX: 76, scrollY: 26, zoom: { value: 1 }, viewBackgroundColor: '#101318' } };
  // Initial scene is scoped by the host's exact reviewer/request key.
  }, [layoutKey]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scene = useRef('');

  useEffect(() => {
    alive.current = true;

    const flush = () => {
      if (!scene.current) return;

      try { localStorage.setItem(layoutKey, scene.current); }
      catch { setLayoutError('Board layout could not be saved on this device. Canonical answers are unaffected.'); }
    };

    window.addEventListener('pagehide', flush);

    return () => { alive.current = false; clearTimeout(saveTimer.current); flush(); window.removeEventListener('pagehide', flush); };
  }, [layoutKey]);
  useEffect(() => {
    if (!api || detailOnly) return;

    const existing = api.getSceneElementsIncludingDeleted();
    const missing = items.filter(item => !existing.some(element => element.id === item.id));

    if (!missing.length) return;

    const added = convertToExcalidrawElements(missing.map((item, index) => {
      const i = existing.length + index;

      return { type: 'rectangle' as const, id: item.id, x: (i % 3) * 590, y: Math.floor(i / 3) * 810, width: 560, height: 740, link: `https://review-card.invalid/${item.id}`, strokeColor: '#364353', backgroundColor: '#181e27', fillStyle: 'solid' as const, roughness: 0 };
    }), { regenerateIds: false }).map(element => ({ ...element, type: 'embeddable' as const }));

    api.updateScene({ elements: [...existing, ...added] });
  }, [api, items, detailOnly]);
  useEffect(() => { setSelected(props.selected); }, [props.selected]);

  function focus(id: string) {
    setSelected(id); void props.onSelect(id);

    if (!api || mobile) return;

    const target = api.getSceneElements().find(element => element.id === id);

    if (!target) {
      setPreviewNotice('This card was removed from the board. Use Undo to restore it.');

      return;
    }

    api.scrollToContent(target, { fitToViewport: true, maxZoom: 1, animate: false });
    api.updateScene({ appState: { activeEmbeddable: target.type === 'embeddable' ? { element: target, state: 'active' } : null, selectedElementIds: {} } });
  }

  function link(raw: string) {
    const url = safeReviewURL(raw, props.base);

    if (!url) {
      setPreviewNotice('This link is not a safe HTTP(S) destination.');

      return;
    }

    const preview = previews.find(item => item.url === url);

    if (preview) {
      if (expanded && !mobile) { focus(preview.id); setExpanded(preview.id); }
      else focus(preview.id);

      return;
    }

    window.open(url, '_blank', 'noopener,noreferrer');
  }

  function card(id: string) {
    const member = request.members.find(item => item.id === id);
    const preview = previews.find(item => item.id === id);

    return <FocusCard expanded={!mobile && expanded === id} onClose={() => setExpanded(undefined)} confirmation={Boolean(props.confirmation)} label={member?.label || preview?.label || 'Review card'}>
    <article className="canonical-card" aria-label={member?.label || preview?.label} onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
      <header><span className="review-kicker">{member?.kind || 'LIVE PREVIEW'} {member ? '· PINNED' : '· NOT REVISION-PINNED'}</span><h2>{member?.label || preview?.label}</h2>{!mobile && <button type="button" className="review-expand" aria-label={expanded === id ? 'Exit focus mode' : `Focus ${member?.label || preview?.label}`} onClick={() => setExpanded(expanded === id ? undefined : id)}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={expanded === id ? 'M3 9h6V3m12 6h-6V3M3 15h6v6m12-6h-6v6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6'} /></svg></button>}</header>
      <Reader key={`${props.scope}:${id}`} scope={props.scope} id={id} offset={props.readerOffsets[id] || 0} onScroll={props.onReaderScroll}>
        {member?.kind === 'document' ? content[id] !== undefined ? <ReviewMarkdown source={content[id]} onLink={link} /> : <p>Loading pinned document…</p> : member?.kind === 'form' ? forms[id] && states[id] ? <PagedForm form={forms[id]} value={{ ...states[id], step: Math.min(cursors[id] ?? states[id].step, forms[id].questions.length) }} locked={locked.includes(id)} busy={props.busy || props.disabled} onChange={state => {
          const next = { ...cursors, [id]: state.step };

          setCursors(next);

          try { localStorage.setItem(cursorKey, JSON.stringify(next)); } catch { setLayoutError('The form cursor could not be saved on this device.'); }

          void props.onChange(id, state);
        }} onSave={() => { void props.onSave(); }} onSubmit={all => { void props.onSubmit(id, all); }} onLink={link} /> : <p>Loading and validating pinned form…</p> : preview ? <PreviewFrame preview={preview} /> : <p>Select a pinned member.</p>}
      </Reader>
    </article></FocusCard>;
  }

  const status = <>{/saved and verified|response reopened/.test(props.notice) && <p role="status" className="review-status">{props.notice}</p>}{(props.error || layoutError) && <div role="alert" className="review-error">{props.error || layoutError}<button disabled={props.busy} onClick={() => { void props.onReconcile(); }}>Reload canonical saved state…</button>{props.draftConflict && <button disabled={props.busy} onClick={() => { if (window.confirm('Discard conflicting local edits and open the saved Git draft? Unrelated edits will be kept.')) void props.onDiscardConflicts(); }}>Discard conflicting local edits…</button>}</div>}{previewNotice && <p role="status" className="review-status">{previewNotice}<button onClick={() => setPreviewNotice('')}>Dismiss</button></p>}</>;
  const confirm = props.confirmation && <div className="review-confirm-shade"><section ref={confirmDialog} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); void props.onCancel(); }

    if (event.key === 'Tab') {
      const targets = [...(confirmDialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)') || [])];
      const index = targets.indexOf(document.activeElement as HTMLElement);

      if (targets.length && (event.shiftKey && index <= 0 || !event.shiftKey && index === targets.length - 1)) { event.preventDefault(); targets[event.shiftKey ? targets.length - 1 : 0].focus(); }
    }
  }} role="dialog" aria-modal="true" aria-label="Confirm Git-only submission" className="review-confirm">
    <h2>Submit {props.confirmation.length === 1 ? 'this form' : 'these forms'} to Git?</h2>
    <p>Submission locks your answers. No workflow starts.</p>
    {props.confirmation.map(form => <label key={form.id} className="review-check"><input type="checkbox" checked={permissions[form.id] === true} onChange={event => setPermissions(previous => ({ ...previous, [form.id]: event.target.checked }))} />Allow code changes for approved next steps — {form.label}</label>)}
    <p className="review-permission-summary">Unchecked forms are for discussion only.</p>
    <div className="review-actions"><button disabled={props.busy} onClick={() => { void props.onCancel(); }}>Cancel</button><button disabled={props.busy} onClick={() => { void props.onConfirm(permissions); }}>Confirm Git-only submission</button></div>
  </section></div>;

  if (detailOnly) return <main className="canonical-review review-detail" data-testid="review-detail">{status}{items.map(item => <section key={item.id} style={{ display: selected === item.id ? 'contents' : 'none' }}>{card(item.id)}</section>)}{confirm}</main>;

  return <main className={`canonical-review ${controls ? 'review-controls' : 'review-quiet'}`} data-testid="canonical-review">
    <button className="review-toggle" aria-label={controls ? 'Hide board controls' : 'Show board controls'} aria-expanded={controls} onClick={() => setControls(!controls)}>☷</button>
    <aside className="review-board-controls" hidden={!controls}><h1>{request.title}</h1><p>{request.status} · exact pinned review</p><nav aria-label="Review members">{items.map(item => <button key={item.id} onClick={() => focus(item.id)}>{item.kind === 'preview' ? 'Preview' : item.kind === 'form' ? 'Form' : 'Document'}: {item.label}</button>)}</nav><div className="review-actions"><button onClick={() => { setArrange(!arrange); api?.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {} } }); api?.setActiveTool({ type: 'selection' }); }}>{arrange ? 'Interact with cards' : 'Arrange / resize cards'}</button><button onClick={() => api?.scrollToContent(api.getSceneElements(), { fitToContent: true, animate: false })}>Fit board</button><button disabled={props.busy || props.disabled} onClick={() => { void props.onSave(); }}>Save draft to Git</button></div>{status}</aside>
    {!controls && (props.error || /saved and verified/.test(props.notice)) && <div className="review-floating-status">{status}</div>}
    {mobile ? <section className="review-mobile-board"><h1>{request.title}</h1>{items.map(item => <button className="review-mobile-item" key={item.id} onClick={() => focus(item.id)}><span className="review-kicker">{item.kind}</span><strong>{item.label}</strong><span>Open detail →</span></button>)}</section> : <div className="review-excalidraw"><Excalidraw excalidrawAPI={setApi} theme="dark" zenModeEnabled={!controls} autoFocus={false} handleKeyboardGlobally={false} initialData={initial} UIOptions={{ canvasActions: { toggleTheme: false, changeViewBackgroundColor: false, loadScene: false, saveToActiveFile: false, export: false, clearCanvas: false } }} validateEmbeddable={element => items.some(item => element === `https://review-card.invalid/${item.id}`)} renderEmbeddable={element => <div style={{ height: '100%', width: '100%', pointerEvents: arrange ? 'none' : 'auto', opacity: arrange ? 0.72 : 1 }}>{card(element.id)}</div>} onChange={(elements, state) => {
      if (!alive.current) return;

      scene.current = JSON.stringify({ elements, camera: { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom } });
      clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => { try { localStorage.setItem(layoutKey, scene.current); } catch { setLayoutError('Board layout could not be saved on this device.'); } }, 500);
    }} /></div>}
    {focusHost && createPortal(<div className="review-floating-status">{status}</div>, focusHost)}
    {confirm && focusHost ? createPortal(confirm, focusHost) : confirm}
  </main>;
}

// A top-layer dialog expands the existing DOM rather than remounting readers,
// textareas or frames. The host restores the camera after linked navigation.
function FocusCard({ expanded, onClose, confirmation, label, children }: { expanded: boolean; onClose: () => void; confirmation: boolean; label: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;

    if (expanded && !element?.open) element?.showModal();
    else if (!expanded && element?.open) element.close();
  }, [expanded]);

  useEffect(() => {
    if (!expanded || confirmation) return;

    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;

      event.preventDefault(); event.stopImmediatePropagation(); onClose();
    };

    window.addEventListener('keydown', escape, true);

    return () => window.removeEventListener('keydown', escape, true);
  }, [expanded, confirmation, onClose]);

  return <dialog ref={dialog} className="review-focus-card" aria-label={label} onCancel={event => {
    event.preventDefault();

    if (!confirmation) onClose();
  }} onClose={() => { if (expanded) onClose(); }}>{children}</dialog>;
}

// Persist synchronously in the DOM as well as above the native drawer bridge:
// a breakpoint can unmount the reader before an async bridge callback arrives.
function Reader({ scope, id, offset, onScroll, children }: { scope: string; id: string; offset: number; onScroll: ReviewSurfaceProps['onReaderScroll']; children: React.ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  const key = `alohak-review-reader:${scope}:${id}`;

  useEffect(() => {
    const element = node.current;

    if (!element) return;

    const restore = () => {
      let saved = offset;

      try { saved = Number(localStorage.getItem(key) ?? offset); } catch { /* Use host state when device storage is unavailable. */ }

      if (element.clientHeight && element.scrollHeight > saved) element.scrollTop = saved;
    };

    const observer = new ResizeObserver(restore);

    observer.observe(element);
    restore();

    return () => observer.disconnect();
  }, [key]);

  return <div ref={node} className="canonical-reader" onScroll={event => {
    const element = event.currentTarget;

    if (!element.clientHeight) return;

    try { localStorage.setItem(key, String(element.scrollTop)); } catch { /* Host retains an in-memory fallback. */ }

    void onScroll(id, element.scrollTop);
  }}>{children}</div>;
}

function PreviewFrame({ preview }: { preview: ReviewPreview }) {
  const [failed, setFailed] = useState(false);

  return <section className="review-preview"><a href={preview.url} target="_blank" rel="noopener noreferrer">Open preview externally ↗</a><details><summary>Preview source and access</summary><p className="review-url">{preview.url}</p><p>Linked from: {preview.sources.join(', ')}. If this frame is blank, blocked, or shows sign-in, open it externally. Access controls are not bypassed.</p></details>{failed ? <p role="alert">Preview could not be framed. Use Open preview externally.</p> : <iframe title={`Live preview: ${preview.label}`} src={preview.url} sandbox="allow-scripts allow-forms allow-same-origin allow-popups" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}</section>;
}
