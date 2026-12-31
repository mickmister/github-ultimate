import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Root, RootContent } from 'mdast';
import { discoverableInlinePreviewURL } from './inline-preview-policy.ts';

export function safeReviewURL(raw: string, base?: string): string | undefined {
  try {
    const url = new URL(raw, base);

    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;

    return url.href;
  } catch { return; }
}

/** Markdown AST discovery honors reference links and ignores code and raw HTML. */
export function markdownLinks(source: string, base?: string): string[] {
  const tree = fromMarkdown(source);
  const definitions = new Map<string, string>();
  const result = new Set<string>();

  function visit(node: Root | RootContent) {
    if (node.type === 'definition') definitions.set(node.identifier.toLowerCase(), node.url);

    if ('children' in node) for (const child of node.children) visit(child as RootContent);
  }

  visit(tree);

  function collect(node: Root | RootContent) {
    const raw = node.type === 'link' ? node.url : node.type === 'linkReference' ? definitions.get(node.identifier.toLowerCase()) : undefined;
    const url = raw && safeReviewURL(raw, base);

    if (url) result.add(url);

    if ('children' in node) for (const child of node.children) collect(child as RootContent);
  }

  collect(tree);

  return [...result];
}

export type ReviewPreview = { id: string; url: string; label: string; sources: string[] };

export function discoverPreviews(sources: { id: string; text: string }[], base: string, origins: string[], canvasURL?: string): ReviewPreview[] {
  const allowed = new Set([new URL(base).origin, ...origins.flatMap(raw => { const url = safeReviewURL(raw);

 return url ? [new URL(url).origin] : []; })]);
  const previews = new Map<string, ReviewPreview>();

  for (const source of sources) for (const url of markdownLinks(source.text, canvasURL || base)) {
    if (!allowed.has(new URL(url).origin) && !(canvasURL && discoverableInlinePreviewURL(url, canvasURL))) continue;

    const previous = previews.get(url);

    if (previous) { if (!previous.sources.includes(source.id)) previous.sources.push(source.id); }
    else previews.set(url, { id: `preview-${encodeURIComponent(url)}`, url, label: new URL(url).searchParams.get('id') || new URL(url).hostname + new URL(url).pathname, sources: [source.id] });
  }

  return [...previews.values()];
}
