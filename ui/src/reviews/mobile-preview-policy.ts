import { discoverPreviews, type ReviewPreview } from './links.ts';
import type { TaskForm } from '../../../src/protocol.ts';
import type { ReviewRequest } from '../../../src/review-protocol.ts';

/** Shared discovery; native recomputes it rather than trusting a DOM callback. */
export function reviewPreviews(request: ReviewRequest, content: Record<string, string>, forms: Record<string, TaskForm>, base: string, origins: string[], canvasURL?: string) {
  return discoverPreviews([
    { id: 'request', text: `${request.purpose}\n\n${request.question}` },
    ...Object.entries(content).map(([id, text]) => ({ id, text })),
    ...Object.entries(forms).map(([id, form]) => ({ id, text: [form.description, ...form.questions.flatMap(q => [q.description, ...(q.type === 'choices' ? q.choices.map(c => c.description) : [])])].filter(Boolean).join('\n\n') })),
  ], base, origins, canvasURL);
}

export function approvedMobilePreview(id: string, previews: ReviewPreview[], origins: string[], appBase: string): ReviewPreview | undefined {
  const preview = previews.find(value => value.id === id);

  if (!preview) return;

  try {
    const url = new URL(preview.url);
    const allowed = origins.some(origin => new URL(origin).origin === url.origin);

    // App origin is never a preview, even if accidentally allowlisted. No deep
    // links, credentials, relative destinations or ambient app-action bridge.
    if (!allowed || url.origin === new URL(appBase).origin || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || [...url.searchParams.keys()].some(key => /^(?:token|access_token|secret|password)$/i.test(key))) return;

    return preview;
  } catch { return; }
}

/** One WebView lifetime. Revocation is terminal, including late native events. */
export class MobilePreviewAuthority {
  private alive = true;
  private loading = true;
  private document?: string;
  private expected?: string;
  readonly url: string;
  readonly session: string;
  constructor(url: string, session: string) { this.url = url; this.session = session; }
  allows(url: string) { return this.alive && url === this.url; }
  start(url: string) {
    this.document = undefined; this.expected = undefined; this.loading = true;

    if (!this.allows(url)) this.revoke();
  }
  loaded(url: string, documentId: string) {
    if (!this.allows(url)) { this.revoke();

 return false; }

    this.loading = false; this.expected = documentId;

    return true;
  }
  accept(url: string, data: string) {
    if (!this.allows(url) || this.loading || data.length > 512) return false;

    try {
      const value = JSON.parse(data);

      if (value.type !== 'editcopy-document' || value.session !== this.session || value.request !== this.expected || typeof value.document !== 'string' || !/^[a-f0-9-]{36}$/i.test(value.document)) return false;

      this.document = value.document;

      return true;
    } catch { return false; }
  }
  activation() { return this.alive && !this.loading ? this.document : undefined; }
  revoke() { this.alive = false; this.document = undefined; this.expected = undefined; }
}
