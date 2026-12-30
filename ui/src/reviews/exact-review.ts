import { z } from 'zod';
import { ReviewReader } from '../../../hosted/reviews';
import { WorkspaceReader, type GitTransport } from '../../../hosted/workspaces';
import { verifiedGitBlobBytes } from '../../../src/git-reads';
import { requestResource, samePin, type ReviewMember } from '../../../src/review-protocol';
import type { HostedConnection } from '../../../src/hosted-protocol';

const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/);
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const reviewLocationSchema = z.object({
  repository: z.string().regex(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/).max(220),
  workspace: key, request: key, version: oid, snapshot: oid,
  connection: z.string().uuid().optional(),
}).strict();
export type ReviewLocation = z.infer<typeof reviewLocationSchema>;
const fields = ['repository', 'workspace', 'request', 'version', 'snapshot', 'connection'] as const;

/** No latest discovery and no authority in the URL. A hint is local, never a grant. */
export function parseReviewLocation(params: URLSearchParams): ReviewLocation {
  for (const field of fields) if (params.getAll(field).length > 1) throw Error(`Duplicate review field: ${field}.`);

  const result = reviewLocationSchema.safeParse(Object.fromEntries(fields.flatMap(field => params.has(field) ? [[field, params.get(field)]] : [])));

  if (!result.success) throw Error('An exact review needs repository, workspace, request, version and snapshot pins. No latest fallback was used.');

  return result.data;
}

export function reviewRoute(location: ReviewLocation) {
  const value = reviewLocationSchema.parse(location);

  return '/review-canvas?' + new URLSearchParams(Object.entries(value)).toString();
}

export function reviewAppLink(location: ReviewLocation) {
  // Expo's concrete route is its navigation boundary. No remote origin, grant,
  // operation, credential or arbitrary nested route is accepted.
  return 'alohak-v3://review-canvas?' + reviewRoute(location).split('?')[1];
}

export function resolveReviewAppLink(input: string): string {
  if (input.length > 8192) throw Error('Review link is too long.');

  const url = new URL(input);

  if (url.protocol !== 'alohak-v3:' || url.host !== 'review-canvas' || url.username || url.password || url.pathname && url.pathname !== '/' || url.hash || [...url.searchParams.keys()].some(key => !fields.includes(key as typeof fields[number]))) throw Error('Unsupported v3 review link.');

  return reviewRoute(parseReviewLocation(url.searchParams));
}

export function resolveReviewConnection(connections: HostedConnection[], hint?: string): HostedConnection {
  const candidates = hint ? connections.filter(connection => connection.id === hint) : connections;

  if (candidates.length !== 1) throw Error(hint ? 'The hinted connection is not locally authorized. Choose a local connection; no fallback was used.' : 'Choose a local authorized GitHub connection to open this exact review.');

  return candidates[0];
}

/** Git compatibility only; no native-v3 publication/storage schema ownership. */
export async function openExactReview(send: GitTransport, location: ReviewLocation, connection: HostedConnection) {
  const value = reviewLocationSchema.parse(location);

  if (!connection.installation) throw Error('Select a GitHub installation in native settings.');

  const reader = new ReviewReader(new WorkspaceReader(send, connection.id, value.repository, connection.installation.id, value.workspace, 'documents', verifiedGitBlobBytes), value.workspace);
  const opened = await reader.open({ resource: requestResource(value.request), version_kind: 'git-blob', version: value.version, snapshot: value.snapshot });

  if (!connection.user?.id) throw Error('An authenticated GitHub reviewer is required.');

  return { ...opened, reader, connection, reviewer: `github:${connection.user.id}`, readMember: (member: ReviewMember) => {
    const canonical = opened.request.members.find(item => item.id === member.id);

    if (!canonical || canonical.kind !== member.kind || !samePin(canonical.kind === 'document' ? canonical.target : canonical.dsl, member.kind === 'document' ? member.target : member.dsl)) throw Error('Member does not belong to this exact request.');

    return reader.read(canonical.kind === 'document' ? canonical.target : canonical.dsl);
  } };
}

export type ExactReview = Awaited<ReturnType<typeof openExactReview>>;
