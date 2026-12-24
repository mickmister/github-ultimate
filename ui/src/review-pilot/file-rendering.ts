import type { PilotDraft } from '../../../src/pilot-scene';

/** Detached check of the selected 0.18.1 addMissingFiles SVG normalization.
 * No private editor imports: fail before mounting/staging if its DOM serialization
 * would replace an authoritative source. Even visually equivalent replacements
 * are not silently substituted under an exact-source authorization identity.
 * New picker/drop files are normalized by the editor before becoming authority.
 */
export function assertExactFileRendering(files: PilotDraft['files']) {
  for (const [id, file] of Object.entries(files)) {
    if (id !== file.id) throw Error(`Renderer file identity mismatch for ${id}`);

    if (file.mimeType !== 'image/svg+xml') continue;

    try {
      const bytes = Uint8Array.from(atob(file.dataURL.slice(file.dataURL.indexOf(',') + 1)), c => c.charCodeAt(0));
      const doc = new DOMParser().parseFromString(new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'image/svg+xml');
      const svg = doc.querySelector('svg');

      if (!svg || doc.querySelector('parsererror')) throw Error('Invalid SVG');

      if (!svg.hasAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

      let width = svg.getAttribute('width'), height = svg.getAttribute('height');

      if (width?.includes('%') || width === 'auto') width = null;

      if (height?.includes('%') || height === 'auto') height = null;

      const viewBox = svg.getAttribute('viewBox');

      if (!width || !height) {
        width = width || '50'; height = height || '50';
        const match = viewBox?.match(/\d+ +\d+ +(\d+(?:\.\d+)?) +(\d+(?:\.\d+)?)/);

        if (match) [, width, height] = match;

        svg.setAttribute('width', width); svg.setAttribute('height', height);
      }

      if (!viewBox) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

      const normalized = `data:image/svg+xml;base64,${btoa(Array.from(new TextEncoder().encode(svg.outerHTML), byte => String.fromCharCode(byte)).join(''))}`;

      if (normalized !== file.dataURL) throw Error('SVG normalization would replace the exact authoritative source');
    } catch {
      throw Error(`Renderer cannot preserve exact authoritative SVG source for ${id}; import a normalized SVG as a new image instead`);
    }
  }
}
