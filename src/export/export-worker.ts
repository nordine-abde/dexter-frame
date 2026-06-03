/// <reference lib="webworker" />

import { exportProjectWithWebCodecsMp4OnCurrentThread } from './webcodecs-mp4-exporter';
import { exportProjectWithWebCodecsWebMOnCurrentThread } from './webcodecs-webm-exporter';
import type {
  ExportWorkerErrorMessage,
  ExportWorkerRequestMessage,
  ExportWorkerResponseMessage,
  ExportWorkerStartMessage,
} from './worker-protocol';

const ctx = self as DedicatedWorkerGlobalScope;
const controllers = new Map<number, AbortController>();

ctx.addEventListener('message', (event: MessageEvent<ExportWorkerRequestMessage>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    controllers.get(message.id)?.abort();
    return;
  }

  void exportProject(message);
});

async function exportProject(message: ExportWorkerStartMessage) {
  const controller = new AbortController();
  controllers.set(message.id, controller);

  try {
    assertWorkerCapabilities();
    const result = message.format === 'mp4'
      ? await exportProjectWithWebCodecsMp4OnCurrentThread({
          project: message.project,
          ...message.settings,
          signal: controller.signal,
          onProgress: (progress) => postWorkerMessage({ type: 'progress', id: message.id, progress }),
        })
      : await exportProjectWithWebCodecsWebMOnCurrentThread({
          project: message.project,
          ...message.settings,
          signal: controller.signal,
          onProgress: (progress) => postWorkerMessage({ type: 'progress', id: message.id, progress }),
        });
    const buffer = await result.blob.arrayBuffer();

    postWorkerMessage({
      type: 'result',
      id: message.id,
      result: {
        buffer,
        mimeType: result.mimeType,
        duration: result.duration,
        width: result.width,
        height: result.height,
        fps: result.fps,
        audioIncluded: result.audioIncluded,
      },
    }, [buffer]);
  } catch (error) {
    postWorkerMessage({
      type: 'error',
      id: message.id,
      error: serializeWorkerError(error),
    });
  } finally {
    controllers.delete(message.id);
  }
}

function assertWorkerCapabilities() {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new ExportWorkerUnsupportedError('OffscreenCanvas is not available in this worker.');
  }
  if (typeof VideoEncoder === 'undefined') {
    throw new ExportWorkerUnsupportedError('WebCodecs video encoding is not available in this worker.');
  }
  if (typeof createImageBitmap !== 'function') {
    throw new ExportWorkerUnsupportedError('ImageBitmap decoding is not available in this worker.');
  }
  if (typeof fetch !== 'function') {
    throw new ExportWorkerUnsupportedError('Fetch is not available in this worker.');
  }
}

class ExportWorkerUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportWorkerUnsupportedError';
  }
}

function postWorkerMessage(message: ExportWorkerResponseMessage, transfer?: Transferable[]) {
  ctx.postMessage(message, transfer ?? []);
}

function serializeWorkerError(error: unknown): ExportWorkerErrorMessage['error'] {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return {
      name: 'AbortError',
      message: 'Export aborted.',
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      fallbackToMainThread: shouldFallbackToMainThread(error),
    };
  }

  return {
    name: 'Error',
    message: 'Export failed in worker.',
  };
}

function shouldFallbackToMainThread(error: Error) {
  if (error instanceof ExportWorkerUnsupportedError) {
    return true;
  }

  const fallbackCandidate = error as Error & { readonly fallbackToMediaRecorder?: boolean };
  return fallbackCandidate.fallbackToMediaRecorder === true || error.message.includes('in this worker');
}

export {};
