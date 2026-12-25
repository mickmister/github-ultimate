import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** Serialized immutable content identity, independent of element pose and mount.
 * Missing files use a distinct identity so removal revokes prior membership.
 */
export function imageSourceIdentity(file: { dataURL: string; mimeType: string } | undefined): string {
  if (!file) return 'image-source-missing';

  return `image-source-sha256:${bytesToHex(sha256(new TextEncoder().encode(`${file.mimeType}\n${file.dataURL}`)))}`;
}
