import { convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { BinaryFiles, DataURL } from '@excalidraw/excalidraw/types';
import type { FileId } from '@excalidraw/excalidraw/element/types';
import { DOCUMENT_ID, QUESTION_ID, SHOTS, cardUrl, emptyNotes } from './model';
import type { PilotDraft } from './model';

/** Controlled screenshots generated locally; no private captures or remote assets. */
function screenshot(title: string, picker: boolean): DataURL {
  const rows = picker
    ? '<rect x="38" y="96" width="484" height="60" rx="10" fill="#dbeafe"/><text x="56" y="121">main</text><text x="56" y="143" class="muted">acme / workspace-tools</text><rect x="38" y="168" width="484" height="60" rx="10" fill="#f1f5f9"/><text x="56" y="193">design-review</text><text x="56" y="215" class="muted">acme / mobile</text><rect x="338" y="254" width="184" height="34" rx="8" fill="#1d4ed8"/><text x="353" y="277" fill="white">Use workspace →</text>'
    : '<rect x="186" y="92" width="336" height="45" rx="12" fill="#dbeafe"/><text x="203" y="120">Review the workspace picker</text><text x="38" y="171">The draft stays with this chat.</text><rect x="38" y="194" width="350" height="12" rx="6" fill="#e2e8f0"/><rect x="38" y="217" width="280" height="12" rx="6" fill="#e2e8f0"/><rect x="28" y="252" width="504" height="42" rx="12" fill="#f1f5f9"/><text x="44" y="279" class="muted">Ask a follow-up…</text><circle cx="507" cy="273" r="14" fill="#1d4ed8"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="320" viewBox="0 0 560 320"><style>text{font:16px system-ui,sans-serif;fill:#172033}.muted{font-size:13px;fill:#475569}</style><rect width="560" height="320" rx="16" fill="white"/><rect width="560" height="64" rx="16" fill="#f1f5f9"/><text x="28" y="38" style="font-weight:700">${title}</text><text x="377" y="38" class="muted">CONTROLLED SAMPLE</text>${rows}</svg>`;

  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}` as DataURL;
}

export function seedDraft(): PilotDraft {
  const files: BinaryFiles = {};

  SHOTS.forEach((id, index) => {
    files[id] = { id: id as FileId, mimeType: 'image/svg+xml', dataURL: screenshot(index ? 'B · Workspace picker' : 'A · Conversation', index === 1), created: 1 };
  });
  // The public converter only accepts complete embeddables. Build their common
  // element fields with its supported rectangle constructor, then specialize.
  const cards = convertToExcalidrawElements([
    { type: 'rectangle', id: DOCUMENT_ID, x: 0, y: 0, width: 360, height: 570, link: cardUrl(DOCUMENT_ID), customData: { kind: 'pilot-document' } },
    { type: 'rectangle', id: QUESTION_ID, x: 0, y: 610, width: 360, height: 420, link: cardUrl(QUESTION_ID), customData: { kind: 'pilot-question' } },
  ], { regenerateIds: false }).map(element => ({ ...element, type: 'embeddable' as const }));
  const elements = [ ...cards, ...convertToExcalidrawElements(SHOTS.map((id, index) => ({ type: 'image' as const, id, fileId: id as FileId, x: 430, y: index * 390, width: 560, height: 320, status: 'saved' as const, scale: [1, 1] as [number, number], customData: { kind: 'pilot-screenshot' } })), { regenerateIds: false }) ];

  return { version: 1, board: 'controlled-review-pilot', notes: emptyNotes(), elements, files, camera: { scrollX: 30, scrollY: 30, zoom: 0.7 } };
}
