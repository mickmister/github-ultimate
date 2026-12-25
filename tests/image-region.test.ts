import { expect, it } from 'vitest';
import { sourceRegion, validatePixelRegion } from '../ui/src/review-pilot/image-region';

const image = { x: 100, y: 200, width: 40, height: 20, angle: 0, scale: [1, 1] as [number, number], crop: null };

it('maps scene rectangle through display scale, both flips and source crop', () => {
  const points = [{ x: 100, y: 200 }, { x: 120, y: 200 }, { x: 120, y: 210 }, { x: 100, y: 210 }];

  expect(sourceRegion(image, { width: 4, height: 2 }, points)).toEqual({ x: 0, y: 0, width: 2, height: 1 });
  expect(sourceRegion({ ...image, scale: [-1, -1] }, { width: 4, height: 2 }, points)).toEqual({ x: 2, y: 1, width: 2, height: 1 });
  expect(sourceRegion({ ...image, crop: { x: 2, y: 1, width: 4, height: 2, naturalWidth: 8, naturalHeight: 4 } }, { width: 8, height: 4 }, points)).toEqual({ x: 2, y: 1, width: 2, height: 1 });
});
it('maps a rotated image-aligned selection and rejects world/screen-aligned assumptions', () => {
  const rotated = { ...image, angle: Math.PI / 2 };
  // Independent geometric fixture: left half of 40x20 rotated about (120,210).
  const points = [{ x: 130, y: 190 }, { x: 130, y: 210 }, { x: 110, y: 210 }, { x: 110, y: 190 }];

  expect(sourceRegion(rotated, { width: 4, height: 2 }, points)).toEqual({ x: 0, y: 0, width: 2, height: 2 });
  expect(() => sourceRegion({ ...image, scale: [0, 1] }, { width: 4, height: 2 }, points)).toThrow('transform');
  expect(() => sourceRegion(image, { width: 4, height: 2 }, points)).toThrow('bounds');
  expect(() => sourceRegion(image, { width: 4, height: 2 }, [{ x: 100, y: 200 }, { x: 120, y: 205 }, { x: 120, y: 210 }, { x: 100, y: 210 }])).toThrow('aligned');
  expect(() => validatePixelRegion({ x: 3, y: 0, width: 2, height: 1 }, 4, 2)).toThrow('bounds');
});
