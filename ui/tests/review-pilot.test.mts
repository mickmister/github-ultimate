import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DraftWriter, emptyNotes, parseDraft, serializeDraft, MAX_DRAFT_BYTES, PARAGRAPHS, permittedCard, cardUrl, DOCUMENT_ID } from '../src/review-pilot/model.ts';

const draft = () => ({ version: 1 as const, board: 'controlled-review-pilot' as const, notes: emptyNotes(), elements: [], files: {}, camera: { scrollX: 0, scrollY: 0, zoom: 1 } });

void test('roundtrip semantic draft, exact source pins and bounded storage', () => {
  const value = draft();

  value.notes.comment = 'Retained comment'; value.notes.answer = 'revise';
  value.notes.highlights.push({ paragraph: 0, start: 0, end: 4, quote: PARAGRAPHS[0].slice(0, 4) });
  assert.deepEqual(parseDraft(serializeDraft(value)), value);
  assert.throws(() => parseDraft('{broken'));
  assert.throws(() => parseDraft(JSON.stringify({ ...value, notes: { ...value.notes, revision: 'other' } })));
  value.notes.highlights[0].quote = 'wrong source';
  assert.throws(() => serializeDraft(value));
  assert.throws(() => parseDraft('é'.repeat(MAX_DRAFT_BYTES / 2 + 1)), /4 MiB/);
  assert.equal(permittedCard(cardUrl(DOCUMENT_ID)), true);
  assert.equal(permittedCard('https://example.com'), false);
});
// Captured through the actual exported editor: cards, two images and a real
// pointer-drawn stroke. Not an empty scene or a hand-written element stub.
const realScene = JSON.parse(readFileSync(new URL('./real-pilot-scene.json', import.meta.url), 'utf8'));

void test('real serialized editor elements roundtrip, reject malformed nested structures before restore', () => {
  assert.deepEqual(parseDraft(JSON.stringify(realScene)), realScene);
  const cases: [string, string, unknown][] = [
    ['embeddable', 'boundElements', {}], ['embeddable', 'boundElements', [{ id: 4, type: 'arrow' }]],
    ['embeddable', 'frameId', {}], ['embeddable', 'groupIds', [null]], ['embeddable', 'roundness', { type: 2, value: {} }],
    ['embeddable', 'locked', 'no'], ['embeddable', 'link', {}], ['embeddable', 'index', []],
    ['freedraw', 'points', [[1, {}]]], ['freedraw', 'pressures', [{}]], ['freedraw', 'lastCommittedPoint', {}], ['freedraw', 'simulatePressure', []],
    ['image', 'scale', [1]], ['image', 'crop', { x: 0 }], ['image', 'status', {}], ['image', 'fileId', {}],
  ];

  for (const [type, field, value] of cases) {
    const broken = structuredClone(realScene);

    broken.elements.find((e: { type: string }) => e.type === type)[field] = value;
    assert.throws(() => parseDraft(JSON.stringify(broken)), /Invalid canvas element/, `${type}.${field}`);
  }

  // Legitimate nullable file IDs/crops and opaque optional customData are retained.
  const optional = structuredClone(realScene);
  const image = optional.elements.find((e: { type: string }) => e.type === 'image');

  image.fileId = null; image.crop = { x: 0, y: 0, width: 20, height: 10, naturalWidth: 560, naturalHeight: 320 };
  image.customData = { arbitrary: { nested: ['retained'] } };
  assert.deepEqual(parseDraft(JSON.stringify(optional)), optional);
  // Derive remaining pinned editor types from the captured common structure.
  const base = { ...realScene.elements[0], id: 'other', link: null };
  const line = { ...base, type: 'arrow', elbowed: true, points: [[0, 0], [100, 0]], lastCommittedPoint: null,
    startBinding: { elementId: 'pilot-chat-image', focus: 0, gap: 1, fixedPoint: [0.5, 0] }, endBinding: null,
    startArrowhead: null, endArrowhead: 'arrow', fixedSegments: [{ start: [0, 0], end: [100, 0], index: 1 }], startIsSpecial: null, endIsSpecial: false };

  for (const element of [line, { ...base, type: 'frame', name: null }, { ...base, type: 'text', text: 'Text', originalText: 'Text', fontSize: 20, fontFamily: 2, textAlign: 'left', verticalAlign: 'top', containerId: null, autoResize: true, lineHeight: 1.25 }]) {
    const sample = { ...realScene, elements: [...realScene.elements, element] };

    assert.deepEqual(parseDraft(JSON.stringify(sample)), sample);
  }

  for (const patch of [{ startBinding: {} }, { endBinding: { elementId: [], focus: 0, gap: 0 } }, { startBinding: { elementId: 'x', focus: 0, gap: 0, fixedPoint: {} } }, { fixedSegments: [{}] }]) {
    assert.throws(() => parseDraft(JSON.stringify({ ...realScene, elements: [...realScene.elements, { ...line, ...patch }] })));
  }
});
void test('bridge serializes slow writes and acknowledges the actual last write', async () => {
  const writes: string[] = []; let release!: () => void;
  const writer = new DraftWriter(async raw => { writes.push(raw);

    if (raw === 'first') await new Promise<void>(r => { release = r; }); });
  const first = writer.save('first'); const second = writer.save('second'); const third = writer.save('third');
  let settled = false;
  const staging = writer.settled().then(() => { settled = true; });

  await Promise.resolve(); assert.equal(settled, false);
  assert.deepEqual(writes, ['first']); release();
  assert.deepEqual(await Promise.all([first, second, third]), ['third', 'third', 'third']);
  await staging; assert.equal(settled, true);
  assert.deepEqual(writes, ['first', 'third']);
});
void test('failed storage retains retry capability and does not run overlapping writes', async () => {
  let fail = true; const writes: string[] = [];
  const writer = new DraftWriter(async raw => { if (fail) throw Error('blocked');

    writes.push(raw); });

  await assert.rejects(writer.save('draft'), /blocked/); fail = false;
  assert.equal(await writer.save('newest'), 'newest'); assert.deepEqual(writes, ['newest']);
});
