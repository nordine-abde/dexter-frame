import type { EditorProject } from '../engine';
import type { ProjectExportResult, ProjectExportSettings } from './types';
import {
  toExportWorkerSettings,
  type ExportWorkerFormat,
  type ExportWorkerErrorMessage,
  type ExportWorkerRequestMessage,
  type ExportWorkerResponseMessage,
} from './worker-protocol';

type CurrentThreadWebCodecsExporter = (
  options: ProjectExportSettings & { readonly project: EditorProject },
) => Promise<ProjectExportResult>;

class ExportWorkerFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportWorkerFallbackError';
  }
}

export async function exportProjectWithWebCodecsWorkerFallback(
  format: ExportWorkerFormat,
  project: EditorProject,
  settings: ProjectExportSettings,
  currentThreadExporter: CurrentThreadWebCodecsExporter,
): Promise<ProjectExportResult> {
  const currentThreadOptions = { project, ...settings };
  if (!canAttemptWorkerExport(project, settings)) {
    return currentThreadExporter(currentThreadOptions);
  }

  try {
    return await exportProjectWithWorker(format, project, settings);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    return currentThreadExporter(currentThreadOptions);
  }
}

function exportProjectWithWorker(
  format: ExportWorkerFormat,
  project: EditorProject,
  settings: ProjectExportSettings,
): Promise<ProjectExportResult> {
  if (settings.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let worker: Worker;
    let cancelTimeout: number | null = null;
    const requestId = Date.now() + Math.floor(Math.random() * 1_000_000);

    const cleanup = () => {
      settings.signal?.removeEventListener('abort', onAbort);
      if (cancelTimeout !== null) {
        window.clearTimeout(cancelTimeout);
      }
      worker.terminate();
    };
    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      callback();
    };
    const onAbort = () => {
      postWorkerMessage(worker, { type: 'cancel', id: requestId });
      cancelTimeout = window.setTimeout(() => {
        settle(() => reject(createAbortError()));
      }, 1000);
    };

    try {
      worker = new Worker(new URL('./export-worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(new ExportWorkerFallbackError(error instanceof Error ? error.message : 'Export worker failed to start.'));
      return;
    }

    settings.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<ExportWorkerResponseMessage>) => {
      const message = event.data;
      if (message.id !== requestId) {
        return;
      }

      if (message.type === 'progress') {
        settings.onProgress?.(message.progress);
        return;
      }

      if (message.type === 'result') {
        settle(() => {
          resolve({
            ...message.result,
            blob: new Blob([message.result.buffer], { type: message.result.mimeType }),
          });
        });
        return;
      }

      settle(() => {
        reject(deserializeWorkerError(message.error));
      });
    };

    worker.onerror = (event) => {
      settle(() => {
        reject(new ExportWorkerFallbackError(event.message || 'Export worker failed.'));
      });
    };

    postWorkerMessage(worker, {
      type: 'start',
      id: requestId,
      format,
      project,
      settings: toExportWorkerSettings(settings),
    });
  });
}

function canAttemptWorkerExport(project: EditorProject, settings: ProjectExportSettings) {
  if (
    typeof Worker === 'undefined'
    || typeof OffscreenCanvas === 'undefined'
    || typeof VideoEncoder === 'undefined'
    || !hasCloneableWorkerSettings(settings)
  ) {
    return false;
  }

  return isWorkerRenderableProject(project);
}

function hasCloneableWorkerSettings(settings: ProjectExportSettings) {
  return (
    (settings.bitrate === undefined || typeof settings.bitrate === 'number')
    && (settings.videoBitrate === undefined || typeof settings.videoBitrate === 'number')
  );
}

function isWorkerRenderableProject(project: EditorProject) {
  for (const track of project.timeline.tracks) {
    if (track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      const asset = project.mediaAssets[clip.assetId];
      if (!asset) {
        continue;
      }

      if (track.kind === 'video') {
        if (asset.kind !== 'image') {
          return false;
        }
        continue;
      }

      if (!clip.audio.muted && clip.audio.volume > 0) {
        return false;
      }
    }
  }

  return true;
}

function postWorkerMessage(worker: Worker, message: ExportWorkerRequestMessage) {
  worker.postMessage(message);
}

function deserializeWorkerError(error: ExportWorkerErrorMessage['error']) {
  if (error.name === 'AbortError') {
    return createAbortError();
  }

  if (error.fallbackToMainThread) {
    return new ExportWorkerFallbackError(error.message);
  }

  const deserialized = new Error(error.message);
  deserialized.name = error.name || 'Error';
  return deserialized;
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError';
}

function createAbortError() {
  return new DOMException('Export aborted.', 'AbortError');
}
