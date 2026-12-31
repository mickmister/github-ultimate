/** Inline editing requires a discovered ordinary page at the actual canvas
 * origin. Catalog membership alone never authorizes cross-origin access. */
export function inlinePreviewURL(raw: string, canvasURL: string): string | undefined {
  try {
    const canvas = new URL(canvasURL);
    const url = new URL(raw, canvas);
    const path = decodeURIComponent(url.pathname);
    const appBase = decodeURIComponent(canvas.pathname).replace(/\/review-canvas\/?$/, '');

    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== canvas.origin || url.username || url.password) return;

    if (/[\\\x00-\x1f]/.test(path) || /(?:^|\/)(?:auth|oauth|login|logout|signin|account|admin|connections|api|settings|review-canvas|review-pilot|chats|attachments|model-picker|\.\.?)(?:[/.]|$)/i.test(path)) return;

    // Exclude the application entry itself as well as its named routes.
    if (path === '/' || path === appBase || path === `${appBase}/` || path === `${appBase}/index.html`) return;

    if ([...url.searchParams.keys()].some(key => /(?:token|secret|password|auth|credential|code|session|redirect)/i.test(key))) return;

    return url.href;
  } catch { return; }
}

/** When the deployment base differs, only explicit known preview paths gain
 * discovery authority. Do not turn arbitrary same-origin app links into cards. */
export function discoverableInlinePreviewURL(raw: string, canvasURL: string): string | undefined {
  const url = inlinePreviewURL(raw, canvasURL);

  if (!url) return;

  const path = decodeURIComponent(new URL(url).pathname);

  return /(?:^|\/)(?:storybook\/iframe\.html|(?:preview|previews)(?:\/.*)?)$/.test(path) ? url : undefined;
}
