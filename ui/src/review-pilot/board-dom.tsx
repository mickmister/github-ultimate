'use dom';

import { cropPNG } from './image-pixels';
import { sourceRegion } from './image-region';
import { imageSourceIdentity } from './source-identity';
import type { BoardMember, BoardSelection, PixelRequest } from './discussion-boundary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CaptureUpdateAction, Excalidraw, MainMenu, newElementWith } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { DocumentCard, QuestionCard } from './cards';
import { DOCUMENT_ID, QUESTION_ID, SHOTS, DraftWriter, containsStroke, parseDraft, permittedCard, serializeDraft } from './model';
import type { PilotDraft, PilotNotes } from './model';
import { seedDraft } from './seed';
import '@excalidraw/excalidraw/index.css';
import './pilot.css';

type Props = {
  dom?: import('expo/dom').DOMProps;
  dark?: boolean;
  pixelRequest?: PixelRequest;
  onPixels: (id: string, base64: string, error: string) => Promise<void>;
  onMembers: (members: BoardMember[]) => Promise<void>;
  onAddContext: (selection: BoardSelection) => Promise<void>;
  loadDraft: () => Promise<string | null>;
  saveDraft: (raw: string) => Promise<void>;
};
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Draft storage is unavailable.';

export default function ReviewBoard({ loadDraft, saveDraft, dark = false, pixelRequest, onPixels, onMembers, onAddContext }: Props) {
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
  const writer = useMemo(() => new DraftWriter(saveDraft), [saveDraft]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const raw = latest.current;
    if (invalid.current || !raw || raw === saved.current) return;
    if (alive.current) setStatus('Saving…');
    try {
      const written = await writer.save(raw);
      saved.current = written;
      if (alive.current && !invalid.current) { setSaveError(''); setStatus(written === latest.current ? 'Saved on this device' : 'Unsaved changes'); }
    } catch (error) {
      if (alive.current) { setSaveError(messageOf(error)); setStatus('Not saved'); }
    }
  }, [writer]);

  useEffect(() => {
    let current = true;
    void loadDraft().then(raw => {
      if (!current) return;
      const value = raw ? parseDraft(raw) : seedDraft();
      draft.current = value; latest.current = serializeDraft(value); saved.current = raw ? latest.current : '';
      setNotes(value.notes); setInitial(value); setStatus(raw ? 'Restored on this device' : 'New pilot draft');
    }).catch(error => { if (current) setLoadError(messageOf(error)); });
    return () => { current = false; };
  }, [loadDraft, attempt]);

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

  const record = useCallback((elements: readonly ExcalidrawElement[], state: AppState, files: BinaryFiles) => {
    if (!draft.current || resetting.current) return;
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
      latest.current = raw; setStatus('Unsaved changes'); clearTimeout(timer.current);
      timer.current = setTimeout(() => { void flush(); }, 600);
    } catch (error) { invalid.current = true; clearTimeout(timer.current); setSaveError(messageOf(error)); setStatus('Not saved'); }
  }, [flush, onMembers]);

  const updateNotes = useCallback((value: PilotNotes) => {
    if (!draft.current || !api) return;
    draft.current = { ...draft.current, notes: value }; setNotes(value);
    record(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
  }, [api, record]);

  const focus = useCallback((id: string) => {
    if (!api) return;
    const target = api.getSceneElements().find(element => element.id === id && !element.isDeleted);
    if (!target) { setNotice('That item was removed. Undo its deletion to follow this link.'); return; }
    setNotice('');
    api.setActiveTool({ type: 'selection' });
    api.updateScene({ appState: { selectedElementIds: {}, activeEmbeddable: target.type === 'embeddable' ? { element: target, state: 'active' } : null } });
    api.scrollToContent(target, { fitToViewport: true, viewportZoomFactor: 0.9, maxZoom: 1, animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
  }, [api]);

  async function addSelection() {
    if (!api) return;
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
              const cx = rectangle.x + rectangle.width / 2, cy = rectangle.y + rectangle.height / 2;
              const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) => ({ x: cx + x * rectangle.width / 2 * Math.cos(rectangle.angle) - y * rectangle.height / 2 * Math.sin(rectangle.angle), y: cy + x * rectangle.width / 2 * Math.sin(rectangle.angle) + y * rectangle.height / 2 * Math.cos(rectangle.angle) }));
              selection.region = sourceRegion(element, bitmap, corners);
            } finally { bitmap.close(); }
          }
        }
        await onAddContext(selection);
      }
      setNotice('Added to the unsent discussion draft. Choose a destination and Send explicitly.');
    } catch (error) { setNotice(messageOf(error)); }
  }

  function arrange() {
    if (!api) return;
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
    clearTimeout(timer.current);
    const value = seedDraft();
    resetting.current = true;
    invalid.current = false;
    draft.current = value; latest.current = serializeDraft(value); setNotes(value.notes); setConfirmReset(false); setNotice('');
    if (api) {
      api.resetScene(); api.addFiles(Object.values(value.files));
      api.updateScene({ elements: value.elements, appState: { scrollX: value.camera.scrollX, scrollY: value.camera.scrollY, zoom: { value: value.camera.zoom as AppState['zoom']['value'] } }, captureUpdate: CaptureUpdateAction.NEVER });
      api.history.clear();
    } else { setLoadError(''); setInitial(value); }
    resetting.current = false;
    // Read the completed replacement scene, never the intermediate resetScene callback.
    if (api) record(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
    void flush();
  }

  if (loadError) return <main className="pilot pilot-load-error"><h1>Cannot restore the pilot</h1><p role="alert">{loadError}</p><p>Your saved draft has not been replaced.</p><button onClick={() => { setLoadError(''); setAttempt(value => value + 1); }}>Retry restore</button><button onClick={() => setConfirmReset(true)}>Reset pilot…</button>{confirmReset && <div role="alert"><p>Replace the saved pilot with sample content?</p><button onClick={reset}>Replace saved pilot</button><button onClick={() => setConfirmReset(false)}>Cancel</button></div>}</main>;
  if (!initial || !notes) return <main className="pilot pilot-loading" role="status">Loading review board…</main>;
  return <main className={`pilot ${dark ? 'pilot-dark' : ''}`} data-testid="review-pilot">
    <header className="pilot-heading"><h1>Review canvas <span>Pilot</span></h1><span role="status" className="pilot-save-status">{status}</span></header>
    <nav className="pilot-toolbar" aria-label="Review board controls">
      <button disabled={!api} onClick={() => focus(DOCUMENT_ID)}>Document</button><button disabled={!api} onClick={() => focus(QUESTION_ID)}>Question</button>
      <button disabled={!api} onClick={() => focus(SHOTS[0])}>Screenshot A</button><button disabled={!api} onClick={() => focus(SHOTS[1])}>Screenshot B</button>
      <button disabled={!api} onClick={() => { void addSelection(); }}>Add selection to discussion</button>
      <span className="pilot-divider" />
      <button disabled={!api} onClick={() => { api?.updateScene({ appState: { activeEmbeddable: null, currentItemStrokeColor: '#dc2626', currentItemStrokeWidth: 3 } }); api?.setActiveTool({ type: 'freedraw' }); setNotice('Draw inside a screenshot, then choose Arrange to attach its ink.'); }}>Pen</button>
      <button disabled={!api} onClick={() => { api?.updateScene({ appState: { activeEmbeddable: null } }); api?.setActiveTool({ type: 'eraser' }); }}>Erase</button>
      <button disabled={!api} onClick={arrange}>Arrange / attach ink</button>
      <button disabled={!api} onClick={() => { if (api) api.scrollToContent(api.getSceneElements(), { fitToContent: true, animate: false }); }}>Fit board</button>
      <button onClick={() => { void flush(); }}>Save draft</button><button onClick={() => setConfirmReset(true)}>Reset…</button>
    </nav>
    <p className="pilot-caption">Controlled sample · Draft stays on this device · Open Document or Question to interact</p>
    {saveError && <div className="pilot-notice" role="alert">Save failed: {saveError} <button onClick={() => { void flush(); }}>Retry save</button></div>}
    {notice && <div className="pilot-notice" role="status">{notice}<button aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
    {confirmReset && <div className="pilot-notice" role="alert"><span>Replace this draft with the sample board?</span><button onClick={reset}>Replace saved pilot</button><button onClick={() => setConfirmReset(false)}>Cancel</button></div>}
    <section className="pilot-canvas" aria-label="Review canvas">
      <Excalidraw excalidrawAPI={setApi} theme={dark ? 'dark' : 'light'} initialData={{ elements: initial.elements, files: initial.files, appState: { scrollX: initial.camera.scrollX, scrollY: initial.camera.scrollY, zoom: { value: initial.camera.zoom as AppState['zoom']['value'] }, currentItemFontFamily: 2, viewBackgroundColor: dark ? '#161b26' : '#f5f7fb' } }}
        onChange={record} validateEmbeddable={permittedCard} autoFocus={false} handleKeyboardGlobally={false}
        renderEmbeddable={element => {
          const props = { notes, update: updateNotes, focus, notice: setNotice };
          if (element.id === DOCUMENT_ID) return <DocumentCard {...props} />;
          if (element.id === QUESTION_ID) return <QuestionCard {...props} />;
          return <div className="pilot-card">Unknown pilot card</div>;
        }}>
        <MainMenu><MainMenu.DefaultItems.ToggleTheme /><MainMenu.DefaultItems.ChangeCanvasBackground /></MainMenu>
      </Excalidraw>
    </section>
  </main>;
}
