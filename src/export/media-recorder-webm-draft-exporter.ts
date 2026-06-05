import { computeTimelineDuration, type EditorProject } from '../engine';
import { renderTimelineAudioBuffer } from './timeline-audio-mix';
import { TimelineCanvasRenderer } from './timeline-canvas-renderer';
import type { ProjectExporter, ProjectExportProgress, ProjectExportResult, ProjectExportSettings } from './types';

export interface MediaRecorderWebMDraftExportOptions extends ProjectExportSettings {
  readonly project: EditorProject;
}

export type MediaRecorderWebMDraftExportProgress = ProjectExportProgress;
export type MediaRecorderWebMDraftExportResult = ProjectExportResult;

interface AudioMix {
  readonly destination: MediaStreamAudioDestinationNode;
  readonly included: boolean;
  start: () => Promise<void>;
  close: () => Promise<void>;
}

export class MediaRecorderWebMDraftExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaRecorderWebMDraftExportError';
  }
}

export { TimelineCanvasRenderer, type TimelineCanvasRendererOptions } from './timeline-canvas-renderer';

export const mediaRecorderWebMDraftExporter: ProjectExporter = {
  id: 'media-recorder-webm-draft',
  label: 'Fast Draft WebM',
  format: 'webm',
  extension: 'webm',
  export: (projectSnapshot, settings) => exportProjectWithMediaRecorderWebMDraft({ project: projectSnapshot, ...settings }),
};

export async function exportProjectWithMediaRecorderWebMDraft(options: MediaRecorderWebMDraftExportOptions): Promise<MediaRecorderWebMDraftExportResult> {
  const duration = computeTimelineDuration(options.project);
  if (duration <= 0) {
    throw new MediaRecorderWebMDraftExportError('Timeline has no renderable duration.');
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new MediaRecorderWebMDraftExportError('MediaRecorder is not available in this browser.');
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
    throw new MediaRecorderWebMDraftExportError('Canvas 2D rendering is not available.');
  }

  const stream = canvas.captureStream(fps);
  const videoTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  if (!videoTrack) {
    throw new MediaRecorderWebMDraftExportError('Canvas capture stream could not be created.');
  }

  let renderer: TimelineCanvasRenderer | null = null;
  let audioMix: AudioMix | null = null;
  let recorder: MediaRecorder | null = null;

  try {
    renderer = new TimelineCanvasRenderer({ project: options.project, context, width, height, signal: options.signal });
    await renderer.prepare();
    audioMix = await createAudioMix(options.project, duration, options.signal);
    if (audioMix?.included) {
      for (const track of audioMix.destination.stream.getAudioTracks()) {
        stream.addTrack(track);
      }
    }

    const mimeType = options.mimeType ?? getSupportedVideoMimeType(audioMix?.included ?? false);
    const recorderOptions: MediaRecorderOptions = {};
    if (mimeType) {
      recorderOptions.mimeType = mimeType;
    }
    const videoBitsPerSecond = options.videoBitrate ?? options.bitrate;
    if (videoBitsPerSecond !== undefined) {
      recorderOptions.videoBitsPerSecond = videoBitsPerSecond;
    }
    if (audioMix?.included && options.audioBitrate !== undefined) {
      recorderOptions.audioBitsPerSecond = options.audioBitrate;
    }
    recorder = new MediaRecorder(stream, recorderOptions);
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
      activeRecorder.onerror = () => reject(new MediaRecorderWebMDraftExportError('MediaRecorder failed during export.'));
    });

    await renderer.drawFrame(0);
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
      await renderer.drawFrame(time);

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
    renderer.dispose();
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
    renderer?.dispose();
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

async function createAudioMix(project: EditorProject, duration: number, signal?: AbortSignal): Promise<AudioMix | null> {
  if (typeof AudioContext === 'undefined') {
    return null;
  }

  const sampleRate = project.timeline.settings.sampleRate;
  const mixedBuffer = await renderTimelineAudioBuffer(project, duration, signal);
  if (!mixedBuffer) {
    return null;
  }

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

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}
