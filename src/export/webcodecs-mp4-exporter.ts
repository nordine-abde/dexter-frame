import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type Quality,
  type VideoCodec,
} from 'mediabunny';
import { computeTimelineDuration, type EditorProject } from '../engine';
import { renderTimelineAudioBuffer } from './timeline-audio-mix';
import { TimelineCanvasRenderer } from './timeline-canvas-renderer';
import type { ProjectExporter, ProjectExportProgress, ProjectExportResult, ProjectExportSettings } from './types';

export interface WebCodecsMp4ExportOptions extends ProjectExportSettings {
  readonly project: EditorProject;
}

export type WebCodecsMp4ExportProgress = ProjectExportProgress;
export type WebCodecsMp4ExportResult = ProjectExportResult;

interface Mp4OutputPipeline {
  readonly output: Output<Mp4OutputFormat, BufferTarget>;
  readonly target: BufferTarget;
  readonly videoSource: CanvasSource;
  readonly audioSource: AudioBufferSource | null;
}

type ExportCanvas = HTMLCanvasElement | OffscreenCanvas;
type ExportCanvasRenderingContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const MP4_MIME_TYPE = 'video/mp4';
const PREFERRED_MP4_VIDEO_CODECS: VideoCodec[] = ['avc', 'hevc', 'vp9', 'av1'];
const PREFERRED_MP4_AUDIO_CODECS: AudioCodec[] = ['aac'];
const DEFAULT_AUDIO_BITRATE = 128_000;

export class WebCodecsMp4ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebCodecsMp4ExportError';
  }
}

export const webCodecsMp4Exporter: ProjectExporter = {
  id: 'webcodecs-mp4-high-quality',
  label: 'High Quality MP4',
  format: 'mp4',
  extension: 'mp4',
  export: (projectSnapshot, settings) => exportProjectWithWebCodecsMp4({ project: projectSnapshot, ...settings }),
};

export async function exportProjectWithWebCodecsMp4(options: WebCodecsMp4ExportOptions): Promise<WebCodecsMp4ExportResult> {
  const { project, ...settings } = options;
  const { exportProjectWithWebCodecsWorkerFallback } = await import('./export-worker-client');
  return exportProjectWithWebCodecsWorkerFallback(
    'mp4',
    project,
    settings,
    exportProjectWithWebCodecsMp4OnCurrentThread,
  );
}

export async function exportProjectWithWebCodecsMp4OnCurrentThread(
  options: WebCodecsMp4ExportOptions,
): Promise<WebCodecsMp4ExportResult> {
  const duration = computeTimelineDuration(options.project);
  if (duration <= 0) {
    throw new WebCodecsMp4ExportError('Timeline has no renderable duration.');
  }

  if (typeof VideoEncoder === 'undefined') {
    throw new WebCodecsMp4ExportError('WebCodecs video encoding is not available in this browser.');
  }

  const width = options.width ?? options.project.timeline.settings.width;
  const height = options.height ?? options.project.timeline.settings.height;
  const fps = options.fps ?? options.project.timeline.settings.fps;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const frameDuration = 1 / fps;
  const videoBitrate = options.videoBitrate ?? options.bitrate ?? QUALITY_HIGH;
  const audioBitrate = options.audioBitrate ?? DEFAULT_AUDIO_BITRATE;
  const outputFormat = new Mp4OutputFormat();
  const videoCodec = await getPreferredVideoCodec(outputFormat, width, height, videoBitrate);
  if (!videoCodec) {
    throw new WebCodecsMp4ExportError('No browser-supported MP4 video encoder is available.');
  }

  const canvas = createExportCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false }) as ExportCanvasRenderingContext2D | null;
  if (!context) {
    throw new WebCodecsMp4ExportError('Canvas 2D rendering is not available.');
  }

  let renderer: TimelineCanvasRenderer | null = null;
  let pipeline: Mp4OutputPipeline | null = null;
  let outputStarted = false;

  try {
    options.onProgress?.({
      frame: 0,
      totalFrames,
      time: 0,
      duration,
      progress: 0,
      phase: 'preparing',
    });

    renderer = new TimelineCanvasRenderer({ project: options.project, context, width, height, signal: options.signal });
    await renderer.prepare();

    const audioBuffer = await getEncodableTimelineAudio(options.project, duration, audioBitrate, options.signal);
    pipeline = createMp4OutputPipeline({
      canvas,
      fps,
      totalFrames,
      videoCodec,
      videoBitrate,
      audioCodec: audioBuffer ? 'aac' : null,
      audioBitrate,
    });

    await pipeline.output.start();
    outputStarted = true;

    if (audioBuffer && pipeline.audioSource) {
      try {
        await pipeline.audioSource.add(audioBuffer);
        pipeline.audioSource.close();
      } catch {
        await pipeline.output.cancel();
        outputStarted = false;
        pipeline = createMp4OutputPipeline({
          canvas,
          fps,
          totalFrames,
          videoCodec,
          videoBitrate,
          audioCodec: null,
          audioBitrate,
        });
        await pipeline.output.start();
        outputStarted = true;
      }
    }

    for (let frame = 0; frame < totalFrames; frame += 1) {
      throwIfAborted(options.signal);

      const time = Math.min(frame / fps, duration);
      const sampleDuration = frame === totalFrames - 1 ? Math.max(0.001, duration - time) : frameDuration;
      await renderer.drawFrame(time);
      await pipeline.videoSource.add(time, sampleDuration, {
        keyFrame: frame % Math.max(1, Math.round(fps * 2)) === 0,
      });

      options.onProgress?.({
        frame: frame + 1,
        totalFrames,
        time,
        duration,
        progress: (frame + 1) / totalFrames,
        phase: 'rendering',
      });
    }

    options.onProgress?.({
      frame: totalFrames,
      totalFrames,
      time: duration,
      duration,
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
      throw new WebCodecsMp4ExportError('MP4 output did not produce a buffer.');
    }

    const mimeType = await finalizedPipeline.output.getMimeType().catch(() => options.mimeType ?? MP4_MIME_TYPE);
    return {
      blob: new Blob([buffer], { type: options.mimeType ?? mimeType ?? MP4_MIME_TYPE }),
      mimeType: options.mimeType ?? mimeType ?? MP4_MIME_TYPE,
      duration,
      width,
      height,
      fps,
      audioIncluded: Boolean(audioBuffer && finalizedPipeline.audioSource),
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
  outputFormat: Mp4OutputFormat,
  width: number,
  height: number,
  bitrate: number | Quality,
) {
  const supportedCodecs = outputFormat.getSupportedVideoCodecs();
  const preferredSupportedCodecs = PREFERRED_MP4_VIDEO_CODECS.filter((codec) => supportedCodecs.includes(codec));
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
  bitrate: number,
  signal?: AbortSignal,
) {
  if (typeof AudioEncoder === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    return null;
  }

  const audioBuffer = await renderTimelineAudioBuffer(project, duration, signal);
  if (!audioBuffer) {
    return null;
  }

  const audioCodec = await getFirstEncodableAudioCodec(PREFERRED_MP4_AUDIO_CODECS, {
    numberOfChannels: audioBuffer.numberOfChannels,
    sampleRate: audioBuffer.sampleRate,
    bitrate,
  });

  return audioCodec === 'aac' ? audioBuffer : null;
}

function createMp4OutputPipeline(options: {
  readonly canvas: ExportCanvas;
  readonly fps: number;
  readonly totalFrames: number;
  readonly videoCodec: VideoCodec;
  readonly videoBitrate: number | Quality;
  readonly audioCodec: AudioCodec | null;
  readonly audioBitrate: number;
}): Mp4OutputPipeline {
  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat(),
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

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

function createExportCanvas(width: number, height: number): ExportCanvas {
  if (typeof OffscreenCanvas !== 'undefined' && typeof document === 'undefined') {
    return new OffscreenCanvas(width, height);
  }

  if (typeof document === 'undefined') {
    throw new WebCodecsMp4ExportError('Canvas 2D rendering is not available in this worker.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
