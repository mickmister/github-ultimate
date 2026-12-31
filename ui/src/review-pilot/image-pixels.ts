import { validatePixelRegion, type PixelRegion } from './image-region';

/** DOM-only pixel boundary. Never import this module into the native chat runtime.
 * PNG alone is accepted until EXIF/oriented and animated formats are qualified.
 */
export async function cropPNG(base64: string, region: PixelRegion, signal?: AbortSignal): Promise<{ base64: string; mimeType: 'image/png' }> {
  signal?.throwIfAborted();
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));

  if (![137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) throw Error('Pixel cropping currently supports PNG only');

  // Reject APNG and EXIF orientation rather than decode an arbitrary frame/orientation.
  const view = new DataView(bytes.buffer); let offset = 8;

  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset); const type = String.fromCharCode(...bytes.slice(offset + 4, offset + 8));

    if (size > bytes.length - offset - 12) throw Error('Malformed PNG chunk');

    if (type === 'acTL' || type === 'eXIf') throw Error('Animated/oriented PNG is not supported');

    offset += size + 12;
  }

  if (offset !== bytes.length) throw Error('Malformed PNG');

  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { imageOrientation: 'none' });

  try {
    signal?.throwIfAborted(); validatePixelRegion(region, bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');

    canvas.width = region.width; canvas.height = region.height;
    const context = canvas.getContext('2d');

    if (!context) throw Error('Pixel canvas unavailable');

    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
    const output = canvas.toDataURL('image/png');

    signal?.throwIfAborted();

    if (!output.startsWith('data:image/png;base64,')) throw Error('PNG encoding unavailable');

    return { base64: output.slice('data:image/png;base64,'.length), mimeType: 'image/png' };
  } finally { bitmap.close(); }
}
