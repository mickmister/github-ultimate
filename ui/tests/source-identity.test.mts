import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageSourceIdentity } from '../src/review-pilot/source-identity.ts';

void test('content identity survives serialization and ignores pose, but fences replacement and source loss', () => {
  const file = { dataURL: 'data:image/png;base64,AAAA', mimeType: 'image/png' };
  const identity = imageSourceIdentity(file);

  assert.equal(imageSourceIdentity(JSON.parse(JSON.stringify(file))), identity);

  for (const pose of [{ x: 20 }, { width: 50, height: 60 }, { angle: 1 }, { crop: { x: 1 } }]) {
    assert.equal(imageSourceIdentity({ ...file, ...pose }), identity);
  }

  assert.notEqual(imageSourceIdentity({ ...file, dataURL: 'data:image/png;base64,BBBB' }), identity);
  assert.notEqual(imageSourceIdentity(undefined), identity);
});
