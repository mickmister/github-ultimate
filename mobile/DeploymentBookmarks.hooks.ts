import { useState } from 'react';
import type { MobileBookmark } from '../src/mobile-settings';

export type BookmarkActions = {
  bookmarks: MobileBookmark[];
  busy: boolean;
  currentURL: string;
  add(name: string, url: string): Promise<boolean>;
  open(url: string): void;
  remove(url: string): void;
};

export function useDeploymentBookmarks(actions: BookmarkActions) {
  const [name, setName] = useState(''), [url, setURL] = useState('');

  async function save() {
    if (await actions.add(name, url)) { setName(''); setURL(''); }
  }

  return { ...actions, name, url, setName, setURL, save };
}

export type DeploymentBookmarksModel = ReturnType<typeof useDeploymentBookmarks>;
