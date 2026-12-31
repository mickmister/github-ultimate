export type ImageTransform = {
  x: number; y: number; width: number; height: number; angle: number;
  scale: readonly [number, number];
  crop: { x: number; y: number; width: number; height: number; naturalWidth: number; naturalHeight: number } | null;
};
export type PixelRegion = { x: number; y: number; width: number; height: number };

/** Selection is an image-aligned rectangle in scene coordinates (not screen pixels).
 * Inverse rotation, displayed crop and flips map it to the original pixel grid.
 * Reject non-image-aligned quadrilaterals rather than invent an axis-aligned crop.
 */
export function sourceRegion(image: ImageTransform,
  natural: { width: number; height: number }, corners: readonly { x: number; y: number }[]): PixelRegion {
  const values = [image.x, image.y, image.width, image.height, image.angle, ...image.scale, natural.width, natural.height];

  if (!values.every(Number.isFinite) || image.width <= 0 || image.height <= 0 || !Number.isSafeInteger(natural.width) || !Number.isSafeInteger(natural.height) || natural.width <= 0 || natural.height <= 0 || image.scale.some(value => value !== -1 && value !== 1) || corners.length !== 4) throw Error('Unsupported image transform');

  const crop = image.crop ?? { x: 0, y: 0, width: natural.width, height: natural.height, naturalWidth: natural.width, naturalHeight: natural.height };

  if (crop.naturalWidth !== natural.width || crop.naturalHeight !== natural.height || ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) || crop.x < 0 || crop.y < 0 || crop.width <= 0 || crop.height <= 0 || crop.x + crop.width > natural.width || crop.y + crop.height > natural.height) throw Error('Invalid original crop bounds');

  const points = corners.map(point => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error('Invalid selection');

    const dx = point.x - image.x - image.width / 2, dy = point.y - image.y - image.height / 2;
    let u = (dx * Math.cos(image.angle) + dy * Math.sin(image.angle)) / image.width + 0.5;
    let v = (-dx * Math.sin(image.angle) + dy * Math.cos(image.angle)) / image.height + 0.5;
    const epsilon = 1e-8;

    if (u < -epsilon || u > 1 + epsilon || v < -epsilon || v > 1 + epsilon) throw Error('Selection exceeds image bounds');

    u = Math.max(0, Math.min(1, u)); v = Math.max(0, Math.min(1, v));

    if (image.scale[0] === -1) u = 1 - u;

    if (image.scale[1] === -1) v = 1 - v;

    return { x: crop.x + u * crop.width, y: crop.y + v * crop.height };
  });
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);

  if (right - left < 1e-8 || bottom - top < 1e-8 || points.some(p => Math.min(Math.abs(p.x - left), Math.abs(p.x - right)) > 1e-7 || Math.min(Math.abs(p.y - top), Math.abs(p.y - bottom)) > 1e-7) || new Set(points.map(p => `${Math.abs(p.x - left) < 1e-7}:${Math.abs(p.y - top) < 1e-7}`)).size !== 4) throw Error('Selection must be an image-aligned rectangle');

  // Explicit enclosing-pixel policy; no hidden rescaling or downsampling.
  const x = Math.floor(left + 1e-8), y = Math.floor(top + 1e-8);

  return { x, y, width: Math.ceil(right - 1e-8) - x, height: Math.ceil(bottom - 1e-8) - y };
}

export function validatePixelRegion(region: PixelRegion, width: number, height: number) {
  if (![region.x, region.y, region.width, region.height, width, height].every(Number.isSafeInteger) || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > width || region.y + region.height > height) throw Error('Invalid pixel crop bounds');
}
