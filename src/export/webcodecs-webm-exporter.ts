import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Output,
  QUALITY_HIGH,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type Quality,
  type VideoCodec,
} from 'mediabunny';
import { computeTimelineDuration, type EditorProject } from '../engine';
import {
  mediaRecorderWebMDraftExporter,
  type MediaRecorderWebMDraftExportResult,
} from './media-recorder-webm-draft-exporter';
import { renderTimelineAudioBuffer } from './timeline-audio-mix';
import { TimelineCanvasRenderer } from './timeline-canvas-renderer';
import type { ProjectExporter, ProjectExportProgress, ProjectExportSettings } from './types';

export interface WebCodecsWebMExportOptions extends ProjectExportSettings {
  readonly project: EditorProject;
}

export type WebCodecsWebMExportProgress = ProjectExportProgress;
export type WebCodecsWebMExportResult = MediaRecorderWebMDraftExportResult;

interface WebMOutputPipeline {
  readonly output: Output<WebMOutputFormat, BufferTarget>;
  readonly target: BufferTarget;
  readonly videoSource: CanvasSource;
  readonly audioSource: AudioBufferSource | null;
}

type ExportCanvas = HTMLCanvasElement | OffscreenCanvas;
type ExportCanvasRenderingContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface EncodableTimelineAudio {
  readonly buffer: AudioBuffer;
  readonly codec: AudioCodec;
}

const WEBM_MIME_TYPE = 'video/webm';
const PREFERRED_WEBM_VIDEO_CODECS: VideoCodec[] = ['vp9', 'vp8', 'av1'];
const PREFERRED_WEBM_AUDIO_CODECS: AudioCodec[] = ['opus', 'vorbis'];
const DEFAULT_AUDIO_BITRATE = 128_000;

export class WebCodecsWebMExportError extends Error {
  readonly fallbackToMediaRecorder: boolean;

  constructor(message: string, fallbackToMediaRecorder = false) {
    super(message);
    this.name = 'WebCodecsWebMExportError';
    this.fallbackToMediaRecorder = fallbackToMediaRecorder;
  }
}

export const webCodecsWebMExporter: ProjectExporter = {
  id: 'webcodecs-webm-draft',
  label: 'Fast Draft WebM',
  format: 'webm',
  extension: 'webm',
  export: (projectSnapshot, settings) => exportProjectWithWebCodecsWebM({ project: projectSnapshot, ...settings }),
};

export async function exportProjectWithWebCodecsWebM(
  options: WebCodecsWebMExportOptions,
): Promise<WebCodecsWebMExportResult> {
  const { project, ...settings } = options;
  const { exportProjectWithWebCodecsWorkerFallback } = await import('./export-worker-client');
  return exportProjectWithWebCodecsWorkerFallback(
    'webm',
    project,
    settings,
    exportProjectWithWebCodecsWebMOnCurrentThread,
  );
}

export async function exportProjectWithWebCodecsWebMOnCurrentThread(
  options: WebCodecsWebMExportOptions,
): Promise<WebCodecsWebMExportResult> {
  try {
    return await exportProjectWithWebCodecsWebMOnly(options);
  } catch (error) {
    if (!shouldFallbackToMediaRecorder(error)) {
      throw error;
    }
    if (typeof document === 'undefined') {
      throw error;
    }

    const { project, ...fallbackSettings } = options;
    return mediaRecorderWebMDraftExporter.export(project, fallbackSettings);
  }
}

async function exportProjectWithWebCodecsWebMOnly(
  options: WebCodecsWebMExportOptions,
): Promise<WebCodecsWebMExportResult> {
  const timelineDuration = computeTimelineDuration(options.project);
  if (timelineDuration <= 0) {
    throw new WebCodecsWebMExportError('Timeline has no renderable duration.');
  }

  if (typeof VideoEncoder === 'undefined') {
    throw new WebCodecsWebMExportError(
      'WebCodecs video encoding is not available in this browser.',
      true,
    );
  }

  const width = options.width ?? options.project.timeline.settings.width;
  const height = options.height ?? options.project.timeline.settings.height;
  const fps = options.fps ?? options.project.timeline.settings.fps;
  const frameDuration = 1 / fps;
  const totalFrames = Math.max(1, Math.ceil(timelineDuration * fps));
  const renderedDuration = totalFrames * frameDuration;
  const videoBitrate = options.videoBitrate ?? options.bitrate ?? QUALITY_HIGH;
  const audioBitrate = options.audioBitrate ?? DEFAULT_AUDIO_BITRATE;
  const outputFormat = new WebMOutputFormat({ appendOnly: false });
  const videoCodec = await getPreferredVideoCodec(outputFormat, width, height, videoBitrate);
  if (!videoCodec) {
    throw new WebCodecsWebMExportError('No browser-supported WebM video encoder is available.', true);
  }

  const canvas = createExportCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false }) as ExportCanvasRenderingContext2D | null;
  if (!context) {
    throw new WebCodecsWebMExportError('Canvas 2D rendering is not available.');
  }

  let renderer: TimelineCanvasRenderer | null = null;
  let pipeline: WebMOutputPipeline | null = null;
  let outputStarted = false;

  try {
    options.onProgress?.({
      frame: 0,
      totalFrames,
      time: 0,
      duration: renderedDuration,
      progress: 0,
      phase: 'preparing',
    });

    renderer = new TimelineCanvasRenderer({ project: options.project, context, width, height, signal: options.signal });
    await renderer.prepare();

    const audio = await getEncodableTimelineAudio(
      options.project,
      renderedDuration,
      outputFormat,
      audioBitrate,
      options.signal,
    );
    pipeline = createWebMOutputPipeline({
      canvas,
      fps,
      totalFrames,
      videoCodec,
      videoBitrate,
      audioCodec: audio?.codec ?? null,
      audioBitrate,
    });

    await pipeline.output.start();
    outputStarted = true;

    if (audio && pipeline.audioSource) {
      await pipeline.audioSource.add(audio.buffer);
      pipeline.audioSource.close();
    }

    for (let frame = 0; frame < totalFrames; frame += 1) {
      throwIfAborted(options.signal);

      const timestamp = frame * frameDuration;
      const drawTime = Math.min(timestamp, timelineDuration);
      await renderer.drawFrame(drawTime);
      await pipeline.videoSource.add(timestamp, frameDuration, {
        keyFrame: frame % Math.max(1, Math.round(fps * 2)) === 0,
      });

      options.onProgress?.({
        frame: frame + 1,
        totalFrames,
        time: Math.min((frame + 1) * frameDuration, renderedDuration),
        duration: renderedDuration,
        progress: (frame + 1) / totalFrames,
        phase: 'rendering',
      });
    }

    options.onProgress?.({
      frame: totalFrames,
      totalFrames,
      time: renderedDuration,
      duration: renderedDuration,
      progress: 1,
      phase: 'finalizing',
    });

    pipeline.videoSource.close();
    const finalizedPipeline = pipeline;
    await finalizedPipeline.output.finalize();
    outputStarted = false;
    renderer.dispose();

    const buffer = finalizedPipeline.target.buffer;
    if (!buffer) {
      throw new WebCodecsWebMExportError('WebM output did not produce a buffer.');
    }

    const mimeType = await finalizedPipeline.output.getMimeType().catch(() => options.mimeType ?? WEBM_MIME_TYPE);
    return {
      blob: new Blob([buffer], { type: options.mimeType ?? mimeType ?? WEBM_MIME_TYPE }),
      mimeType: options.mimeType ?? mimeType ?? WEBM_MIME_TYPE,
      duration: renderedDuration,
      width,
      height,
      fps,
      audioIncluded: Boolean(audio && finalizedPipeline.audioSource),
    };
  } catch (error) {
    const failedPipeline = pipeline;
    if (
      outputStarted
      && failedPipeline
      && failedPipeline.output.state !== 'finalized'
      && failedPipeline.output.state !== 'canceled'
    ) {
      await failedPipeline.output.cancel().catch(() => undefined);
    }
    renderer?.dispose();
    throw error;
  }
}

async function getPreferredVideoCodec(
  outputFormat: WebMOutputFormat,
  width: number,
  height: number,
  bitrate: number | Quality,
) {
  const supportedCodecs = outputFormat.getSupportedVideoCodecs();
  const preferredSupportedCodecs = PREFERRED_WEBM_VIDEO_CODECS.filter((codec) => supportedCodecs.includes(codec));
  const candidates = [
    ...preferredSupportedCodecs,
    ...supportedCodecs.filter((codec) => !preferredSupportedCodecs.includes(codec)),
  ];
  return getFirstEncodableVideoCodec(candidates, {
    width,
    height,
    bitrate,
  });
}

async function getEncodableTimelineAudio(
  project: EditorProject,
  duration: number,
  outputFormat: WebMOutputFormat,
  bitrate: number,
  signal?: AbortSignal,
): Promise<EncodableTimelineAudio | null> {
  if (typeof AudioEncoder === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    return null;
  }

  const audioBuffer = await renderTimelineAudioBuffer(project, duration, signal);
  if (!audioBuffer) {
    return null;
  }

  const audioCodec = await getPreferredAudioCodec(outputFormat, audioBuffer, bitrate);
  if (!audioCodec) {
    // Keep WebCodecs WebM video-only when WebM audio encoding is unavailable. MediaRecorder fallback is reserved
    // for missing WebCodecs/video support because its WebM duration metadata is not reliable.
    return null;
  }

  return { buffer: audioBuffer, codec: audioCodec };
}

async function getPreferredAudioCodec(
  outputFormat: WebMOutputFormat,
  audioBuffer: AudioBuffer,
  bitrate: number,
) {
  const supportedCodecs = outputFormat.getSupportedAudioCodecs();
  const preferredSupportedCodecs = PREFERRED_WEBM_AUDIO_CODECS.filter((codec) => supportedCodecs.includes(codec));
  const candidates = [
    ...preferredSupportedCodecs,
    ...supportedCodecs.filter((codec) => !preferredSupportedCodecs.includes(codec)),
  ];
  return getFirstEncodableAudioCodec(candidates, {
    numberOfChannels: audioBuffer.numberOfChannels,
    sampleRate: audioBuffer.sampleRate,
    bitrate,
  });
}

function createWebMOutputPipeline(options: {
  readonly canvas: ExportCanvas;
  readonly fps: number;
  readonly totalFrames: number;
  readonly videoCodec: VideoCodec;
  readonly videoBitrate: number | Quality;
  readonly audioCodec: AudioCodec | null;
  readonly audioBitrate: number;
}): WebMOutputPipeline {
  const target = new BufferTarget();
  const output = new Output({
    format: new WebMOutputFormat({ appendOnly: false }),
    target,
  });
  const videoSource = new CanvasSource(options.canvas, {
    codec: options.videoCodec,
    bitrate: options.videoBitrate,
    keyFrameInterval: 2,
    latencyMode: 'quality',
    alpha: 'discard',
  });
  output.addVideoTrack(videoSource, {
    frameRate: options.fps,
    maximumPacketCount: options.totalFrames,
  });

  const audioSource = options.audioCodec
    ? new AudioBufferSource({
        codec: options.audioCodec,
        bitrate: options.audioBitrate,
      })
    : null;
  if (audioSource) {
    output.addAudioTrack(audioSource);
  }

  return { output, target, videoSource, audioSource };
}

function shouldFallbackToMediaRecorder(error: unknown) {
  return error instanceof WebCodecsWebMExportError && error.fallbackToMediaRecorder;
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

function createExportCanvas(width: number, height: number): ExportCanvas {
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') {
    return new OffscreenCanvas(width, height);
  }

  if (typeof document === 'undefined') {
    throw new WebCodecsWebMExportError('Canvas 2D rendering is not available in this worker.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
