import React from 'react';
import { useDeploymentBookmarks, type BookmarkActions } from './DeploymentBookmarks.hooks';
import { DeploymentBookmarksView } from './DeploymentBookmarks.view';

export function DeploymentBookmarks(props: BookmarkActions) {
  return <DeploymentBookmarksView model={useDeploymentBookmarks(props)} />;
}
