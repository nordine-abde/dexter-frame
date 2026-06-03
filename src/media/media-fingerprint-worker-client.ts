import { computeMediaHash, type ComputeMediaHashOptions } from './media-fingerprint';
import type {
  MediaFingerprintWorkerRequestMessage,
  MediaFingerprintWorkerResponseMessage,
} from './media-fingerprint-worker-protocol';

export async function computeMediaHashOffMainThread(blob: Blob, options: ComputeMediaHashOptions = {}) {
  throwIfAborted(options.signal);
  if (typeof Worker === 'undefined') {
    return computeMediaHash(blob, options);
  }

  try {
    return await computeMediaHashInWorker(blob, options);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    return computeMediaHash(blob, options);
  }
}

function computeMediaHashInWorker(blob: Blob, options: ComputeMediaHashOptions) {
  return new Promise<string>((resolve, reject) => {
    const requestId = Date.now() + Math.floor(Math.random() * 1_000_000);
    let settled = false;
    let worker: Worker;

    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      options.signal?.removeEventListener('abort', abortRequest);
      worker.terminate();
      callback();
    };

    const abortRequest = () => {
      settle(() => {
        reject(abortError(options.signal));
      });
    };

    try {
      worker = new Worker(new URL('./media-fingerprint-worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      reject(error);
      return;
    }

    worker.onmessage = (event: MessageEvent<MediaFingerprintWorkerResponseMessage>) => {
      const message = event.data;
      if (message.id !== requestId) {
        return;
      }

      if (message.type === 'progress') {
        options.onProgress?.(message.progress);
        return;
      }

      settle(() => {
        if (message.type === 'result') {
          resolve(message.mediaHash);
          return;
        }

        reject(deserializeWorkerError(message.error));
      });
    };

    worker.onerror = () => {
      settle(() => {
        reject(new Error('Media fingerprint worker failed.'));
      });
    };

    options.signal?.addEventListener('abort', abortRequest, { once: true });

    try {
      throwIfAborted(options.signal);
      const request: MediaFingerprintWorkerRequestMessage = {
        id: requestId,
        blob,
      };
      worker.postMessage(request);
    } catch (error) {
      settle(() => {
        reject(error);
      });
    }
  });
}

function deserializeWorkerError(error: { readonly name: string; readonly message: string }) {
  if (error.name === 'AbortError') {
    return new DOMException(error.message, 'AbortError');
  }

  const deserialized = new Error(error.message);
  deserialized.name = error.name || 'Error';
  return deserialized;
}

function throwIfAborted(signal: AbortSignal | undefined) {
  if (!signal?.aborted) {
    return;
  }

  throw abortError(signal);
}

function abortError(signal: AbortSignal | undefined) {
  if (signal?.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException('Media fingerprinting was cancelled.', 'AbortError');
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError';
}
