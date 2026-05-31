import { findActiveClips, type EditorProject } from '../engine';
import { TimelineCanvasRenderer } from '../export/timeline-canvas-renderer';

export interface GenerateProjectCoverOptions {
  readonly maxLongEdge?: number;
  readonly type?: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly quality?: number;
  readonly signal?: AbortSignal;
}

const DEFAULT_MAX_LONG_EDGE = 480;
const DEFAULT_COVER_TYPE = 'image/jpeg';
const DEFAULT_COVER_QUALITY = 0.72;

export async function generateProjectCoverDataUrl(
  project: EditorProject,
  options: GenerateProjectCoverOptions = {},
): Promise<string | null> {
  if (typeof document === 'undefined') {
    return null;
  }

  const time = firstVisibleVisualFrameTime(project);
  if (time === null) {
    return null;
  }

  const dimensions = coverDimensions(project, options.maxLongEdge ?? DEFAULT_MAX_LONG_EDGE);
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;

  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    return null;
  }

  const renderer = new TimelineCanvasRenderer({
    project,
    context,
    width: dimensions.width,
    height: dimensions.height,
    signal: options.signal,
  });

  try {
    await renderer.prepare();
    await renderer.drawFrame(time);
    return canvas.toDataURL(
      options.type ?? DEFAULT_COVER_TYPE,
      options.quality ?? DEFAULT_COVER_QUALITY,
    );
  } finally {
    renderer.dispose();
  }
}

function firstVisibleVisualFrameTime(project: EditorProject): number | null {
  let firstTime: number | null = null;

  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video' || track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      const asset = project.mediaAssets[clip.assetId];
      if (!asset || asset.kind === 'audio' || clip.duration <= 0) {
        continue;
      }

      firstTime = firstTime === null ? clip.start : Math.min(firstTime, clip.start);
    }
  }

  if (firstTime === null) {
    return null;
  }

  const hasActiveVisual = findActiveClips(project, firstTime).some(({ clip, track }) => {
    const asset = project.mediaAssets[clip.assetId];
    return track.kind === 'video' && !track.hidden && !track.muted && asset && asset.kind !== 'audio';
  });

  return hasActiveVisual ? firstTime : null;
}

function coverDimensions(project: EditorProject, maxLongEdge: number) {
  const sourceWidth = Math.max(1, project.timeline.settings.width);
  const sourceHeight = Math.max(1, project.timeline.settings.height);
  const scale = Math.min(1, Math.max(1, maxLongEdge) / Math.max(sourceWidth, sourceHeight));

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  };
}
