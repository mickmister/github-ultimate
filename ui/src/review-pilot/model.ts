import { z } from 'zod';
import type { ExcalidrawElement, ExcalidrawFreeDrawElement, ExcalidrawImageElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';

export const PILOT_KEY = 'alohak.excalidraw-pilot.v1';
export const DOCUMENT_REVISION = 'sample-review-v1';
export const CARD_ORIGIN = 'https://alohak.invalid';
export const DOCUMENT_ID = 'pilot-document';
export const QUESTION_ID = 'pilot-question';
export const SHOTS = ['pilot-chat-image', 'pilot-picker-image'] as const;
export const PARAGRAPHS = [
  'Keep the conversation in view while choosing a workspace. The picker should show the workspace name and repository together, so similar names remain easy to distinguish.',
  'On a phone, the composer must stay above the keyboard. After choosing a workspace, return to the same conversation without losing the draft.',
] as const;
const highlightSchema = z.object({
  paragraph: z.number().int().min(0).max(PARAGRAPHS.length - 1),
  start: z.number().int().nonnegative(), end: z.number().int().positive(), quote: z.string().max(2000),
}).strict().refine(h => h.end > h.start && PARAGRAPHS[h.paragraph].slice(h.start, h.end) === h.quote, 'Highlight no longer matches its source');
export type Highlight = z.infer<typeof highlightSchema>;
export const notesSchema = z.object({
  revision: z.literal(DOCUMENT_REVISION), highlights: z.array(highlightSchema).max(100),
  comment: z.string().max(8000), answer: z.enum(['', 'ready', 'revise']), reason: z.string().max(8000),
}).strict();
export type PilotNotes = z.infer<typeof notesSchema>;
export const emptyNotes = (): PilotNotes => ({ revision: DOCUMENT_REVISION, highlights: [], comment: '', answer: '', reason: '' });
// Structural boundary for the pinned 0.18.1 serialized element contract. This is
// not an upstream restore/normalization pass: reject bad known fields before any
// editor mounts, and preserve legitimate optional/extension data byte-for-byte in
// storage until the user edits. Unknown customData is opaque JSON, not editor state.
const finite = z.number().finite();
const point = z.tuple([finite, finite]);
const nullableId = z.string().nullable();
const binding = z.object({ elementId: z.string(), focus: finite, gap: finite, fixedPoint: point.optional() });
const arrowhead = z.enum(['arrow', 'bar', 'dot', 'circle', 'circle_outline', 'triangle', 'triangle_outline', 'diamond', 'diamond_outline', 'crowfoot_one', 'crowfoot_many', 'crowfoot_one_or_many']).nullable();
const commonElement = z.object({
  id: z.string().min(1), x: finite, y: finite, width: finite.nonnegative(), height: finite.nonnegative(), angle: finite,
  strokeColor: z.string(), backgroundColor: z.string(), fillStyle: z.enum(['hachure', 'cross-hatch', 'solid', 'zigzag']),
  strokeWidth: finite.nonnegative(), strokeStyle: z.enum(['solid', 'dashed', 'dotted']), roughness: finite, opacity: finite,
  seed: finite, version: finite, versionNonce: finite, updated: finite,
  isDeleted: z.boolean(), locked: z.boolean(), groupIds: z.array(z.string()), frameId: nullableId,
  index: nullableId.optional(), link: nullableId,
  boundElements: z.array(z.object({ id: z.string(), type: z.enum(['arrow', 'text']) })).nullable(),
  roundness: z.object({ type: z.union([z.literal(1), z.literal(2), z.literal(3)]), value: finite.optional() }).nullable(),
  customData: z.record(z.string(), z.unknown()).optional(),
});
const linear = {
  points: z.array(point).min(1), lastCommittedPoint: point.nullable(),
  startBinding: binding.nullable(), endBinding: binding.nullable(), startArrowhead: arrowhead, endArrowhead: arrowhead,
};
const elementStructure = z.discriminatedUnion('type', [
  commonElement.extend({ type: z.enum(['selection', 'rectangle', 'diamond', 'ellipse', 'embeddable', 'iframe']) }),
  commonElement.extend({ type: z.enum(['frame', 'magicframe']), name: nullableId }),
  commonElement.extend({ type: z.literal('line'), ...linear }),
  commonElement.extend({ type: z.literal('arrow'), ...linear, elbowed: z.boolean().optional(),
    fixedSegments: z.array(z.object({ start: point, end: point, index: z.number().int().nonnegative() })).nullable().optional(),
    startIsSpecial: z.boolean().nullable().optional(), endIsSpecial: z.boolean().nullable().optional(),
  }),
  commonElement.extend({ type: z.literal('freedraw'), points: z.array(point).min(1), pressures: z.array(finite), simulatePressure: z.boolean(), lastCommittedPoint: point.nullable() }),
  commonElement.extend({ type: z.literal('image'), fileId: nullableId, status: z.enum(['pending', 'saved', 'error']), scale: point,
    crop: z.object({ x: finite, y: finite, width: finite.positive(), height: finite.positive(), naturalWidth: finite.positive(), naturalHeight: finite.positive() }).nullable(),
  }),
  commonElement.extend({ type: z.literal('text'), text: z.string(), originalText: z.string(), fontSize: finite.positive(), fontFamily: finite,
    textAlign: z.enum(['left', 'center', 'right']), verticalAlign: z.enum(['top', 'middle', 'bottom']),
    containerId: nullableId, autoResize: z.boolean(), lineHeight: finite.positive(),
  }),
]);
const elementSchema = z.custom<ExcalidrawElement>(value => {
  const result = elementStructure.safeParse(value);
  if (!result.success) return false;
  const el = result.data;
  if (el.type === 'arrow' && el.elbowed && [el.startBinding, el.endBinding].some(b => b && !b.fixedPoint)) return false;
  if (el.id === DOCUMENT_ID && (el.type !== 'embeddable' || el.link !== cardUrl(DOCUMENT_ID))) return false;
  if (el.id === QUESTION_ID && (el.type !== 'embeddable' || el.link !== cardUrl(QUESTION_ID))) return false;
  if (SHOTS.some(id => id === el.id) && el.type !== 'image') return false;
  return true;
}, 'Invalid canvas element');
const draftSchema = z.object({
  version: z.literal(1), board: z.literal('controlled-review-pilot'), notes: notesSchema,
  elements: z.array(elementSchema).max(3000),
  files: z.record(z.string(), z.object({
    id: z.string(), mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']),
    dataURL: z.string().startsWith('data:image/'), created: z.number(), lastRetrieved: z.number().optional(),
  })),
  camera: z.object({ scrollX: z.number().finite(), scrollY: z.number().finite(), zoom: z.number().min(0.1).max(30) }),
}).strict().refine(value => new Set(value.elements.map(el => el.id)).size === value.elements.length, 'Duplicate scene IDs');
export type PilotDraft = Omit<z.infer<typeof draftSchema>, 'files'> & { files: BinaryFiles };
export const MAX_DRAFT_BYTES = 4 * 1024 * 1024;
export function parseDraft(raw: string): PilotDraft {
  if (new TextEncoder().encode(raw).length > MAX_DRAFT_BYTES) throw Error('Pilot draft exceeds the 4 MiB limit.');
  return draftSchema.parse(JSON.parse(raw)) as PilotDraft;
}
export function serializeDraft(draft: PilotDraft): string {
  draftSchema.parse(draft);
  const raw = JSON.stringify(draft);
  if (new TextEncoder().encode(raw).length > MAX_DRAFT_BYTES) throw Error('Pilot draft exceeds the 4 MiB limit. Remove large imported images before saving.');
  return raw;
}
export function cardUrl(id: string) { return `${CARD_ORIGIN}/review-pilot/${id}`; }
export function permittedCard(url: string) { return url === cardUrl(DOCUMENT_ID) || url === cardUrl(QUESTION_ID); }

/** All stroke points must be inside one image, including when the image is rotated. */
export function containsStroke(image: ExcalidrawImageElement, stroke: ExcalidrawFreeDrawElement): boolean {
  const cx = image.x + image.width / 2, cy = image.y + image.height / 2;
  const sx = stroke.x + stroke.width / 2, sy = stroke.y + stroke.height / 2;
  return stroke.points.length > 0 && stroke.points.every(([px, py]) => {
    const dx = stroke.x + px - sx, dy = stroke.y + py - sy;
    const x = sx + dx * Math.cos(stroke.angle) - dy * Math.sin(stroke.angle) - cx;
    const y = sy + dx * Math.sin(stroke.angle) + dy * Math.cos(stroke.angle) - cy;
    const localX = x * Math.cos(image.angle) + y * Math.sin(image.angle);
    const localY = -x * Math.sin(image.angle) + y * Math.cos(image.angle);
    return Math.abs(localX) <= image.width / 2 && Math.abs(localY) <= image.height / 2;
  });
}

/** Serialize/coalesce bridge writes. An older, slower save cannot overwrite a newer edit. */
export class DraftWriter {
  private pending?: string;
  private running?: Promise<string>;
  private write: (raw: string) => Promise<void>;
  constructor(write: (raw: string) => Promise<void>) { this.write = write; }
  save(raw: string): Promise<string> {
    this.pending = raw;
    if (!this.running) {
      this.running = this.drain().finally(() => { this.running = undefined; });
    }
    return this.running;
  }
  private async drain() {
    let written = '';
    while (this.pending !== undefined) {
      const raw = this.pending;
      this.pending = undefined;
      await this.write(raw);
      written = raw;
    }
    return written;
  }
}
