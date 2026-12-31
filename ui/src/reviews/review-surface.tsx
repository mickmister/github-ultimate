'use dom';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Excalidraw, convertToExcalidrawElements, newElementWith } from '@excalidraw/excalidraw';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { TaskForm } from '../../../src/protocol';
import type { ReviewRequest } from '../../../src/review-protocol';
import { PagedForm, ReviewMarkdown, type FormState } from './form-content';
import { safeReviewURL } from './links';
import { reviewPreviews } from './mobile-preview-policy';
import '@excalidraw/excalidraw/index.css';
import './review-surface.css';
import { PreviewFrame } from './preview-frame';

type BoardItem = { id: string; label: string; kind: 'form' | 'document' | 'preview' };
const defaultCamera = { scrollX: 92, scrollY: 94, zoom: { value: 1 as AppState['zoom']['value'] } };

// Two reading columns, then one full desktop viewport per row. Reserve space
// above each row for the labels, including when a preview is added later.
function placement(index: number, members: number) {
  if (index < members) return { x: (index % 2) * 690, y: Math.floor(index / 2) * 920, width: 560, height: 740 };

  return { x: 0, y: Math.ceil(members / 2) * 920 + (index - members) * 1280, width: 1496, height: 960 };
}

function oldDefault(element: ExcalidrawElement, i: number) {
  return element.x === (i % 3) * 590 && element.y === Math.floor(i / 3) * 810 && element.width === 560 && element.height === 740 && !element.isDeleted;
}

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
  nativePreview: boolean;
  onMobilePreview: (id: string) => Promise<void>;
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
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (controls) drawer.current?.showModal();
    else drawer.current?.close();
  }, [controls]);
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
  const previews = useMemo(() => reviewPreviews(request, content, forms, props.base, props.previewOrigins,
    props.nativePreview ? undefined : window.location.href), [request, content, forms, props.base, props.previewOrigins, props.nativePreview]);
  const items = useMemo<BoardItem[]>(() => [...request.members.map(member => ({ id: member.id, label: member.label, kind: member.kind })), ...previews.map(preview => ({ id: preview.id, label: preview.label, kind: 'preview' as const }))], [request, previews]);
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
    // Preview URLs are discovered after document loading. Keep their saved
    // geometry until they are independently identified by the pinned content.
    const pending = new Map<string, ExcalidrawElement>();

    try {
      const raw = localStorage.getItem(layoutKey);
      const value = raw ? JSON.parse(raw) : null;

      if (value && Array.isArray(value.elements) && value.elements.length <= 128) {
        const migrate = value.elements.length > 0 && value.elements.every(oldDefault);
        const elements: ExcalidrawElement[] = [];

        value.elements.forEach((element: ExcalidrawElement, index: number) => {
          const restored = { ...element, ...(migrate ? placement(index, request.members.length) : {}), link: `https://review-card.invalid/${element.id}`, type: 'embeddable' as const, angle: 0 };

          if (items.some(item => item.id === element.id)) elements.push(restored);
          else if (element.id.startsWith('preview-')) pending.set(element.id, restored);
        });

        return { elements, pending, appState: { ...(migrate ? defaultCamera : value.camera), viewBackgroundColor: '#101318' } };
      }
    } catch { /* A broken layout never replaces canonical response state. */ }

    return { elements: [], pending, appState: { ...defaultCamera, viewBackgroundColor: '#101318' } };
  // Initial scene is scoped by the host's exact reviewer/request key.
  }, [layoutKey]);
  const [frameRevision, setFrameRevision] = useState(initial.elements.length ? 0 : 1);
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

    const added = convertToExcalidrawElements(missing.map(item => {
      const position = placement(items.indexOf(item), request.members.length);

      return { type: 'rectangle' as const, id: item.id, ...position, link: `https://review-card.invalid/${item.id}`, strokeColor: '#364353', backgroundColor: '#181e27', fillStyle: 'solid' as const, roughness: 0 };
    }), { regenerateIds: false }).map(element => initial.pending.get(element.id) ?? { ...element, type: 'embeddable' as const });

    api.updateScene({ elements: [...existing, ...added] });
  }, [api, items, detailOnly, initial, request.members.length]);
  useEffect(() => { setSelected(props.selected); }, [props.selected]);

  function spaceCards() {
    if (!api) return;

    const elements = api.getSceneElementsIncludingDeleted().map(element => {
      const index = items.findIndex(item => item.id === element.id);

      return index < 0 ? element : newElementWith(element, placement(index, request.members.length));
    });

    api.updateScene({ elements, appState: { ...defaultCamera, selectedElementIds: {}, activeEmbeddable: null } });
    setFrameRevision(value => value + 1);
    setControls(false);
  }

  function widenPreview(id: string) {
    if (!api) return;

    const elements = api.getSceneElementsIncludingDeleted().map(element => element.id === id
      ? newElementWith(element, { width: Math.max(element.width, 1980), height: Math.max(element.height, 1100) })
      : element);

    api.updateScene({ elements });
    focus(id);
  }

  function focus(id: string) {
    setSelected(id); void props.onSelect(id);

    if (!api || mobile) return;

    const target = api.getSceneElements().find(element => element.id === id);

    if (!target) {
      setPreviewNotice('This card was removed from the board. Use Undo to restore it.');

      return;
    }

    api.scrollToContent(target, { fitToViewport: true, viewportZoomFactor: 0.82, maxZoom: 1, animate: false });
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
    <article className={`canonical-card${preview ? ' canonical-preview-card' : ''}`}  aria-label={member?.label || preview?.label} onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
      {(mobile || expanded === id) && <header><span className="review-kicker">{member?.kind === 'form' ? 'Form' : member?.kind === 'document' ? 'Document' : 'Preview'}</span><h2>{member?.label || preview?.label}</h2>{!mobile && <button type="button" className="review-expand" aria-label="Exit focus mode" onClick={() => setExpanded(undefined)}><ExpandIcon close /></button>}</header>}
      {!mobile && expanded === id && preview && <button type="button" className="review-expand review-preview-exit" aria-label="Exit focus mode" onClick={() => setExpanded(undefined)}><ExpandIcon close /></button>}
      <Reader key={`${props.scope}:${id}`} scope={props.scope} id={id} offset={props.readerOffsets[id] || 0} onScroll={props.onReaderScroll}>
        {member?.kind === 'document' ? content[id] !== undefined ? <ReviewMarkdown source={content[id]} onLink={link} /> : <p>Loading pinned document…</p> : member?.kind === 'form' ? forms[id] && states[id] ? <PagedForm form={forms[id]} value={{ ...states[id], step: Math.min(cursors[id] ?? states[id].step, forms[id].questions.length) }} locked={locked.includes(id)} busy={props.busy || props.disabled} onChange={state => {
          const next = { ...cursors, [id]: state.step };

          setCursors(next);

          try { localStorage.setItem(cursorKey, JSON.stringify(next)); } catch { setLayoutError('The form cursor could not be saved on this device.'); }

          void props.onChange(id, state);
        }} onSave={() => { void props.onSave(); }} onSubmit={all => { void props.onSubmit(id, all); }} onLink={link} /> : <p>Loading and validating pinned form…</p> : preview ? <PreviewFrame preview={preview} focused={mobile ? selected === id && Boolean(props.detailOnly) : expanded === id} onNativeOpen={props.nativePreview ? () => {
          // Persist camera/layout synchronously before crossing the native modal
          // boundary. Keep the existing board/readers mounted behind it.
          try { if (scene.current) localStorage.setItem(layoutKey, scene.current); }
          catch { setLayoutError('Board layout could not be saved on this device.');

 return; }

          void props.onMobilePreview(preview.id);
        } : undefined} onWiden={mobile || expanded === id ? undefined : () => widenPreview(id)} /> : <p>Select a pinned member.</p>}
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

  return <main className="canonical-review review-quiet" data-testid="canonical-review">
    <button className="review-toggle" aria-label="Show board controls" aria-expanded={controls} aria-haspopup="dialog" onClick={() => setControls(true)}>☰</button>
    <dialog ref={drawer} className="review-board-controls" aria-label="Board controls" onClose={() => setControls(false)} onClick={event => {
      if (event.target === event.currentTarget && event.clientX > event.currentTarget.getBoundingClientRect().right) setControls(false);
    }}>
      <header><span className="review-kicker">Review board</span><button aria-label="Hide board controls" onClick={() => setControls(false)}>×</button></header>
      <h1>{request.title}</h1>
      <nav aria-label="Review members">{items.map(item => <button key={item.id} onClick={() => { setControls(false); focus(item.id); }}>
        <span className="review-kicker">{item.kind === 'preview' ? 'Preview' : item.kind === 'form' ? 'Form' : 'Document'}:</span> {item.label}
      </button>)}</nav>
      <div className="review-actions">
        {!mobile && <>
          <button onClick={() => { setArrange(!arrange); api?.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {} } }); api?.setActiveTool({ type: 'selection' }); }}>{arrange ? 'Interact with cards' : 'Arrange / resize cards'}</button>
          <button onClick={() => { api?.scrollToContent(api.getSceneElements(), { fitToContent: true, animate: false }); setControls(false); }}>Fit board</button>
          <button onClick={spaceCards}>Reset card layout</button>
        </>}
        <button disabled={props.busy || props.disabled} onClick={() => { void props.onSave(); }}>Save draft to Git</button>
      </div>{status}
    </dialog>
    {!controls && (props.error || /saved and verified/.test(props.notice)) && <div className="review-floating-status">{status}</div>}
    {mobile ? <section className="review-mobile-board"><h1>{request.title}</h1>{items.map(item => <button className="review-mobile-item" key={item.id} onClick={() => focus(item.id)}><span className="review-kicker">{item.kind}</span><strong>{item.label}</strong><span>Open detail →</span></button>)}</section> : <div className="review-excalidraw"><Excalidraw excalidrawAPI={setApi} theme="dark" zenModeEnabled autoFocus={false} handleKeyboardGlobally={false} initialData={initial} UIOptions={{ canvasActions: { toggleTheme: false, changeViewBackgroundColor: false, loadScene: false, saveToActiveFile: false, export: false, clearCanvas: false } }}
      onLinkOpen={(element, event) => {
        if (element.link?.startsWith('https://review-card.invalid/')) {
          event.preventDefault();

          if (items.some(item => item.id === element.id)) setExpanded(element.id);
        }
      }}
      validateEmbeddable={element => items.some(item => element === `https://review-card.invalid/${item.id}`)} renderEmbeddable={element => <div style={{ height: '100%', width: '100%', pointerEvents: arrange && expanded !== element.id ? 'none' : 'auto', opacity: arrange && expanded !== element.id ? 0.72 : 1 }}>{card(element.id)}</div>} onChange={(elements, state) => {
      if (!alive.current) return;

      scene.current = JSON.stringify({ elements, camera: { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom } });
      clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => { try { localStorage.setItem(layoutKey, scene.current); } catch { setLayoutError('Board layout could not be saved on this device.'); } }, 500);
    }} /></div>}
    {!mobile && api && <BoardLabels api={api} items={items} expand={setExpanded} frameRevision={frameRevision} />}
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

function ExpandIcon({ close = false }: { close?: boolean }) {
  return <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={close ? 'M3 9h6V3m12 6h-6V3M3 15h6v6m12-6h-6v6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6'} /></svg>;
}

// Excalidraw clips embeddables at their borders. Position the labels outside
// that layer, updating only their geometry on pan, zoom and pointer moves.
function BoardLabels({ api, items, expand, frameRevision }: { api: ExcalidrawImperativeAPI; items: BoardItem[]; expand: (id: string) => void; frameRevision: number }) {
  const labels = useRef<HTMLDivElement>(null);
  const labelIdentity = JSON.stringify(items.map(({ id, label }) => [id, label]));

  useLayoutEffect(() => {
    if (!frameRevision) return;

    let fitted: { scrollX: number; scrollY: number; zoom: number } | undefined;

    const frame = () => {
      const state = api.getAppState();

      // Resize the default view, but never override a reader's pan/zoom.
      if (fitted && (state.scrollX !== fitted.scrollX || state.scrollY !== fitted.scrollY || state.zoom.value !== fitted.zoom)) return;

      const elements = api.getSceneElements().filter(element => !element.isDeleted);
      const top = Math.min(...elements.map(element => element.y));
      const row = elements.filter(element => element.y === top);

      if (!row.length) return;

      const width = labels.current!.clientWidth;
      const right = Math.max(...row.map(element => element.x + element.width));
      const zoom = Math.min(1, Math.max(.1, (width - 140) / right));
      let height = 0;

      for (const node of Array.from(labels.current!.children) as HTMLElement[]) {
        const element = row.find(element => element.id === node.dataset.cardId);

        if (!element) continue;

        node.style.width = `${element.width * zoom}px`;
        height = Math.max(height, node.getBoundingClientRect().height);
      }

      const scrollX = Math.min(92, (width - right * zoom) / 2) / zoom;
      const scrollY = Math.max(94, height + 24) / zoom - top;

      fitted = { scrollX, scrollY, zoom };
      api.updateScene({ appState: { scrollX, scrollY, zoom: { value: zoom as AppState['zoom']['value'] } } });
    };

    const observer = new ResizeObserver(frame);

    observer.observe(labels.current!);
    // Titles can wrap after their width is positioned or fonts finish loading.
    // Refit that geometry while the default camera still owns the view.
    for (const label of labels.current!.children) observer.observe(label);
    const unsubscribe = api.onChange(() => { if (!fitted) frame(); });

    frame();

    return () => { observer.disconnect(); unsubscribe(); };
  // Array identity changes on host selection/answer updates. Refitting then
  // would overwrite scrollToContent and hide the newly selected preview.
  // Actual label/discovery changes and Reset still need a fresh default fit.
  }, [api, labelIdentity, frameRevision]);

  useLayoutEffect(() => {
    const nodes = Array.from(labels.current!.children) as HTMLElement[];

    const position = (elements: readonly ExcalidrawElement[], state: AppState) => {
      const byId = new Map(elements.map(element => [element.id, element]));

      items.forEach(({ id }, index) => {
        const element = byId.get(id);
        const node = nodes[index];

        node.hidden = !element || element.isDeleted;

        if (!element || element.isDeleted) return;

        const zoom = state.zoom.value;
        const x = (element.x + state.scrollX) * zoom;
        const y = (element.y + state.scrollY) * zoom;
        const width = element.width * zoom;

        // The native external-link badge is fixed in screen pixels just above
        // the top right corner. Cover it with the real, keyboard-focusable action.
        node.style.transform = `translate(${x}px, ${y}px)`;
        node.style.width = `${width}px`;
      });
    };

    position(api.getSceneElements(), api.getAppState());

    return api.onChange(position);
  }, [api, items]);

  return <div className="board-labels" ref={labels}>{items.map(item => <div key={item.id} data-card-id={item.id} className="board-label">
    <span className="review-kicker">{item.kind === 'preview' ? 'Preview' : item.kind === 'form' ? 'Form' : 'Document'}</span>
    <strong title={item.label}>{item.label}</strong>
    <button aria-label={`Focus ${item.label}`} title="Focus" onClick={() => expand(item.id)}><ExpandIcon /></button>
  </div>)}</div>;
}
