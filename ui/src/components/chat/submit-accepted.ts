/** Submission must report synchronous acceptance, not completion of its stream. */
export function submitAccepted(send: () => boolean, blur: () => void, dismiss: () => void): boolean {
  if (!send()) return false;
  blur();
  dismiss();
  return true;
}
