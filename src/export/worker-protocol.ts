import type { EditorProject } from '../engine';
import type { ProjectExportProgress, ProjectExportResult, ProjectExportSettings } from './types';

export type ExportWorkerFormat = 'mp4' | 'webm';

export interface ExportWorkerSettings {
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly bitrate?: number;
  readonly videoBitrate?: number;
  readonly audioBitrate?: number;
  readonly mimeType?: string;
}

export interface ExportWorkerStartMessage {
  readonly type: 'start';
  readonly id: number;
  readonly format: ExportWorkerFormat;
  readonly project: EditorProject;
  readonly settings: ExportWorkerSettings;
}

export interface ExportWorkerCancelMessage {
  readonly type: 'cancel';
  readonly id: number;
}

export type ExportWorkerRequestMessage = ExportWorkerStartMessage | ExportWorkerCancelMessage;

export interface ExportWorkerProgressMessage {
  readonly type: 'progress';
  readonly id: number;
  readonly progress: ProjectExportProgress;
}

export interface ExportWorkerResultMessage {
  readonly type: 'result';
  readonly id: number;
  readonly result: Omit<ProjectExportResult, 'blob'> & {
    readonly buffer: ArrayBuffer;
  };
}

export interface ExportWorkerErrorMessage {
  readonly type: 'error';
  readonly id: number;
  readonly error: {
    readonly name: string;
    readonly message: string;
    readonly fallbackToMainThread?: boolean;
  };
}

export type ExportWorkerResponseMessage =
  | ExportWorkerProgressMessage
  | ExportWorkerResultMessage
  | ExportWorkerErrorMessage;

export type MainThreadExportSettings = Omit<ProjectExportSettings, 'signal' | 'onProgress'> & ExportWorkerSettings;

export function toExportWorkerSettings(settings: ProjectExportSettings): ExportWorkerSettings {
  return {
    width: settings.width,
    height: settings.height,
    fps: settings.fps,
    bitrate: typeof settings.bitrate === 'number' ? settings.bitrate : undefined,
    videoBitrate: typeof settings.videoBitrate === 'number' ? settings.videoBitrate : undefined,
    audioBitrate: settings.audioBitrate,
    mimeType: settings.mimeType,
  };
}
