import { findActiveClips, type ActiveTimelineClip, type EditorProject, type MediaAsset } from '../engine';
import { drawCaptionBurnIn } from './caption-renderer';

type ExportCanvasRenderingContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type RenderableSource = HTMLVideoElement | HTMLImageElement | ImageBitmap;

interface SourceCacheEntry {
  readonly asset: MediaAsset;
  readonly element: RenderableSource;
}

export interface TimelineCanvasRendererOptions {
  readonly project: EditorProject;
  readonly context: ExportCanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly signal?: AbortSignal;
}

export class TimelineCanvasRenderer {
  readonly project: EditorProject;
  readonly context: ExportCanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly signal?: AbortSignal;
  private sources = new Map<string, SourceCacheEntry>();

  constructor(options: TimelineCanvasRendererOptions) {
    this.project = options.project;
    this.context = options.context;
    this.width = options.width;
    this.height = options.height;
    this.signal = options.signal;
  }

  async prepare() {
    this.sources = await loadRenderableSources(this.project, this.signal);
  }

  async drawFrame(time: number) {
    await drawTimelineFrame({
      project: this.project,
      sources: this.sources,
      context: this.context,
      width: this.width,
      height: this.height,
      time,
      signal: this.signal,
    });
  }

  dispose() {
    cleanupSources(this.sources);
    this.sources = new Map();
  }
}

class TimelineCanvasRendererError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimelineCanvasRendererError';
  }
}

async function loadRenderableSources(project: EditorProject, signal?: AbortSignal) {
  const entries = new Map<string, SourceCacheEntry>();
  const renderableAssetIds = new Set<string>();

  for (const track of project.timeline.tracks) {
    if (track.kind !== 'video' || track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      renderableAssetIds.add(clip.assetId);
    }
  }

  for (const assetId of renderableAssetIds) {
    throwIfAborted(signal);
    const asset = project.mediaAssets[assetId];
    if (!asset || asset.kind === 'audio') {
      continue;
    }

    const element = asset.kind === 'image' ? await loadImageSource(asset.src, signal) : await loadVideo(asset.src, signal);
    entries.set(assetId, { asset, element });
  }

  return entries;
}

async function drawTimelineFrame(input: {
  project: EditorProject;
  sources: Map<string, SourceCacheEntry>;
  context: ExportCanvasRenderingContext2D;
  width: number;
  height: number;
  time: number;
  signal?: AbortSignal;
}) {
  const { context, width, height } = input;
  const activeClips = findActiveClips(input.project, input.time)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort(compareCompositeOrder);

  for (const active of activeClips) {
    throwIfAborted(input.signal);
    const source = input.sources.get(active.clip.assetId);
    if (!source) {
      continue;
    }

    if (source.asset.kind === 'video') {
      await seekVideo(source.element as HTMLVideoElement, active.sourceTime, input.signal);
    }
  }

  // The capture stream may sample while async media seeks are pending, so the
  // previous frame stays on the canvas until all sources are ready to draw.
  context.save();
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  context.restore();

  for (const active of activeClips) {
    throwIfAborted(input.signal);
    const source = input.sources.get(active.clip.assetId);
    if (!source) {
      continue;
    }

    drawRenderable(context, source.element, active, width, height);
  }

  drawCaptionBurnIn({
    project: input.project,
    context: context as CanvasRenderingContext2D,
    width,
    height,
    time: input.time,
  });
}

function compareCompositeOrder(a: ActiveTimelineClip, b: ActiveTimelineClip) {
  return b.trackIndex - a.trackIndex || a.clip.start - b.clip.start;
}

function drawRenderable(
  context: ExportCanvasRenderingContext2D,
  source: RenderableSource,
  active: ActiveTimelineClip,
  canvasWidth: number,
  canvasHeight: number,
) {
  const mediaWidth = isVideoElement(source) ? source.videoWidth : isImageBitmap(source) ? source.width : source.naturalWidth;
  const mediaHeight = isVideoElement(source) ? source.videoHeight : isImageBitmap(source) ? source.height : source.naturalHeight;
  if (mediaWidth <= 0 || mediaHeight <= 0) {
    return;
  }

  const crop = active.clip.crop;
  const sx = mediaWidth * crop.left;
  const sy = mediaHeight * crop.top;
  const sw = mediaWidth * Math.max(0.001, 1 - crop.left - crop.right);
  const sh = mediaHeight * Math.max(0.001, 1 - crop.top - crop.bottom);
  const fit = containRect(sw, sh, canvasWidth, canvasHeight);
  const transform = active.clip.transform;

  context.save();
  context.globalAlpha = transform.opacity;
  context.translate(canvasWidth / 2 + transform.x, canvasHeight / 2 + transform.y);
  context.rotate((transform.rotation * Math.PI) / 180);
  context.scale(transform.scaleX, transform.scaleY);
  context.drawImage(source, sx, sy, sw, sh, -fit.width / 2, -fit.height / 2, fit.width, fit.height);
  context.restore();
}

function containRect(sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number) {
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  return {
    width: sourceWidth * scale,
    height: sourceHeight * scale,
  };
}

function loadVideo(src: string, signal?: AbortSignal) {
  return new Promise<HTMLVideoElement>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new TimelineCanvasRendererError('Video sources cannot be loaded in this worker.'));
      return;
    }

    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const resolveIfReady = () => {
      if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        cleanup();
        resolve(video);
      }
    };
    const onLoadedMetadata = () => resolveIfReady();
    const onLoadedData = () => resolveIfReady();
    const onCanPlay = () => resolveIfReady();
    const onError = () => {
      cleanup();
      reject(new TimelineCanvasRendererError(`Could not load video source: ${src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
    video.addEventListener('loadeddata', onLoadedData, { once: true });
    video.addEventListener('canplay', onCanPlay, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.src = src;
    video.load();
  });
}

function loadImageSource(src: string, signal?: AbortSignal): Promise<HTMLImageElement | ImageBitmap> {
  if (typeof Image !== 'undefined') {
    return loadImageElement(src, signal);
  }

  if (typeof createImageBitmap === 'function') {
    return loadImageBitmap(src, signal);
  }

  return Promise.reject(new TimelineCanvasRendererError('Image rendering is not available in this worker.'));
}

function loadImageElement(src: string, signal?: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';

    const cleanup = () => {
      image.removeEventListener('load', onLoad);
      image.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onLoad = () => {
      cleanup();
      resolve(image);
    };
    const onError = () => {
      cleanup();
      reject(new TimelineCanvasRendererError(`Could not load image source: ${src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    image.addEventListener('load', onLoad, { once: true });
    image.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    image.src = src;
  });
}

async function loadImageBitmap(src: string, signal?: AbortSignal) {
  try {
    const response = await fetch(src, { signal });
    const blob = await response.blob();
    return await createImageBitmap(blob);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }

    throw new TimelineCanvasRendererError(`Could not load image source: ${src}`);
  }
}

async function seekVideo(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  const safeTime = Math.min(Math.max(time, 0), Math.max(0, (video.duration || time) - 0.001));
  if (Math.abs(video.currentTime - safeTime) < 0.01 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const resolveIfReady = () => {
      if (!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        cleanup();
        resolve();
      }
    };
    const onSeeked = () => resolveIfReady();
    const onLoadedData = () => resolveIfReady();
    const onCanPlay = () => resolveIfReady();
    const onError = () => {
      cleanup();
      reject(new TimelineCanvasRendererError('Video seek failed during export.'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('loadeddata', onLoadedData, { once: true });
    video.addEventListener('canplay', onCanPlay, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = safeTime;
    resolveIfReady();
  });

  await waitForDecodedVideoFrame(video, signal);
}

async function waitForDecodedVideoFrame(video: HTMLVideoElement, signal?: AbortSignal) {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    await waitForCurrentVideoData(video, signal);
  }

  if (supportsVideoFrameCallback(video)) {
    await waitForVideoFrameCallback(video, signal);
    return;
  }

  await nextAnimationFrame(signal);
}

function waitForCurrentVideoData(video: HTMLVideoElement, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onReady = () => {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        cleanup();
        resolve();
      }
    };
    const onError = () => {
      cleanup();
      reject(new TimelineCanvasRendererError('Video frame data was not available during export.'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('canplay', onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    onReady();
  });
}

interface VideoFrameCallbackVideo extends HTMLVideoElement {
  requestVideoFrameCallback: HTMLVideoElement['requestVideoFrameCallback'];
  cancelVideoFrameCallback: HTMLVideoElement['cancelVideoFrameCallback'];
}

function supportsVideoFrameCallback(video: HTMLVideoElement): video is VideoFrameCallbackVideo {
  return typeof (video as Partial<VideoFrameCallbackVideo>).requestVideoFrameCallback === 'function';
}

function waitForVideoFrameCallback(video: VideoFrameCallbackVideo, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let frameCallbackHandle: number | null = null;
    let timeoutId: number | null = null;

    const cleanup = () => {
      if (frameCallbackHandle !== null) {
        video.cancelVideoFrameCallback(frameCallbackHandle);
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    frameCallbackHandle = video.requestVideoFrameCallback((_now, _metadata) => finish());
    timeoutId = window.setTimeout(() => finish(), 250);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function nextAnimationFrame(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let requestId = 0;

    const cleanup = () => {
      if (requestId) {
        window.cancelAnimationFrame(requestId);
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    requestId = window.requestAnimationFrame(() => finish());
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function cleanupSources(sources: Map<string, SourceCacheEntry>) {
  for (const source of sources.values()) {
    if (isVideoElement(source.element)) {
      source.element.pause();
      source.element.removeAttribute('src');
      source.element.load();
    } else if (isImageBitmap(source.element)) {
      source.element.close();
    }
  }
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

function isVideoElement(source: RenderableSource): source is HTMLVideoElement {
  return typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement;
}

function isImageBitmap(source: RenderableSource): source is ImageBitmap {
  return typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
}
