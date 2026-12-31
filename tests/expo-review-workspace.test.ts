import { expect, test } from 'vitest';
import { ReviewFocusAccess } from '../ui/src/reviews/focus-access';
import { assertGitOnlyRequest } from '../ui/src/reviews/review-storage';
import { redirectSystemPath } from '../ui/src/app/+native-intent';
import { discoverPreviews, markdownLinks, safeReviewURL } from '../ui/src/reviews/links';
import { reviewAppLink, type ReviewLocation } from '../ui/src/reviews/exact-review';
import type { ReviewRequest } from '../src/review-protocol';

const location: ReviewLocation = { repository: 'owner/storage', workspace: 'controlled', request: 'request', version: 'a'.repeat(40), snapshot: 'b'.repeat(40) };

test('retained screen invalidates all checkpoints synchronously on blur and never revives them on return', async () => {
  const access = new ReviewFocusAccess();

  expect(access.checkpoint()()).toBe(false);
  access.focus();
  const current = access.checkpoint();
  let release!: () => void;
  let disclosed = false;
  const read = new Promise<void>(resolve => { release = resolve; }).then(() => { if (current()) disclosed = true; });

  access.invalidate(); release(); await read;
  expect(disclosed).toBe(false);
  access.focus();
  expect(current()).toBe(false);
  expect(access.checkpoint()()).toBe(true);
});

test('production system-path export handles actual cold/warm links with exact pins, duplicates and unsupported input', () => {
  const path = reviewAppLink(location);

  expect(redirectSystemPath({ path, initial: true })).toBe(redirectSystemPath({ path, initial: false }));
  expect(redirectSystemPath({ path, initial: true })).toContain(`version=${location.version}`);
  expect(redirectSystemPath({ path: path + '&operation=dispatch', initial: false })).toBe('/review-canvas?invalid=1');
  expect(redirectSystemPath({ path: '/chats', initial: false })).toBe('/chats');
  expect(redirectSystemPath({ path: path + '&snapshot=' + location.snapshot, initial: true })).toBe('/review-canvas?invalid=1');
});

test('Git-only response policy fails closed for every existing continuation authority', () => {
  const request = {} as ReviewRequest;

  expect(() => assertGitOnlyRequest(request)).not.toThrow();

  for (const binding of ['process', 'response_effect', 'execution']) expect(() => assertGitOnlyRequest({ [binding]: {} } as ReviewRequest)).toThrow(/automation-bound/);
});

test('inline discovery admits real canvas preview HTML without admitting arbitrary routes or changing native discovery', () => {
  const canvas = 'https://revpilot.example/ui/review-canvas/?request=exact';
  const story = 'https://revpilot.example/ui/storybook/iframe.html?id=plain--one';
  const ordinary = 'https://revpilot.example/previews/landing.html';
  const source = `[Absolute](${story})\n\n[Relative](../storybook/iframe.html?id=plain--one)\n\n[Vanilla](${ordinary})\n\n[App](/ui/settings/)\n\n[Unknown](/ui/ordinary.html)\n\n[Auth](/auth/storybook/iframe.html)`;
  const sources = [{ id: 'doc', text: source }];

  expect(discoverPreviews(sources, 'https://pages.example/ui/', [], canvas).map(p => p.url)).toEqual([story, ordinary]);
  expect(discoverPreviews(sources, 'https://pages.example/ui/', []).some(p => new URL(p.url).origin === 'https://revpilot.example')).toBe(false);
  expect(discoverPreviews([{ id: 'doc', text: '[Already discovered](/products/demo.html)' }], 'https://revpilot.example/ui/', [], canvas).map(p => p.url)).toEqual(['https://revpilot.example/products/demo.html']);
});

test('AST discovery deduplicates reference and inline links, ignores code/HTML, preserves stories, and supports configured cross origins', () => {
  const compact = 'https://pages.example/storybook/iframe.html?id=board--compact&viewMode=story';
  const source = `[Compact](${compact})\n\n[again][target]\n\n[target]: ${compact}\n\n\`[not a link](https://evil.example/)\`\n\n<a href="https://evil.example/">HTML</a>\n\n[Workspace](https://workspace.example/preview/)\n\n[Unsafe](javascript:alert(1))`;

  expect(markdownLinks(source)).toEqual([compact, 'https://workspace.example/preview/']);
  const previews = discoverPreviews([{ id: 'doc', text: source }, { id: 'form', text: `[Same](${compact})` }], 'https://pages.example/ui/', ['https://workspace.example']);

  expect(previews).toHaveLength(2);
  expect(previews[0].url).toBe(compact);
  expect(previews[0].sources).toEqual(['doc', 'form']);
  expect(safeReviewURL('https://user:secret@pages.example/')).toBeUndefined();
  expect(safeReviewURL('alohak-v3://review-canvas')).toBeUndefined();
  expect(safeReviewURL('../storybook/iframe.html?id=one', 'https://pages.example/ui/')).toBe('https://pages.example/storybook/iframe.html?id=one');
});
