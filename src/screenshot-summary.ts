import { z } from 'zod';
import { previewDirectory } from './preview-directory.ts';

const webURL = z.string().url().refine(value => { const u = new URL(value); return !u.username && !u.password && (u.protocol === 'https:' || u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)); }, 'Expected credential-free HTTPS URL');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.object({ key: z.string().min(1).max(1024), bytes: z.number().int().min(1).max(8 * 1024 * 1024), sha256: digest, versionId: z.string().min(1).optional(), etag: z.string().optional() });
export const screenshotBatchSchema = z.object({
  schemaVersion: z.literal(1), repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/), branch: z.string().min(1), source: z.string().regex(/^[a-f0-9]{40}$/),
  publication: z.string().uuid(), storybook: z.enum(['root', 'pi-web']), runId: z.string().regex(/^\d+$/), runNumber: z.number().int().positive().max(999999999999), attempt: z.number().int().positive().max(999999),
  sourceTime: z.string().datetime(), capturedAt: z.string().datetime(), publishedAt: z.string().datetime(), status: z.enum(['complete', 'partial', 'failed']), batchURL: webURL, actionsURL: webURL,
  manifest: receipt, markdown: receipt,
  captures: z.array(z.object({ story: z.string().min(1).max(500), title: z.string().max(1000), name: z.string().max(500), size: z.string().max(100), orientation: z.string().max(100), theme: z.string().max(100), width: z.number().int().positive(), height: z.number().int().positive(), status: z.enum(['success', 'failed']), error: z.string().max(4000).optional(), image: receipt.optional(), url: webURL, storyURL: webURL, manager: webURL, canvas: webURL })).max(100),
});
export type ScreenshotBatch = z.infer<typeof screenshotBatchSchema>;
export type ScreenshotReceipt = z.infer<typeof receipt>;
export function screenshotScope(repository: string, branch: string, book: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !['root', 'pi-web'].includes(book)) throw Error('Invalid screenshot scope');
  return `screenshot-summaries/v1/${repository.toLowerCase()}/${previewDirectory(branch)}/${book}/`;
}
/** S3 ListObjectsV2 is lexicographic, not completion-time ordered. Immutable
 * reverse run-number/attempt keys remove the mutable latest-pointer race. */
export function screenshotRecordKey(batch: Pick<ScreenshotBatch, 'repository' | 'branch' | 'storybook' | 'runNumber' | 'attempt' | 'source' | 'publication'>) {
  return `${screenshotScope(batch.repository, batch.branch, batch.storybook)}records/${String(999999999999 - batch.runNumber).padStart(12, '0')}-${String(999999 - batch.attempt).padStart(6, '0')}-${batch.source}-${batch.publication}.json`;
}
export function screenshotURL(base: string, identity: { repository: string; branch: string; source: string; publication: string; storybook: string; runNumber?: string; attempt?: string }, story?: string, capture?: string) {
  const url = new URL(base); url.search = ''; url.hash = '';
  for (const [key, value] of Object.entries(identity)) url.searchParams.set(key, value);
  if (story) url.searchParams.set('story', story);
  if (capture) url.searchParams.set('capture', capture);
  return url.href;
}
export async function verifyScreenshotBytes(bytes: Uint8Array, expected: ScreenshotReceipt) {
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer))].map(n => n.toString(16).padStart(2, '0')).join('');
  if (bytes.length !== expected.bytes || hash !== expected.sha256) throw Error('Screenshot object size/digest mismatch');
  return bytes;
}
