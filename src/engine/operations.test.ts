import { describe, expect, it } from 'vitest';
import {
  EngineError,
  addClip,
  addMediaAsset,
  computeTimelineDuration,
  createDefaultEditorProject,
  splitClip,
  updateProjectMetadata,
} from './index';

function projectWithVideoAsset() {
  const project = createDefaultEditorProject({ id: 'project-1', name: 'Test project' });
  return addMediaAsset(project, {
    id: 'asset-video',
    kind: 'video',
    name: 'Interview',
    src: 'blob:test-video',
    duration: 10,
  }).project;
}

describe('engine operations', () => {
  it('rejects overlapping clips on the same track', () => {
    const project = projectWithVideoAsset();
    const withClip = addClip(project, {
      id: 'clip-a',
      assetId: 'asset-video',
      trackId: 'track-video-1',
      start: 0,
      duration: 4,
    }).project;

    expect(() =>
      addClip(withClip, {
        id: 'clip-b',
        assetId: 'asset-video',
        trackId: 'track-video-1',
        start: 3,
        duration: 2,
      }),
    ).toThrow(EngineError);
  });

  it('splits clips while preserving source timing and duration', () => {
    const project = projectWithVideoAsset();
    const withClip = addClip(project, {
      id: 'clip-a',
      assetId: 'asset-video',
      trackId: 'track-video-1',
      start: 1,
      sourceStart: 2,
      duration: 6,
    }).project;

    const result = splitClip(withClip, {
      clipId: 'clip-a',
      newClipId: 'clip-b',
      time: 4,
    });

    expect(result.value[0]).toMatchObject({ id: 'clip-a', start: 1, sourceStart: 2, duration: 3 });
    expect(result.value[1]).toMatchObject({ id: 'clip-b', start: 4, sourceStart: 5, duration: 3 });
    expect(computeTimelineDuration(result.project)).toBe(7);
  });

  it('updates project metadata through a versioned operation', () => {
    const project = createDefaultEditorProject({ id: 'project-1', name: 'Test project' });
    const result = updateProjectMetadata(project, {
      metadata: {
        workspaceType: 'fast ai clip maker',
        activeRunId: 'run-1',
      },
    });

    expect(result.project.metadata).toEqual({
      workspaceType: 'fast ai clip maker',
      activeRunId: 'run-1',
    });
    expect(result.project.version).toBe(project.version + 1);
  });
});
