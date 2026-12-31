import { expect, test } from 'vitest';
import { RendererBaseline } from '../ui/src/review-pilot/renderer-baseline';
import type { PilotDraft } from '../src/pilot-scene';

// Deliberately small representations: tests exercise the adapter, not a schema
// canonicalizer. Production supplies the pinned public restoreElements output.
const original = { id: 'image', type: 'image', isDeleted: true, boundElements: null, version: 2, fileId: 'file', x: 10 };
const normalized = { ...original, boundElements: [] };
const file = { id: 'file', dataURL: 'data:image/png;base64,original', mimeType: 'image/png', created: 1 };

function fixture() {
  const draft = { elements: [original], files: { file } } as unknown as PilotDraft;

  return { draft, baseline: new RendererBaseline(draft, [normalized] as unknown as PilotDraft['elements']) };
}

test('repeated normalized output retains exact deleted element and complete original bytes without aliasing', () => {
  const { baseline, draft } = fixture();

  for (let i = 0; i < 3; i++) {
    const result = baseline.reconcile([normalized] as unknown as PilotDraft['elements'], draft.files);

    expect(result).toEqual(draft);
    (result.elements[0] as unknown as { x: number }).x = 999;
    expect(original.x).toBe(10);
  }
});
test('same-order index synchronization permits its upstream bookkeeping bump, not content changes', () => {
  const { draft } = fixture();
  const indexed = { ...normalized, index: 'a0', version: 3, versionNonce: 123, updated: 999 };
  const baseline = new RendererBaseline(draft, [indexed] as unknown as PilotDraft['elements']);

  expect(baseline.reconcile([indexed] as unknown as PilotDraft['elements'], draft.files)).toEqual(draft);
  const later = { ...indexed, versionNonce: 456 };

  expect(baseline.reconcile([later] as unknown as PilotDraft['elements'], draft.files).elements).toEqual([later]);
});
test('first output can already contain a real edit; never learn arbitrary first output as normalization', () => {
  const { baseline, draft } = fixture();
  const edited = { ...normalized, isDeleted: false, version: 3, x: 25 };

  expect(baseline.reconcile([edited] as unknown as PilotDraft['elements'], draft.files).elements).toEqual([edited]);
  expect(baseline.reconcile([normalized] as unknown as PilotDraft['elements'], draft.files).elements).toEqual([normalized]);
});
test('binding/source edits without a version bump are real; metadata and file replacement/removal persist', () => {
  const { baseline, draft } = fixture();
  const changed = { ...normalized, fileId: 'replacement' };
  const files = { file: { ...file, dataURL: 'data:image/png;base64,new', lastRetrieved: 5 } } as unknown as PilotDraft['files'];

  expect(baseline.reconcile([changed] as unknown as PilotDraft['elements'], files)).toEqual({ elements: [changed], files });
  expect(baseline.reconcile([], {})).toEqual({ elements: [], files: {} });
  expect(baseline.reconcile([normalized] as unknown as PilotDraft['elements'], draft.files).elements).toEqual([normalized]);
});
test('unrelated new elements, order, camera/note callers cannot retire untouched element representation', () => {
  const { baseline, draft } = fixture();
  const added = { ...normalized, id: 'added', isDeleted: false };
  const result = baseline.reconcile([added, normalized] as unknown as PilotDraft['elements'], draft.files);

  expect(result.elements).toEqual([added, original]);
  expect(baseline.reconcile([normalized] as unknown as PilotDraft['elements'], draft.files).elements).toEqual([original]);
});
test('membership loss or content repair during initial restoration is an explicit inconsistency', () => {
  const { draft } = fixture();

  expect(() => new RendererBaseline(draft, [])).toThrow('complete authoritative scene');

  for (const change of [{ x: 999 }, { fileId: 'other' }, { isDeleted: false }, { boundElements: [{ id: 'other', type: 'arrow' }] }]) {
    expect(() => new RendererBaseline(draft, [{ ...normalized, ...change }] as unknown as PilotDraft['elements'])).toThrow('authoritative content');
  }
});
