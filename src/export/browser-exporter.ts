import { computeTimelineDuration, findActiveClips, type ActiveTimelineClip, type EditorProject, type MediaAsset } from '../engine';

export interface BrowserExportOptions {
  readonly project: EditorProject;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly mimeType?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: BrowserExportProgress) => void;
}

export interface BrowserExportProgress {
  readonly frame: number;
  readonly totalFrames: number;
  readonly time: number;
  readonly duration: number;
  readonly progress: number;
  readonly phase: 'preparing' | 'rendering' | 'finalizing';
}

export interface BrowserExportResult {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly audioIncluded: boolean;
}

type RenderableSource = HTMLVideoElement | HTMLImageElement;

interface SourceCacheEntry {
  readonly asset: MediaAsset;
  readonly element: RenderableSource;
}

interface ScheduledAudioSource {
  readonly when: number;
  readonly offset: number;
  readonly duration: number;
  readonly buffer: AudioBuffer;
  readonly volume: number;
}

interface AudioMix {
  readonly destination: MediaStreamAudioDestinationNode;
  readonly included: boolean;
  start: () => Promise<void>;
  close: () => Promise<void>;
}

export class BrowserExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserExportError';
  }
}

export async function exportProjectToWebM(options: BrowserExportOptions): Promise<BrowserExportResult> {
  const duration = computeTimelineDuration(options.project);
  if (duration <= 0) {
    throw new BrowserExportError('Timeline has no renderable duration.');
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new BrowserExportError('MediaRecorder is not available in this browser.');
  }

  const width = options.width ?? options.project.timeline.settings.width;
  const height = options.height ?? options.project.timeline.settings.height;
  const fps = options.fps ?? options.project.timeline.settings.fps;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    throw new BrowserExportError('Canvas 2D rendering is not available.');
  }

  const stream = canvas.captureStream(fps);
  const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  if (!videoTrack) {
    throw new BrowserExportError('Canvas capture stream could not be created.');
  }

  let sources = new Map<string, SourceCacheEntry>();
  let audioMix: AudioMix | null = null;
  let recorder: MediaRecorder | null = null;

  try {
    sources = await loadRenderableSources(options.project, options.signal);
    audioMix = await createAudioMix(options.project, duration, options.signal);
    if (audioMix?.included) {
      for (const track of audioMix.destination.stream.getAudioTracks()) {
        stream.addTrack(track);
      }
    }

    const mimeType = options.mimeType ?? getSupportedVideoMimeType(audioMix?.included ?? false);
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const activeRecorder = recorder;
    const chunks: Blob[] = [];
    activeRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    const frameDurationMs = 1000 / fps;

    options.onProgress?.({
      frame: 0,
      totalFrames,
      time: 0,
      duration,
      progress: 0,
      phase: 'preparing',
    });

    const stopPromise = new Promise<void>((resolve, reject) => {
      activeRecorder.onstop = () => resolve();
      activeRecorder.onerror = () => reject(new BrowserExportError('MediaRecorder failed during export.'));
    });

    await drawTimelineFrame({
      project: options.project,
      sources,
      context,
      width,
      height,
      time: 0,
      signal: options.signal,
    });
    await presentCanvasFrame(videoTrack, options.signal);

    activeRecorder.start(1000);
    videoTrack.requestFrame();
    await audioMix?.start();
    const recordingStartedAt = performance.now();

    options.onProgress?.({
      frame: 1,
      totalFrames,
      time: 0,
      duration,
      progress: 1 / totalFrames,
      phase: 'rendering',
    });

    let nextFrame = 1;
    while (nextFrame < totalFrames) {
      throwIfAborted(options.signal);

      await delayUntil(recordingStartedAt + nextFrame * frameDurationMs, options.signal);

      const elapsedFrames = Math.floor(Math.max(0, performance.now() - recordingStartedAt) / frameDurationMs);
      const frame = Math.min(totalFrames - 1, Math.max(nextFrame, elapsedFrames));
      const time = Math.min(frame / fps, duration);
      await drawTimelineFrame({
        project: options.project,
        sources,
        context,
        width,
        height,
        time,
        signal: options.signal,
      });

      await presentCanvasFrame(videoTrack, options.signal);
      nextFrame = frame + 1;
      options.onProgress?.({
        frame: frame + 1,
        totalFrames,
        time,
        duration,
        progress: (frame + 1) / totalFrames,
        phase: 'rendering',
      });
    }

    await delayUntil(recordingStartedAt + duration * 1000, options.signal);

    options.onProgress?.({
      frame: totalFrames,
      totalFrames,
      time: duration,
      duration,
      progress: 1,
      phase: 'finalizing',
    });

    activeRecorder.stop();
    await stopPromise;
    await audioMix?.close();
    cleanupSources(sources);
    stopStream(stream);

    return {
      blob: new Blob(chunks, { type: mimeType }),
      mimeType: mimeType || activeRecorder.mimeType || 'video/webm',
      duration,
      width,
      height,
      fps,
      audioIncluded: audioMix?.included ?? false,
    };
  } catch (error) {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    await audioMix?.close();
    cleanupSources(sources);
    stopStream(stream);
    throw error;
  }
}

export function getSupportedVideoMimeType(includeAudio = false): string {
  const candidates = includeAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? '';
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

    const element = asset.kind === 'image' ? await loadImage(asset.src, signal) : await loadVideo(asset.src, signal);
    entries.set(assetId, { asset, element });
  }

  return entries;
}

async function createAudioMix(project: EditorProject, duration: number, signal?: AbortSignal): Promise<AudioMix | null> {
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    return null;
  }

  const sampleRate = project.timeline.settings.sampleRate;
  const scheduledSources: ScheduledAudioSource[] = [];

  for (const track of project.timeline.tracks) {
    if (track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      throwIfAborted(signal);

      if (clip.audio.muted || clip.audio.volume <= 0 || clip.start >= duration) {
        continue;
      }

      const asset = project.mediaAssets[clip.assetId];
      if (!asset || asset.kind === 'image') {
        continue;
      }

      const buffer = await decodeAudioBuffer(asset.src, sampleRate, signal);
      if (!buffer || clip.sourceStart >= buffer.duration) {
        continue;
      }

      const playableDuration = Math.min(clip.duration, buffer.duration - clip.sourceStart, duration - clip.start);
      if (playableDuration <= 0) {
        continue;
      }

      scheduledSources.push({
        when: clip.start,
        offset: clip.sourceStart,
        duration: playableDuration,
        buffer,
        volume: Math.max(0, clip.audio.volume),
      });
    }
  }

  if (scheduledSources.length === 0) {
    return null;
  }

  const offlineContext = new OfflineAudioContext({
    numberOfChannels: 2,
    length: Math.max(1, Math.ceil(duration * sampleRate)),
    sampleRate,
  });

  for (const scheduled of scheduledSources) {
    const source = offlineContext.createBufferSource();
    const gain = offlineContext.createGain();
    source.buffer = scheduled.buffer;
    gain.gain.value = scheduled.volume;
    source.connect(gain).connect(offlineContext.destination);
    source.start(scheduled.when, scheduled.offset, scheduled.duration);
  }

  const mixedBuffer = await offlineContext.startRendering();
  const playbackContext = new AudioContext({ sampleRate });
  const destination = playbackContext.createMediaStreamDestination();
  let playbackSource: AudioBufferSourceNode | null = null;

  return {
    destination,
    included: true,
    start: async () => {
      playbackSource = playbackContext.createBufferSource();
      playbackSource.buffer = mixedBuffer;
      playbackSource.connect(destination);
      playbackSource.start(playbackContext.currentTime + 0.05);
      await playbackContext.resume();
    },
    close: async () => {
      if (playbackSource) {
        try {
          playbackSource.stop();
        } catch {
          // The source may already have ended by the time export finalizes.
        }
      }
      if (playbackContext.state !== 'closed') {
        await playbackContext.close();
      }
    },
  };
}

async function decodeAudioBuffer(src: string, sampleRate: number, signal?: AbortSignal) {
  try {
    const response = await fetch(src, { signal });
    const data = await response.arrayBuffer();
    const decodeContext = new OfflineAudioContext({
      numberOfChannels: 2,
      length: 1,
      sampleRate,
    });
    return await decodeContext.decodeAudioData(data);
  } catch {
    return null;
  }
}

async function drawTimelineFrame(input: {
  project: EditorProject;
  sources: Map<string, SourceCacheEntry>;
  context: CanvasRenderingContext2D;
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
}

function compareCompositeOrder(a: ActiveTimelineClip, b: ActiveTimelineClip) {
  return b.trackIndex - a.trackIndex || a.clip.start - b.clip.start;
}

function drawRenderable(
  context: CanvasRenderingContext2D,
  source: RenderableSource,
  active: ActiveTimelineClip,
  canvasWidth: number,
  canvasHeight: number,
) {
  const mediaWidth = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const mediaHeight = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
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
      reject(new BrowserExportError(`Could not load video source: ${src}`));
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

function loadImage(src: string, signal?: AbortSignal) {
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
      reject(new BrowserExportError(`Could not load image source: ${src}`));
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
      reject(new BrowserExportError('Video seek failed during export.'));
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
      reject(new BrowserExportError('Video frame data was not available during export.'));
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

async function presentCanvasFrame(track: CanvasCaptureMediaStreamTrack, signal?: AbortSignal) {
  await nextAnimationFrame(signal);
  track.requestFrame();
}

function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const timeoutId = window.setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timeoutId);
      cleanup();
      reject(new DOMException('Export aborted.', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  }).finally(() => {
    signal?.throwIfAborted();
  });
}

function delayUntil(deadline: number, signal?: AbortSignal) {
  const remaining = deadline - performance.now();
  if (remaining <= 0) {
    return Promise.resolve();
  }

  return delay(remaining, signal);
}

function cleanupSources(sources: Map<string, SourceCacheEntry>) {
  for (const source of sources.values()) {
    if (source.element instanceof HTMLVideoElement) {
      source.element.pause();
      source.element.removeAttribute('src');
      source.element.load();
    }
  }
}

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}
