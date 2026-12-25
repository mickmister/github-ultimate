import type { BoardContext, DiscussionBoard } from '../chat/contracts';

export type ContextPixels = { original: string; crop?: string };
const uri = (image: { mimeType: string; base64: string }) => `data:${image.mimeType};base64,${image.base64}`;

/** One current selection, current board authority, no independent pixel snapshot. */
export class ContextPreview {
  private generation = 0;
  constructor(private publish: (pixels?: ContextPixels) => void) {}
  clear() { this.generation++; this.publish(undefined); }
  async show(board: DiscussionBoard | undefined, context?: BoardContext) {
    this.clear();
    const generation = this.generation;

    if (!board || !context?.source) return;

    try {
      const original = await board.read(context, 'original');

      if (generation !== this.generation) return;

      const crop = context.region ? await board.read(context, 'crop') : undefined;

      if (generation === this.generation) this.publish({ original: uri(original), crop: crop && uri(crop) });
    } catch { if (generation === this.generation) this.publish(undefined); }
  }
}
