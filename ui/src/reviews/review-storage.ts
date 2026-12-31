import { documents, documentText } from '../../../hosted/workspaces';
import { resolvePreviewSlots, workspaceConfigSchema } from '../../../hosted/preview-slots';
import { validateReviewSave } from '../../../hosted/reviews';
import { artifactResource, parseReviewArtifact, parseReviewRequest, requestResource, validateReviewArtifact, type ReviewArtifact, type ReviewReceipt } from '../../../src/review-protocol';
import type { HostedRequest } from '../../../src/hosted-protocol';
import type { ExactReview, ReviewLocation } from './exact-review';

/** Resolve existing pinned workspace configuration; never start a preview service. */
export async function loadReviewPreviewOrigins(review: ExactReview): Promise<string[]> {
  const reader = review.reader.reader;
  const opened = await reader.open({ name: review.request.workspace, documents: review.pin.snapshot });
  const entry = documents(opened.snapshot).find(item => item.path === 'documents/workspace-config.json');

  if (!entry) return [];

  if (entry.size === undefined || entry.size > 64 * 1024) throw Error('Pinned workspace preview configuration exceeds 64 KiB.');

  const config = workspaceConfigSchema.parse(JSON.parse(documentText(await reader.blob(entry))));

  return [...new Set(resolvePreviewSlots(config, opened.manifest).flatMap(slot => slot.url ? [new URL(slot.url).origin] : []))];
}

export type SavedArtifact = { value: ReviewArtifact; version: string; snapshot: string };
export type ReviewSender = <T>(request: HostedRequest) => Promise<T>;

/** Read only this reviewer's draft and responses for this exact request revision. */
export async function loadReviewArtifacts(review: ExactReview): Promise<SavedArtifact[]> {
  const reader = review.reader.reader;
  const found = (await reader.discover()).find(item => item.name === review.request.workspace);

  if (!found) throw Error('Workspace is unavailable.');

  const { snapshot } = await reader.open(found);
  const root = `documents/review-requests/${review.request.request_id}/`;
  const draft = `${root}drafts/${review.reviewer.slice(7)}/${review.pin.version}.json`;
  const entries = documents(snapshot).filter(entry => entry.path === draft || entry.path.startsWith(root + 'responses/') && entry.path.endsWith('.json') && !entry.path.endsWith('.bead.json'));
  const values = await Promise.all(entries.map(async entry => {
    const value = parseReviewArtifact(documentText(await reader.blob(entry)));

    if (`documents/${artifactResource(value)}` !== entry.path) throw Error('Review artifact path does not match its identity.');

    return { value, version: entry.sha, snapshot: snapshot.commit };
  }));

  return values.filter(({ value }) => value.reviewer === review.reviewer && value.request.id === review.request.request_id && value.request.version === review.pin.version && value.request.snapshot === review.pin.snapshot);
}

/** The existing broker may dispatch bound responses. Never send those writes. */
export function assertGitOnlyRequest(request: ExactReview['request']) {
  if (request.process || request.response_effect || request.execution) throw Error('Git-only submission is unavailable for an automation-bound request. Nothing was submitted or dispatched.');
}

export async function saveReviewArtifact(send: ReviewSender, review: ExactReview, location: ReviewLocation, value: ReviewArtifact, expected: string | null, onWriteStarted: () => void = () => {}): Promise<ReviewReceipt> {
  if (value.reviewer !== review.reviewer) throw Error('The authenticated reviewer changed. Reopen this exact request.');

  if (value.kind === 'review-response') assertGitOnlyRequest(review.request);

  const support = await send<{ capabilities: string[] }>({ operation: 'discover' });

  if (!support.capabilities?.includes('reviewWrite')) throw Error('Update the credential broker to save canonical review responses.');

  const checked = await validateReviewSave(review.reader, value);

  if (value.kind === 'review-response') {
    assertGitOnlyRequest(checked.pinned.request);
    // Also fail closed if the current request acquired an automation binding.
    const reader = review.reader.reader;
    const found = (await reader.discover()).find(item => item.name === location.workspace);

    if (!found) throw Error('Workspace is unavailable.');

    const { snapshot } = await reader.open(found);
    const entry = documents(snapshot).find(item => item.path === `documents/${requestResource(location.request)}`);

    if (!entry) throw Error('Current request is unavailable.');

    assertGitOnlyRequest(parseReviewRequest(documentText(await reader.blob(entry))));
  }

  await validateReviewArtifact(review.request, value, pin => review.reader.read(pin));
  onWriteStarted();
  const receipt = await send<ReviewReceipt>({ operation: 'reviewWrite', id: review.connection.id, installationId: review.connection.installation!.id, repository: location.repository, workspace: location.workspace, text: JSON.stringify(value), expected });

  if (receipt.resource !== artifactResource(value) || receipt.reviewer !== value.reviewer || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(receipt.version) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(receipt.snapshot)) throw Error('Save outcome is uncertain: the Git receipt did not match. Reconcile before editing or submitting again.');

  const saved = await review.reader.read({ resource: receipt.resource, version_kind: 'git-blob', version: receipt.version, snapshot: receipt.snapshot });

  if (saved !== JSON.stringify(value)) throw Error('Save outcome is uncertain: saved bytes differ. Reconcile before continuing.');

  return receipt;
}
