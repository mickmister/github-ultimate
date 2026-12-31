import { bridgeRequest } from '../../../hosted/client';
import type { HostedRequest } from '../../../src/hosted-protocol';

// Browser extension host owns credentials/grants. Never import native services.
export async function reviewSend<T>(request: HostedRequest, current: () => boolean = () => true): Promise<T> {
  if (!current()) throw Error('Review navigation changed.');

  const value = await bridgeRequest<T>(request);

  if (!current()) throw Error('Review navigation changed.');

  return value;
}
