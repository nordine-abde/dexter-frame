import {
  prepareTranscriptionAudioUpload as prepareTranscriptionAudioUploadOnMainThread,
  type PreparedTranscriptionAudioUpload,
  type PrepareTranscriptionAudioUploadInput,
  type PrepareTranscriptionAudioUploadOptions,
} from "./audio-preparation";
import {
  AUDIO_PREPARATION_WORKER_MESSAGE_TYPE,
  type AudioPreparationWorkerPrepareOptions,
  type AudioPreparationWorkerResponseMessage,
  type SerializedAudioPreparationWorkerError,
} from "./audio-preparation-protocol";
import { TranscriptionError } from "./types";

export type TranscriptionAudioPreparationWorkerFactory = () => Worker;

export interface TranscriptionAudioPreparationWorkerClientOptions {
  readonly workerFactory?: TranscriptionAudioPreparationWorkerFactory;
  readonly fallback?: typeof prepareTranscriptionAudioUploadOnMainThread;
}

export interface TranscriptionAudioPreparationWorkerClient {
  prepareTranscriptionAudioUpload(
    input: PrepareTranscriptionAudioUploadInput,
    options?: PrepareTranscriptionAudioUploadOptions,
  ): Promise<PreparedTranscriptionAudioUpload>;
}

export function createTranscriptionAudioPreparationWorkerClient(
  clientOptions: TranscriptionAudioPreparationWorkerClientOptions = {},
): TranscriptionAudioPreparationWorkerClient {
  return {
    prepareTranscriptionAudioUpload: (input, options = {}) =>
      prepareTranscriptionAudioUploadOffMain(input, {
        ...options,
        workerFactory: clientOptions.workerFactory,
        fallback: clientOptions.fallback,
      }),
  };
}

export async function prepareTranscriptionAudioUploadOffMain(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions & TranscriptionAudioPreparationWorkerClientOptions = {},
): Promise<PreparedTranscriptionAudioUpload> {
  const fallback = options.fallback ?? prepareTranscriptionAudioUploadOnMainThread;

  if (typeof Worker === "undefined") {
    return await fallback(input, options);
  }

  if (options.signal?.aborted) {
    throw createCancelledAudioPreparationError();
  }

  let worker: Worker;
  try {
    worker = createAudioPreparationWorker(options.workerFactory);
  } catch {
    return await fallback(input, options);
  }

  return await prepareTranscriptionAudioUploadWithWorker(worker, input, options, fallback);
}

function prepareTranscriptionAudioUploadWithWorker(
  worker: Worker,
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions,
  fallback: typeof prepareTranscriptionAudioUploadOnMainThread,
): Promise<PreparedTranscriptionAudioUpload> {
  const requestId = createWorkerRequestId();
  let settled = false;
  let didRequestCancel = false;

  return new Promise((resolve, reject) => {
    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      options.signal?.removeEventListener("abort", handleAbort);
      worker.terminate();
      callback();
    };

    const retryOnMainThread = () => {
      void fallback(input, options).then(resolve, reject);
    };

    const handleAbort = () => {
      didRequestCancel = true;
      try {
        worker.postMessage({
          type: AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.cancel,
          requestId,
        });
      } catch {
        // The worker may already be unavailable; terminating below is enough.
      }
      settle(() => {
        reject(createCancelledAudioPreparationError());
      });
    };

    worker.onmessage = (event: MessageEvent<AudioPreparationWorkerResponseMessage>) => {
      const message = event.data;
      if (message.requestId !== requestId) {
        return;
      }

      if (message.type === AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.progress) {
        options.onProgress?.(message.progress);
        return;
      }

      settle(() => {
        if (message.type === AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.complete) {
          resolve(message.result);
          return;
        }

        const error = deserializeWorkerError(message.error);
        if (shouldRetryOnMainThreadAfterWorkerError(error, didRequestCancel)) {
          retryOnMainThread();
          return;
        }

        reject(error);
      });
    };

    const handleWorkerUnavailable = () => {
      settle(() => {
        if (didRequestCancel) {
          reject(createCancelledAudioPreparationError());
          return;
        }

        retryOnMainThread();
      });
    };
    worker.onerror = handleWorkerUnavailable;
    worker.onmessageerror = handleWorkerUnavailable;

    options.signal?.addEventListener("abort", handleAbort, { once: true });

    try {
      worker.postMessage({
        type: AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.prepare,
        requestId,
        input,
        options: serializePrepareOptions(options),
      });
    } catch (error) {
      settle(() => {
        if (isAbortError(error) || didRequestCancel) {
          reject(createCancelledAudioPreparationError());
          return;
        }

        retryOnMainThread();
      });
    }
  });
}

function createAudioPreparationWorker(workerFactory: TranscriptionAudioPreparationWorkerFactory | undefined): Worker {
  if (workerFactory) {
    return workerFactory();
  }

  return new Worker(new URL("./audio-preparation-worker.ts", import.meta.url), { type: "module" });
}

function serializePrepareOptions(
  options: PrepareTranscriptionAudioUploadOptions,
): AudioPreparationWorkerPrepareOptions {
  return {
    progressStart: options.progressStart,
    progressEnd: options.progressEnd,
    wavChunking: options.wavChunking,
  };
}

function deserializeWorkerError(error: SerializedAudioPreparationWorkerError): Error {
  if (error.code) {
    return new TranscriptionError(error.code, error.message, {
      providerId: error.providerId,
      providerJobId: error.providerJobId,
      technicalDetails: error.technicalDetails,
      originalError: error.originalError,
    });
  }

  const result = new Error(error.message);
  result.name = error.name || "Error";
  return result;
}

function createCancelledAudioPreparationError(): TranscriptionError {
  return new TranscriptionError("cancelled", "Transcription was cancelled.");
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function shouldRetryOnMainThreadAfterWorkerError(error: Error, didRequestCancel: boolean): boolean {
  if (didRequestCancel) {
    return false;
  }

  return (
    error instanceof TranscriptionError &&
    error.code === "audio-extraction-failed" &&
    /web audio|audio rendering|audio api/i.test(error.message)
  );
}

function createWorkerRequestId(): number {
  return Date.now() + Math.floor(Math.random() * 1_000_000);
}
