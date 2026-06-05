import type { RouteLocationNormalizedLoaded } from 'vue-router';
import type { ProjectId, ProjectWorkspaceType } from '../../engine';
import { isStandardProjectWorkspaceType } from '../../project-metadata';

export function routeProjectId(route: Pick<RouteLocationNormalizedLoaded, 'params'>): ProjectId | undefined {
  const id = route.params.id;
  return typeof id === 'string' && id.trim() ? id : undefined;
}

export function isNewProjectRoute(route: Pick<RouteLocationNormalizedLoaded, 'name'>) {
  return route.name === 'project-new' || route.name === 'fast-ai-clip-maker-new' || route.name === 'fast-ai-editor-new';
}

export function routeSyncKey(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params' | 'query'>) {
  const workspaceType = route.query['workspace-type'];
  const workspaceTypeValue = Array.isArray(workspaceType) ? workspaceType.join(',') : workspaceType ?? '';
  return `${String(route.name)}:${routeProjectId(route) ?? ''}:${workspaceTypeValue}`;
}

export function draftWorkspaceTypeFromRoute(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'query'>): ProjectWorkspaceType {
  if (route.name === 'fast-ai-clip-maker-new') {
    return 'fast ai clip maker';
  }

  if (route.name === 'fast-ai-editor-new') {
    return 'fast ai editor';
  }

  const workspaceType = route.query['workspace-type'];
  const workspaceTypeValue = Array.isArray(workspaceType) ? workspaceType[0] : workspaceType;
  return isStandardProjectWorkspaceType(workspaceTypeValue) ? workspaceTypeValue : 'editing';
}

export function workspaceTypeLabel(workspaceType: ProjectWorkspaceType) {
  switch (workspaceType) {
    case 'ai editing':
      return 'AI Editing';
    case 'captions':
      return 'Captions';
    case 'clipping':
      return 'Clipping';
    case 'fast ai clip maker':
      return 'Fast AI Clip Maker';
    case 'fast ai editor':
      return 'Fast AI Editor';
    case 'editing':
    default:
      return 'Editing';
  }
}

export function routeNameForWorkspaceType(workspaceType: ProjectWorkspaceType | undefined) {
  switch (workspaceType) {
    case 'fast ai clip maker':
      return 'fast-ai-clip-maker';
    case 'fast ai editor':
      return 'fast-ai-editor';
    default:
      return 'project';
  }
}
