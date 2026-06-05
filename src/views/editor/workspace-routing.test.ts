import { describe, expect, it } from 'vitest';
import {
  draftWorkspaceTypeFromRoute,
  routeNameForWorkspaceType,
  routeProjectId,
  routeSyncKey,
  workspaceTypeLabel,
} from './workspace-routing';

describe('workspace routing', () => {
  it('resolves project ids and sync keys from route state', () => {
    const route = {
      name: 'project',
      params: { id: 'project-1' },
      query: { 'workspace-type': ['editing', 'clipping'] },
    };

    expect(routeProjectId(route)).toBe('project-1');
    expect(routeSyncKey(route)).toBe('project:project-1:editing,clipping');
  });

  it('maps new project routes to workspace types', () => {
    expect(draftWorkspaceTypeFromRoute({ name: 'fast-ai-clip-maker-new', query: {} })).toBe('fast ai clip maker');
    expect(draftWorkspaceTypeFromRoute({ name: 'fast-ai-editor-new', query: {} })).toBe('fast ai editor');
    expect(draftWorkspaceTypeFromRoute({ name: 'project-new', query: { 'workspace-type': 'captions' } })).toBe('captions');
    expect(draftWorkspaceTypeFromRoute({ name: 'project-new', query: { 'workspace-type': 'fast-ai-editor' } })).toBe('editing');
  });

  it('keeps labels and persisted workspace route names centralized', () => {
    expect(workspaceTypeLabel('fast ai editor')).toBe('Fast AI Editor');
    expect(routeNameForWorkspaceType('fast ai clip maker')).toBe('fast-ai-clip-maker');
    expect(routeNameForWorkspaceType(undefined)).toBe('project');
  });
});
