import type { EditorProject } from '../engine';

export type ProjectExportPhase = 'preparing' | 'rendering' | 'finalizing';

export interface ProjectExportProgress {
  readonly frame: number;
  readonly totalFrames: number;
  readonly time: number;
  readonly duration: number;
  readonly progress: number;
  readonly phase: ProjectExportPhase;
}

export interface ProjectExportSettings {
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly bitrate?: number;
  readonly videoBitrate?: number;
  readonly audioBitrate?: number;
  readonly mimeType?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ProjectExportProgress) => void;
}

export interface ProjectExportResult {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly audioIncluded: boolean;
}

export interface ProjectExporter {
  readonly id: string;
  readonly label: string;
  readonly format: string;
  readonly extension: string;
  export(projectSnapshot: EditorProject, settings: ProjectExportSettings): Promise<ProjectExportResult>;
}
