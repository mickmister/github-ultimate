'use dom';

import { EditorRestoration } from './editor-restoration';
import { RendererBaseline } from './renderer-baseline';
import { assertExactFileRendering } from './file-rendering';
import { cropPNG } from './image-pixels';
import { sourceRegion } from './image-region';
import { imageSourceIdentity } from './source-identity';
import type { BoardMember, BoardSelection, PixelRequest } from './discussion-boundary';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CaptureUpdateAction, Excalidraw, newElementWith, restoreElements } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { DocumentCard, QuestionCard } from './cards';
import { DOCUMENT_ID, QUESTION_ID, SHOTS, DraftWriter, containsStroke, parseDraft, permittedCard, serializeDraft } from './model';
import type { PilotDraft, PilotNotes } from './model';
import type { PilotDraft as PortableDraft } from '../../../src/pilot-scene';
import { seedDraft } from './seed';
import '@excalidraw/excalidraw/index.css';
import './pilot.css';

type Props = {
  dom?: import('expo/dom').DOMProps;
  restoreScene?: { id: string; raw: string };
  restorationScope: string;
  restorationBoard: string;
  onRestoreFailed: (id: string, error: string) => Promise<void>;
  onScene: (raw: string) => Promise<void>;
  onInitialScene: (id: string, board: string, raw: string) => Promise<boolean>;
  onRestoreReady: (id: string) => Promise<boolean>;
  onRestoreApplied: (id: string, raw: string, members: BoardMember[]) => Promise<boolean>;
  onOpenDiscussion: (selection?: BoardSelection) => Promise<void>;
  onNavigate: () => Promise<void>;
  focusReturn?: number;
  pixelRequest?: PixelRequest;
  onPixels: (id: string, base64: string, error: string) => Promise<void>;
  onMembers: (members: BoardMember[]) => Promise<void>;
  onAddContext: (selection: BoardSelection) => Promise<void>;
  loadDraft: (board: string) => Promise<{ id: string; raw: string | null }>;
  saveDraft: (raw: string) => Promise<void>;
};
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Draft storage is unavailable.';

export default function ReviewBoard({ loadDraft, saveDraft, restoreScene, restorationScope, restorationBoard, onRestoreFailed, onScene, onInitialScene, onRestoreReady, onRestoreApplied, onOpenDiscussion, onNavigate, focusReturn, pixelRequest, onPixels, onMembers, onAddContext }: Props) {
  const [controls, setControls] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (focusReturn) toggle.current?.focus(); }, [focusReturn]);
  useEffect(() => {
    if (!pixelRequest) return;

    const controller = new AbortController();

    void cropPNG(pixelRequest.base64, pixelRequest.region, controller.signal).then(image => onPixels(pixelRequest.id, image.base64, '')).catch(error => onPixels(pixelRequest.id, '', messageOf(error)));

    return () => controller.abort();
  }, [pixelRequest, onPixels]);
  const membership = useRef('');
  const liveMembers = useRef<BoardMember[]>([]);
  const fileIdentities = useRef(new Map<string, { dataURL: string; mimeType: string; revision: string }>());
  const [initial, setInitial] = useState<PilotDraft | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [notes, setNotes] = useState<PilotNotes | null>(null);
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const rendererOwner = useRef(0);
  const rendererBaseline = useRef<RendererBaseline | null>(null);
  const prepareRenderer = useCallback((value: PilotDraft) => {
    // Match the pinned initialData path, without allowing upstream repair to
    // mutate the authoritative objects. Do not learn a baseline from onChange:
    // its first delivery may already include an actual edit.
    const copy = parseDraft(serializeDraft(value));

    assertExactFileRendering(copy.files as unknown as PortableDraft['files']);
    const elements = restoreElements(copy.elements, null, { repairBindings: true });

    return { baseline: new RendererBaseline(value as unknown as PortableDraft, elements as unknown as PortableDraft['elements']), initial: { ...copy, elements } };
  }, []);
  const [rendererGeneration, setRendererGeneration] = useState(0);
  const rendererAvailable = api !== null;
  const rendererReady = useRef<{ generation: number; resolve: (ready: boolean) => void } | null>(null);
  // Public addFiles merges and resetScene does not clear files in 0.18.1.
  // A document boundary therefore needs a fresh renderer, not a partial reset.
  // Invalidate synchronously BEFORE React unmounts: old picker/decode/paste/
  // drop/import/gesture continuations may still run, but cannot publish output.
  const replaceDocument = useCallback((value: PilotDraft) => {
    const prepared = prepareRenderer(value);

    rendererReady.current?.resolve(false);
    const generation = ++rendererOwner.current;

    rendererBaseline.current = prepared.baseline;
    const ready = new Promise<boolean>(resolve => { rendererReady.current = { generation, resolve }; });

    setInitial(prepared.initial); setRendererGeneration(generation);

    return ready;
  }, [prepareRenderer]);
  const [status, setStatus] = useState('Loading draft…');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const draft = useRef<PilotDraft | null>(null);
  const latest = useRef('');
  const saved = useRef('');
  const invalid = useRef(false);
  const resetting = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);
  const loadEpoch = useRef(0);
  const stagedScene = useRef<string | undefined>(undefined);
  const [staging, setStaging] = useState(false);
  // Ref checks also protect callbacks queued before disabled controls paint.
  const canMutate = useCallback(() => !stagedScene.current && alive.current, []);
  const writer = useMemo(() => new DraftWriter(saveDraft), [saveDraft]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const raw = latest.current;

    if (stagedScene.current || invalid.current || !raw || raw === saved.current) return;

    if (alive.current) setStatus('Saving…');

    try {
      const written = await writer.save(raw);

      saved.current = written;

      if (alive.current && !invalid.current) { setSaveError(''); setStatus(written === latest.current ? 'Saved on this device' : 'Unsaved changes'); }
    } catch (error) {
      if (alive.current) { setSaveError(messageOf(error)); setStatus('Not saved'); }
    }
  }, [writer]);

  const liveBoard = useRef(restorationBoard);

  // Publish committed identity before any passive load or transaction cleanup.
  useLayoutEffect(() => { liveBoard.current = restorationBoard; }, [restorationBoard]);
  useEffect(() => {
    let current = true;
    const epoch = ++loadEpoch.current;
    const board = liveBoard.current;

    void loadDraft(board).then(({ id, raw }) => {
      if (!current || epoch !== loadEpoch.current) return;

      const value = raw ? parseDraft(raw) : seedDraft();
      const prepared = prepareRenderer(value);

      draft.current = value; latest.current = serializeDraft(value); saved.current = raw ? latest.current : '';
      // Exact load token and board travel with the snapshot, never a mutable
      // host slot. Connections may change without changing this local content.
      void onInitialScene(id, board, latest.current).catch(error => setNotice(messageOf(error)));
      rendererBaseline.current = prepared.baseline;
      setNotes(value.notes); setInitial(prepared.initial); setStatus(raw ? 'Restored on this device' : 'New pilot draft');
    }).catch(error => { if (current && epoch === loadEpoch.current) setLoadError(messageOf(error)); });

    return () => { current = false; };
  // Selecting a shared identity retains the current local renderer as recovery;
  // only explicit remote/local restoration replaces its document.
  }, [loadDraft, attempt, prepareRenderer, onInitialScene]);

  useEffect(() => {
    alive.current = true;

    const hide = () => { void flush(); };

    const visibility = () => { if (document.visibilityState === 'hidden') hide(); };

    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', visibility);

    return () => {
      alive.current = false; clearTimeout(timer.current); void flush();
      window.removeEventListener('pagehide', hide); document.removeEventListener('visibilitychange', visibility);
    };
  }, [flush]);

  const editorRestoration = useRef(new EditorRestoration());
  const canvas = useRef<HTMLElement>(null);
  const restored = useRef('');

  useEffect(() => {
    if (!rendererAvailable || !restoreScene || restored.current === restoreScene.id) return;

    const restoration = editorRestoration.current;

    ++loadEpoch.current; // A pending initial load cannot replace incoming authority.
    let active = true;
    let release: ((rollback: boolean) => void) | undefined;

    void (async () => {
    const value = parseDraft(restoreScene.raw);

    // Reject unsupported content repairs before permission/staging/local mutation.
    prepareRenderer(value);
    const transaction = restoration.begin(), board = restorationBoard;

    if (!await onRestoreReady(restoreScene.id) || !active) throw Error('Restoration permission expired');

    // Drain already accepted bridge writes before taking the rollback snapshot.
    await writer.settled();

    if (!active) throw Error('Restoration permission expired');

    transaction.guard();
    const previous = draft.current && parseDraft(serializeDraft(draft.current));
    const previousLatest = latest.current, previousSaved = saved.current;

    restored.current = restoreScene.id;

    // Stage exclusively in the editor. Native acknowledgement is asynchronous;
    // do not admit pointer/keyboard edits into a scene that may be rolled back.
    if (canvas.current) canvas.current.inert = true;

    stagedScene.current = restoreScene.id; setStaging(true); resetting.current = true; clearTimeout(timer.current);

    release = rollback => {
      if (stagedScene.current !== restoreScene.id) return;

      if (rollback && liveBoard.current === board && transaction.current() && previous) {
        resetting.current = true;
        draft.current = previous; latest.current = previousLatest; saved.current = previousSaved; setNotes(previous.notes);
        void replaceDocument(previous);
        liveMembers.current = previous.elements.filter(element => !element.isDeleted).map(element => ({ objectId: element.id, objectRevision: element.type === 'image' ? imageSourceIdentity(previous.files[element.fileId ?? '']) : `${element.version}:${element.versionNonce}` }));
        membership.current = ''; resetting.current = false;
      }

      stagedScene.current = undefined; setStaging(false);

      if (canvas.current) canvas.current.inert = false;
    };

    draft.current = value; latest.current = serializeDraft(value); saved.current = '';
    setNotes(value.notes);
    const mounted = await replaceDocument(value);

    if (!mounted || !active || !transaction.current()) { release(true);

        throw Error('Restoration permission expired'); }

    membership.current = ''; resetting.current = false;
    const values = value.elements.filter(element => !element.isDeleted).map(element => ({ objectId: element.id, objectRevision: element.type === 'image' ? imageSourceIdentity(value.files[element.fileId ?? '']) : `${element.version}:${element.versionNonce}` }));

    liveMembers.current = values; membership.current = JSON.stringify(values);

    try {
      const acknowledged = await onRestoreApplied(restoreScene.id, latest.current, values);

      if (acknowledged !== true) throw Error('Restoration acknowledgement cancelled');

      if (active && transaction.current()) setStatus('Restored board; save locally explicitly');
    } catch (error) {
      release(true);

      throw error;
    } finally { release(false); }
    })().catch(error => { setNotice(messageOf(error)); void onRestoreFailed(restoreScene.id, messageOf(error)); });

    return () => { active = false; release?.(true); restoration.invalidate(); };
  // Renderer API identity changes at the explicit boundary, not the transaction.
  }, [rendererAvailable, restoreScene, restorationScope, restorationBoard, onRestoreReady, onRestoreApplied, onRestoreFailed, writer, replaceDocument, prepareRenderer]);

  const record = useCallback((rendererElements: readonly ExcalidrawElement[], state: AppState, rendererFiles: BinaryFiles) => {
    if (!draft.current || resetting.current || stagedScene.current || !rendererBaseline.current) return;

    // Structural adapter preserves the already validated pinned element/file
    // data; restore the editor's compile-time brands only at this boundary.
    const { elements, files } = rendererBaseline.current.reconcile(rendererElements as unknown as PortableDraft['elements'], rendererFiles as unknown as PortableDraft['files']) as unknown as Pick<PilotDraft, 'elements' | 'files'>;

    // Cache hashing only; identity itself survives serialization and remounts.
    for (const [id, file] of Object.entries(files)) {
      const previous = fileIdentities.current.get(id);

      if (!previous || previous.dataURL !== file.dataURL || previous.mimeType !== file.mimeType) fileIdentities.current.set(id, { dataURL: file.dataURL, mimeType: file.mimeType, revision: imageSourceIdentity(file) });
    }

    const members = elements.filter(element => !element.isDeleted).map(element => ({ objectId: element.id, objectRevision: element.type === 'image'
      ? (files[element.fileId ?? ''] ? fileIdentities.current.get(element.fileId ?? '')!.revision : imageSourceIdentity(undefined))
      : `${element.version}:${element.versionNonce}` }));

    liveMembers.current = members;
    const memberKey = JSON.stringify(members);

    if (memberKey !== membership.current) { membership.current = memberKey; void onMembers(members).catch(error => setNotice(messageOf(error))); }

    draft.current = { ...draft.current, elements: [...elements], files, camera: { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value } };

    try {
      const raw = serializeDraft(draft.current);

      invalid.current = false;

      if (raw === latest.current) return;

      editorRestoration.current.edited(); latest.current = raw; void onScene(raw).catch(error => setNotice(messageOf(error))); setStatus('Unsaved changes'); clearTimeout(timer.current);
      timer.current = setTimeout(() => { void flush(); }, 600);
    } catch (error) { invalid.current = true; clearTimeout(timer.current); setSaveError(messageOf(error)); setStatus('Not saved'); }
  }, [flush, onMembers, onScene]);

  const updateNotes = useCallback((value: PilotNotes) => {
    if (!canMutate() || !draft.current || !api) return;

    draft.current = { ...draft.current, notes: value }; setNotes(value);
    record(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
  }, [api, record, canMutate]);

  const focus = useCallback((id: string) => {
    if (!canMutate() || !api) return;

    const target = api.getSceneElements().find(element => element.id === id && !element.isDeleted);

    if (!target) { setNotice('That item was removed. Undo its deletion to follow this link.');

      return; }

    setNotice('');
    api.setActiveTool({ type: 'selection' });
    api.updateScene({ appState: { selectedElementIds: {}, activeEmbeddable: target.type === 'embeddable' ? { element: target, state: 'active' } : null } });
    api.scrollToContent(target, { fitToViewport: true, viewportZoomFactor: 0.9, maxZoom: 1, animate: false });
  }, [api, canMutate]);

  async function addSelection(open = false) {
    if (!canMutate() || !api) return;

    const continuation = editorRestoration.current.checkpoint();

    const guard = () => { if (!canMutate() || !continuation()) throw Error('Selection changed while preparing discussion context'); };

    try {
      const selected = api.getSceneElements().filter(element => !element.isDeleted && api.getAppState().selectedElementIds[element.id]);

      if (!selected.length) throw Error('Select an object, or an image and an image-aligned rectangle for a region.');

      const images = selected.filter(element => element.type === 'image');
      const rectangle = selected.find(element => element.type === 'rectangle');

      for (const element of rectangle && images.length === 1 ? images : selected) {
        const objectRevision = liveMembers.current.find(member => member.objectId === element.id)?.objectRevision;

        if (!objectRevision) throw Error('Selection membership is not ready');

        const selection: BoardSelection = { objectId: element.id, objectRevision };

        if (element.type === 'image') {
          const file = element.fileId && api.getFiles()[element.fileId];

          if (!file || file.mimeType !== 'image/png' || !file.dataURL.startsWith('data:image/png;base64,')) throw Error('Discussion images currently require PNG.');

          selection.image = { base64: file.dataURL.slice('data:image/png;base64,'.length), mimeType: 'image/png' };

          if (rectangle) {
            const bitmap = await createImageBitmap(await (await fetch(file.dataURL)).blob(), { imageOrientation: 'none' });

            try {
              guard();
              const cx = rectangle.x + rectangle.width / 2, cy = rectangle.y + rectangle.height / 2;
              const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => ({ x: cx + x * rectangle.width / 2 * Math.cos(rectangle.angle) - y * rectangle.height / 2 * Math.sin(rectangle.angle), y: cy + x * rectangle.width / 2 * Math.sin(rectangle.angle) + y * rectangle.height / 2 * Math.cos(rectangle.angle) }));

              selection.region = sourceRegion(element, bitmap, corners);
            } finally { bitmap.close(); }
          }
        }

        guard();

        if (open) { await onOpenDiscussion(selection);

          return; }

        await onAddContext(selection);
        guard();
      }

      setNotice('Added to the unsent discussion draft. Choose a destination and Send explicitly.');
    } catch (error) { setNotice(messageOf(error)); }
  }

  function arrange() {
    if (!canMutate() || !api) return;

    const elements = api.getSceneElementsIncludingDeleted();
    const images = elements.filter(element => element.type === 'image' && !element.isDeleted && SHOTS.some(id => id === element.id));
    const groups = new Map<string, string>();

    for (const stroke of elements) {
      if (stroke.type !== 'freedraw' || stroke.isDeleted || stroke.groupIds.length) continue;

      const targets = images.filter(image => image.type === 'image' && containsStroke(image, stroke));

      if (targets.length !== 1) continue;

      const image = targets[0];
      const group = image.groupIds[0] || `pilot-ink-${image.id}`;

      groups.set(image.id, group); groups.set(stroke.id, group);
    }

    if (groups.size) api.updateScene({ elements: elements.map(element => {
      const group = groups.get(element.id);

      return group && !element.groupIds.includes(group) ? newElementWith(element, { groupIds: [group, ...element.groupIds] }) : element;
    }), captureUpdate: CaptureUpdateAction.IMMEDIATELY });

    api.updateScene({ appState: { activeEmbeddable: null, selectedElementIds: {} } });
    api.setActiveTool({ type: 'selection' });
    setNotice('Ink fully inside each screenshot is grouped with it. Select a group to move or resize it.');
  }

  function reset() {
    if (!canMutate()) return;

    editorRestoration.current.edited(); loadEpoch.current++;
    clearTimeout(timer.current);
    const value = seedDraft();

    resetting.current = true;
    invalid.current = false;
    draft.current = value; latest.current = serializeDraft(value); setNotes(value.notes); setConfirmReset(false); setNotice('');
    setLoadError(''); void replaceDocument(value);
    resetting.current = false;
    // Reset pre-populates latest, so record may see equal bytes. Still announce
    // this explicit local intent to invalidate host work awaiting permission.
    void onScene(latest.current).catch(error => setNotice(messageOf(error)));
    void flush();
  }

  return <main className={`pilot pilot-dark ${controls ? 'pilot-controls' : 'pilot-quiet'}`} data-testid="review-pilot">
    <button ref={toggle} className="pilot-toggle" aria-label={controls ? 'Hide controls' : 'Show controls'} aria-expanded={controls} aria-controls="pilot-controls" onClick={() => setControls(value => !value)}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="3" fill="currentColor" /><circle cx="15" cy="17" r="3" fill="currentColor" /></svg>
    </button>
    <span role="status" className="pilot-sr-only">{loadError ? `Cannot restore the pilot: ${loadError}. Saved draft has not been replaced.` : saveError ? `Save failed: ${saveError}` : status}</span>
    <div id="pilot-controls" className="pilot-overlay" hidden={!controls}>
    <fieldset disabled={staging} className="pilot-mutations" aria-label="Editor mutations">
    {staging && <p role="status">Applying remote board. Editor changes and local saves are unavailable until restoration settles.</p>}
    {loadError ? <div className="pilot-notice" role="alert">{loadError}<button onClick={() => { setLoadError(''); setAttempt(value => value + 1); }}>Retry restore</button><button onClick={() => setConfirmReset(true)}>Reset pilot…</button></div> : <nav className="pilot-toolbar" aria-label="Review board controls">
      <button disabled={!api} onClick={() => focus(DOCUMENT_ID)}>Document</button><button disabled={!api} onClick={() => focus(QUESTION_ID)}>Question</button>
      <button disabled={!api} onClick={() => focus(SHOTS[0])}>Screenshot A</button><button disabled={!api} onClick={() => focus(SHOTS[1])}>Screenshot B</button>
      <button disabled={!api} onClick={() => { void addSelection(); }}>Add selection to discussion</button>
      <button disabled={!api} onClick={() => { void addSelection(true); }}>Open selected discussion</button>

      <span className="pilot-divider" />
      <button disabled={!api} onClick={() => { if (!canMutate()) return;

            api?.updateScene({ appState: { activeEmbeddable: null, currentItemStrokeColor: '#dc2626', currentItemStrokeWidth: 3 } }); api?.setActiveTool({ type: 'freedraw' }); setNotice('Draw inside a screenshot, then choose Arrange to attach its ink.'); }}>Pen</button>
      <button disabled={!api} onClick={() => { if (!canMutate()) return;

            api?.updateScene({ appState: { activeEmbeddable: null } }); api?.setActiveTool({ type: 'eraser' }); }}>Erase</button>
      <button disabled={!api} onClick={arrange}>Arrange / attach ink</button>
      <button disabled={!api} onClick={() => { if (canMutate() && api) api.scrollToContent(api.getSceneElements(), { fitToContent: true, animate: false }); }}>Fit board</button>
      <button onClick={() => { void flush(); }}>Save draft</button><button onClick={() => { if (canMutate()) setConfirmReset(true); }}>Reset…</button>
    </nav>}
    {saveError && <div className="pilot-notice" role="alert">Save failed: {saveError} <button onClick={() => { void flush(); }}>Retry save</button></div>}
    {notice && <div className="pilot-notice" role="status">{notice}<button aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
    {confirmReset && <div className="pilot-notice" role="alert"><span>Replace this draft with the sample board?</span><button onClick={reset}>Replace saved pilot</button><button onClick={() => setConfirmReset(false)}>Cancel</button></div>}
    </fieldset>
    <nav aria-label="Application navigation"><button onClick={() => { void onOpenDiscussion(); }}>Open discussion</button><button onClick={() => { void onNavigate(); }}>Return to app</button></nav>
    </div>
    {/* Keep the dark backing outside the renderer's theme filter. Pinned
        Excalidraw has no supported link-handle visibility API; preserve links. */}
    {initial && notes && !loadError && <section ref={canvas} className="pilot-canvas" aria-label="Review canvas">
      <Excalidraw key={rendererGeneration} excalidrawAPI={value => {
        if (rendererGeneration !== rendererOwner.current) return;

        setApi(value);

        if (rendererReady.current?.generation === rendererGeneration) { rendererReady.current.resolve(true); rendererReady.current = null; }
      }} theme="dark" zenModeEnabled={!controls} UIOptions={{ canvasActions: { toggleTheme: false, changeViewBackgroundColor: false, loadScene: false, saveToActiveFile: false, export: false, clearCanvas: false } }} initialData={{ elements: initial.elements, files: initial.files, appState: { scrollX: initial.camera.scrollX, scrollY: initial.camera.scrollY, zoom: { value: initial.camera.zoom as AppState['zoom']['value'] }, currentItemFontFamily: 2, viewBackgroundColor: 'transparent' } }}
        onChange={(elements, state, files) => { if (rendererGeneration === rendererOwner.current) record(elements, state, files); }} validateEmbeddable={permittedCard} autoFocus={false} handleKeyboardGlobally={false}
        renderEmbeddable={element => {
          const props = { notes, update: updateNotes, focus, notice: setNotice };

          if (element.id === DOCUMENT_ID) return <DocumentCard {...props} />;

          if (element.id === QUESTION_ID) return <QuestionCard {...props} />;

          return <div className="pilot-card">Unknown pilot card</div>;
        }}>
      </Excalidraw>
    </section>}
  </main>;
}
