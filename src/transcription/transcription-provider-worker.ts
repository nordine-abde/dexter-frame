/// <reference lib="webworker" />

import { getTranscriptionProvider } from "./providers";
import { TranscriptionError } from "./types";
import type { TranscriptionProviderWorkerRequestMessage } from "./transcription-provider-worker-protocol";
import {
  TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE,
  type SerializedTranscriptionProviderWorkerError,
  type TranscriptionProviderWorkerResponseMessage,
} from "./transcription-provider-worker-protocol";

const ctx = self as DedicatedWorkerGlobalScope;
const activeControllers = new Map<number, AbortController>();

ctx.addEventListener("message", (event: MessageEvent<TranscriptionProviderWorkerRequestMessage>) => {
  const message = event.data;

  if (message.type === TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.cancel) {
    activeControllers.get(message.requestId)?.abort();
    activeControllers.delete(message.requestId);
    return;
  }

  void transcribe(message.requestId, message.providerId, message.request);
});

async function transcribe(
  requestId: number,
  providerId: Parameters<typeof getTranscriptionProvider>[0],
  request: Parameters<ReturnType<typeof getTranscriptionProvider>["transcribe"]>[0],
) {
  const controller = new AbortController();
  activeControllers.set(requestId, controller);

  try {
    const provider = getTranscriptionProvider(providerId);
    const transcript = await provider.transcribe(request, {
      signal: controller.signal,
      onProgress: (progress) => {
        postWorkerMessage({
          type: TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.progress,
          requestId,
          progress,
        });
      },
    });

    postWorkerMessage({
      type: TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.complete,
      requestId,
      transcript,
    });
  } catch (error) {
    postWorkerMessage({
      type: TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.error,
      requestId,
      error: serializeWorkerError(error),
    });
  } finally {
    activeControllers.delete(requestId);
  }
}

function postWorkerMessage(message: TranscriptionProviderWorkerResponseMessage) {
  ctx.postMessage(message);
}

function serializeWorkerError(error: unknown): SerializedTranscriptionProviderWorkerError {
  if (error instanceof TranscriptionError) {
    return {
      name: error.name,
      message: error.message,
      code: error.code,
      providerId: error.providerId,
      providerJobId: error.providerJobId,
      technicalDetails: error.technicalDetails,
    };
  }

  if (error instanceof DOMException) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return {
    name: "Error",
    message: "Transcription provider worker failed.",
  };
}

export {};
