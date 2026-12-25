import { z } from 'zod';
import type { ExcalidrawElement, ExcalidrawFreeDrawElement, ExcalidrawImageElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';

export * from '../../../src/pilot-scene.ts';
import { parseDraft as parsePortableDraft, serializeDraft as serializePortableDraft, type PilotDraft as PortableDraft } from '../../../src/pilot-scene.ts';

export type PilotDraft = Omit<PortableDraft, 'elements' | 'files'> & { elements: ExcalidrawElement[]; files: BinaryFiles };
// Brand the validated serialized contract only at the editor adapter boundary.
const editorDraft = z.custom<PilotDraft>(value => { serializePortableDraft(value);

  return true; });

export function parseDraft(raw: string): PilotDraft { return editorDraft.parse(parsePortableDraft(raw)); }

export function serializeDraft(draft: PilotDraft): string { return serializePortableDraft(draft); }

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
  async settled(): Promise<void> { await this.running; }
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
