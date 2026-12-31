import { resolveReviewAppLink } from '../reviews/exact-review';

/** Expo Router runs this for cold and warm system URLs. Other chat/setup
 * navigation retains the existing router behavior. No link grants authority. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (!path.startsWith('alohak-v3://review-canvas')) return path;

  try { return resolveReviewAppLink(path); }
  catch { return '/review-canvas?invalid=1'; }
}
