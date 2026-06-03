import { getTranscriptionProvider } from "./providers";
import {
  TranscriptionError,
  type TranscriptionErrorCode,
  type TranscriptionProviderId,
  type TranscriptionProviderOptions,
  type TranscriptionRequest,
  type TranscriptDocument,
} from "./types";
import {
  TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE,
  type SerializedTranscriptionProviderWorkerError,
  type TranscriptionProviderWorkerRequestMessage,
  type TranscriptionProviderWorkerResponseMessage,
} from "./transcription-provider-worker-protocol";

export type TranscriptionProviderWorkerFactory = () => Worker;

export interface TranscriptionProviderWorkerClientOptions extends TranscriptionProviderOptions {
  readonly workerFactory?: TranscriptionProviderWorkerFactory;
}

export async function transcribeWithProviderOffMain(
  providerId: TranscriptionProviderId,
  request: TranscriptionRequest,
  options: TranscriptionProviderWorkerClientOptions = {},
): Promise<TranscriptDocument> {
  if (options.signal?.aborted) {
    throw createCancelledTranscriptionError(providerId);
  }

  if (typeof Worker === "undefined") {
    return transcribeOnMainThread(providerId, request, options);
  }

  let worker: Worker;
  try {
    worker = createTranscriptionProviderWorker(options.workerFactory);
  } catch {
    return transcribeOnMainThread(providerId, request, options);
  }

  return transcribeWithWorker(worker, providerId, request, options);
}

function transcribeWithWorker(
  worker: Worker,
  providerId: TranscriptionProviderId,
  request: TranscriptionRequest,
  options: TranscriptionProviderWorkerClientOptions,
): Promise<TranscriptDocument> {
  const requestId = createRequestId();
  let settled = false;
  let didPostRequest = false;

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

    const handleAbort = () => {
      try {
        worker.postMessage({
          type: TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.cancel,
          requestId,
        } satisfies TranscriptionProviderWorkerRequestMessage);
      } catch {
        // Terminating below is enough if the worker is already unavailable.
      }

      settle(() => {
        reject(createCancelledTranscriptionError(providerId));
      });
    };

    const handleWorkerUnavailable = () => {
      settle(() => {
        if (options.signal?.aborted) {
          reject(createCancelledTranscriptionError(providerId));
          return;
        }

        if (didPostRequest) {
          reject(new TranscriptionError("provider-job-failed", "Transcription provider worker failed after the upload job started.", {
            providerId,
          }));
          return;
        }

        void transcribeOnMainThread(providerId, request, options).then(resolve, reject);
      });
    };

    worker.onmessage = (event: MessageEvent<TranscriptionProviderWorkerResponseMessage>) => {
      const message = event.data;
      if (message.requestId !== requestId) {
        return;
      }

      if (message.type === TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.progress) {
        options.onProgress?.(message.progress);
        return;
      }

      settle(() => {
        if (message.type === TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.complete) {
          resolve(message.transcript);
          return;
        }

        reject(deserializeWorkerError(message.error, providerId));
      });
    };
    worker.onerror = handleWorkerUnavailable;
    worker.onmessageerror = handleWorkerUnavailable;
    options.signal?.addEventListener("abort", handleAbort, { once: true });

    try {
      worker.postMessage({
        type: TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.transcribe,
        requestId,
        providerId,
        request,
      } satisfies TranscriptionProviderWorkerRequestMessage);
      didPostRequest = true;
    } catch {
      settle(() => {
        if (options.signal?.aborted) {
          reject(createCancelledTranscriptionError(providerId));
          return;
        }

        void transcribeOnMainThread(providerId, request, options).then(resolve, reject);
      });
    }
  });
}

function transcribeOnMainThread(
  providerId: TranscriptionProviderId,
  request: TranscriptionRequest,
  options: TranscriptionProviderOptions,
): Promise<TranscriptDocument> {
  return getTranscriptionProvider(providerId).transcribe(request, options);
}

function createTranscriptionProviderWorker(workerFactory: TranscriptionProviderWorkerFactory | undefined) {
  if (workerFactory) {
    return workerFactory();
  }

  return new Worker(new URL("./transcription-provider-worker.ts", import.meta.url), { type: "module" });
}

function deserializeWorkerError(
  error: SerializedTranscriptionProviderWorkerError,
  fallbackProviderId: TranscriptionProviderId,
): Error {
  if (error.code) {
    return new TranscriptionError(error.code as TranscriptionErrorCode, error.message, {
      providerId: error.providerId ?? fallbackProviderId,
      providerJobId: error.providerJobId,
      technicalDetails: error.technicalDetails,
    });
  }

  const result = new Error(error.message);
  result.name = error.name || "Error";
  return result;
}

function createCancelledTranscriptionError(providerId: TranscriptionProviderId) {
  return new TranscriptionError("cancelled", "Transcription was cancelled.", { providerId });
}

function createRequestId() {
  return Date.now() + Math.floor(Math.random() * 1_000_000);
}
