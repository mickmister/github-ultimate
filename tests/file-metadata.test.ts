import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseDraft, serializeDraft } from '../src/pilot-scene';
import { RendererBaseline } from '../ui/src/review-pilot/renderer-baseline';

const scene = () => JSON.parse(readFileSync(new URL('../ui/tests/real-pilot-scene.json', import.meta.url), 'utf8'));

test('all selected pinned file fields survive parsing, serialization and detached snapshots', () => {
  const value = scene();

  for (const file of Object.values(value.files) as any[]) { file.version = 7; file.lastRetrieved = 123; }

  expect(parseDraft(serializeDraft(value))).toEqual(value);

  for (const file of Object.values(value.files) as any[]) { delete file.version; delete file.lastRetrieved; }

  expect(parseDraft(serializeDraft(value))).toEqual(value);
});
test('known metadata is validated, not arbitrary unvalidated authority; image/size boundary remains', () => {
  for (const field of ['created', 'lastRetrieved', 'version']) for (const bad of ['7', null, {}, [], Infinity, NaN]) {
    const value = scene();

    (Object.values(value.files)[0] as any)[field] = bad;
    expect(() => serializeDraft(value), `${field}:${String(bad)}`).toThrow();
  }

  const value = scene(), file = Object.values(value.files)[0] as any;

  file.mimeType = 'application/octet-stream'; expect(() => serializeDraft(value)).toThrow();
  file.mimeType = 'image/png'; file.dataURL = 'https://example.com/image.png'; expect(() => serializeDraft(value)).toThrow();
  file.dataURL = 'data:image/png;base64,test'; file.untrustedAuthority = { arbitrary: true };
  expect((Object.values(parseDraft(JSON.stringify(value)).files)[0] as any).untrustedAuthority).toBeUndefined();
});
test('later optional metadata changes/removal and real source replacements remain admissible', () => {
  const value = parseDraft(serializeDraft(scene()));
  const baseline = new RendererBaseline(value, value.elements);
  const files = structuredClone(value.files), id = Object.keys(files)[0];

  files[id].version = 8; files[id].lastRetrieved = 456;
  expect(baseline.reconcile(value.elements, files).files).toEqual(files);
  delete files[id].lastRetrieved; files[id].version = 9;
  expect(parseDraft(serializeDraft({ ...value, files })).files).toEqual(files);
  expect(baseline.reconcile(value.elements, files).files).toEqual(files);
  files[id].dataURL = 'data:image/png;base64,replacement'; files[id].mimeType = 'image/png';
  expect(baseline.reconcile(value.elements, files).files).toEqual(files);
  delete files[id]; expect(baseline.reconcile(value.elements, files).files).toEqual(files);
});
