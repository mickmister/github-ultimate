import { expect, it } from 'vitest';
import { bookmarkTarget, deploymentScope, MobileSettingsStore, saveMobileBookmark } from '../src/mobile-settings';
import { grantForEntry, matchesMobileGrant, alohakLink, resolveAlohakLink } from '../src/mobile-protocol';

it('restores the confirmed deployment and independent permissions after a cold restart', async () => {
  const disk = new Map<string, string>();
  const storage = { async getItem(key: string) { return disk.get(key) ?? null; }, async setItem(key: string, value: string) { disk.set(key, value); } };
  const settings = new MobileSettingsStore(storage);

  expect(await settings.load()).toBeUndefined();
  const chosen = { entryURL: 'https://pages.example/project/app/', fixtureApproved: false, storageApproved: true };

  await settings.save(chosen);
  expect(await new MobileSettingsStore(storage).load()).toEqual({ ...chosen, scopeURL: chosen.entryURL, bookmarks: [] });
  await settings.save({ ...chosen, storageApproved: false });
  expect((await new MobileSettingsStore(storage).load())?.storageApproved).toBe(false);
});

it('migrates an existing document URL without widening its approved directory', async () => {
  const legacy = { entryURL: 'https://pages.example/project/app/index.html?workspace=one#/chat', fixtureApproved: true, storageApproved: true };
  const settings = new MobileSettingsStore({ async getItem() { return JSON.stringify(legacy); }, async setItem() {} });

  expect(await settings.load()).toEqual({ ...legacy, scopeURL: 'https://pages.example/project/app/', bookmarks: [] });
});

it('treats an origin or slashless subpath as an explicit directory scope', () => {
  expect(deploymentScope('https://pages.example')).toBe('https://pages.example/');
  expect(deploymentScope('https://pages.example/apps')).toBe('https://pages.example/apps/');
  expect(bookmarkTarget('https://pages.example/apps', 'https://pages.example/apps/one/?workspace=a%2Fb#/chat')).toBe('https://pages.example/apps/one/?workspace=a%2Fb#/chat');
  for (const scope of ['https://pages.example/apps?x=1', 'https://pages.example/apps#chat', 'http://pages.example/apps', 'https://pages.example/apps/../']) expect(() => deploymentScope(scope)).toThrow();
});

it('persists bookmarks across restarts and navigates sibling apps under one unchanged origin grant', async () => {
  let saved = '';
  const storage = { async getItem() { return saved || null; }, async setItem(_key: string, value: string) { saved = value; } };
  const store = new MobileSettingsStore(storage);
  const initial = await store.save({ entryURL: 'https://pages.example/', scopeURL: 'https://pages.example', fixtureApproved: false, storageApproved: true });
  const one = saveMobileBookmark(initial, 'Chat', 'https://pages.example/chat/?workspace=one#/chat');
  const two = saveMobileBookmark(one, 'Documents', 'https://pages.example/documents/#/readme');
  const renamed = saveMobileBookmark(two, 'Workspace chat', one.bookmarks[0].url);

  expect(renamed.bookmarks).toHaveLength(2);
  const target = bookmarkTarget(renamed.scopeURL, renamed.bookmarks[0].url);

  await store.save({ ...renamed, entryURL: target });
  const restored = (await new MobileSettingsStore(storage).load())!;

  expect(restored.bookmarks).toEqual(renamed.bookmarks);
  expect(restored.entryURL).toBe(target);
  expect(restored.scopeURL).toBe('https://pages.example/');
  expect(restored.storageApproved).toBe(true);
  const grant = grantForEntry(restored.scopeURL);

  expect(restored.bookmarks.every(item => matchesMobileGrant(grant, item.url))).toBe(true);
  for (const bookmark of restored.bookmarks) expect(resolveAlohakLink(alohakLink(restored.scopeURL, bookmark.url), restored.scopeURL)).toBe(bookmark.url);
  await store.save({ ...restored, bookmarks: restored.bookmarks.filter(item => item.url !== target) });
  expect((await store.load())?.bookmarks).toHaveLength(1);
});

it('rejects bookmark scope escapes, including sibling prefixes and ambiguous encoded paths', async () => {
  const store = new MobileSettingsStore({ async getItem() { return null; }, async setItem() {} });
  const value = await store.save({ entryURL: 'https://pages.example/apps/', scopeURL: 'https://pages.example/apps/', fixtureApproved: false, storageApproved: false });

  for (const url of ['https://other.example/apps/', 'https://pages.example/apps-other/', 'https://pages.example/elsewhere/', 'https://pages.example/apps/%2e%2e/elsewhere/', 'https://u:p@pages.example/apps/', 'javascript:alert(1)']) {
    expect(() => bookmarkTarget(value.scopeURL, url)).toThrow();
    expect(() => saveMobileBookmark(value, 'Invalid', url)).toThrow();
  }

  expect(() => store.save({ ...value, entryURL: 'https://pages.example/elsewhere/' })).toThrow();
});

it('rejects corrupted/non-HTTPS saved settings instead of loading or granting them', async () => {
  for (const raw of ['bad JSON', JSON.stringify({ entryURL: 'http://pages.example/', fixtureApproved: true, storageApproved: true }), JSON.stringify({ entryURL: 'https://pages.example/', fixtureApproved: 'true', storageApproved: true })]) {
    const settings = new MobileSettingsStore({ async getItem() { return raw; }, async setItem() {} });

    await expect(settings.load()).rejects.toThrow();
  }
});

it('serializes settings changes and reports persistence failures without claiming they were saved', async () => {
  let saved = '', fail = false;
  const storage = { async getItem() { return saved || null; }, async setItem(_key: string, value: string) { if (fail) throw new Error('disk full');

      saved = value; } };
  const settings = new MobileSettingsStore(storage), initial = { entryURL: 'https://pages.example/app/', fixtureApproved: true, storageApproved: true };

  await Promise.all([settings.save(initial), settings.save({ ...initial, storageApproved: false })]);
  expect((await settings.load())?.storageApproved).toBe(false);
  fail = true;
  await expect(settings.save({ ...initial, entryURL: 'https://other.example/app/' })).rejects.toThrow('disk full');
  expect((await new MobileSettingsStore(storage).load())?.entryURL).toBe(initial.entryURL);
});
