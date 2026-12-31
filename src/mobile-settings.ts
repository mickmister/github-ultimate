import { deploymentURL, grantForEntry, matchesMobileGrant } from './mobile-protocol';
import { z } from 'zod';

const key = 'alohak:deployment:v1';
const bookmarkSchema = z.object({ name: z.string().trim().min(1).max(80), url: z.string().max(4096) }).strict();
const schema = z.object({ entryURL: z.string(), scopeURL: z.string().optional(), bookmarks: z.array(bookmarkSchema).max(100).default([]), fixtureApproved: z.boolean(), storageApproved: z.boolean() }).strict();

export type MobileBookmark = z.infer<typeof bookmarkSchema>;
export type MobileSettingsInput = z.input<typeof schema>;
export type MobileSettings = z.infer<typeof schema> & { scopeURL: string };

/** A scope is a directory, never the containing directory of an inferred file. */
export function deploymentScope(input: string): string {
  const url = deploymentURL(input);

  if (url.search || url.hash) throw new Error('Use an origin or directory subpath without a query or fragment for the deployment scope.');

  if (!url.pathname.endsWith('/')) url.pathname += '/';

  return url.href;
}

export function bookmarkTarget(scope: string, input: string): string {
  const url = deploymentURL(input).href;

  if (!matchesMobileGrant(grantForEntry(deploymentScope(scope)), url)) throw new Error('Bookmark URL is outside the configured deployment scope.');

  return url;
}

function normalize(input: MobileSettingsInput): MobileSettings {
  const value = schema.parse(input);
  // Preserve the old containing-directory boundary when migrating saved entries.
  const legacy = grantForEntry(value.entryURL);
  const scopeURL = deploymentScope(value.scopeURL ?? legacy.origin + legacy.subpath);
  const entryURL = bookmarkTarget(scopeURL, value.entryURL);

  return { ...value, entryURL, scopeURL, bookmarks: value.bookmarks.map(bookmark => ({ ...bookmark, url: deploymentURL(bookmark.url).href })) };
}

export function saveMobileBookmark(settings: MobileSettings, name: string, input: string): MobileSettings {
  const bookmark = bookmarkSchema.parse({ name, url: bookmarkTarget(settings.scopeURL, input) });

  return normalize({ ...settings, bookmarks: [...settings.bookmarks.filter(item => item.url !== bookmark.url), bookmark] });
}

type Store = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
export class MobileSettingsStore {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private store: Store) {}
  async load(): Promise<MobileSettings | undefined> {
    const raw = await this.store.getItem(key);

    if (raw === null) return undefined;

    return normalize(JSON.parse(raw));
  }
  save(input: MobileSettingsInput) {
    const settings = normalize(input);
    const result = this.tail.catch(() => {}).then(async () => { await this.store.setItem(key, JSON.stringify(settings));

      return settings; });

    this.tail = result;

    return result;
  }
}
