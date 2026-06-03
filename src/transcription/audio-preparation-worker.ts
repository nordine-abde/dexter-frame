/// <reference lib="webworker" />

import { prepareTranscriptionAudioUpload } from "./audio-preparation";
import {
  AUDIO_PREPARATION_WORKER_MESSAGE_TYPE,
  type AudioPreparationWorkerPrepareMessage,
  type AudioPreparationWorkerRequestMessage,
  type AudioPreparationWorkerResponseMessage,
  type SerializedAudioPreparationWorkerError,
} from "./audio-preparation-protocol";
import { TranscriptionError } from "./types";

const ctx = self as DedicatedWorkerGlobalScope;
const activeRequests = new Map<number, AbortController>();

ctx.addEventListener("message", (event: MessageEvent<AudioPreparationWorkerRequestMessage>) => {
  const message = event.data;

  if (message.type === AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.cancel) {
    activeRequests.get(message.requestId)?.abort();
    return;
  }

  void prepareAudioUploadForRequest(message.requestId, message.input, message.options);
});

async function prepareAudioUploadForRequest(
  requestId: number,
  input: AudioPreparationWorkerPrepareMessage["input"],
  options: AudioPreparationWorkerPrepareMessage["options"],
): Promise<void> {
  const controller = new AbortController();
  activeRequests.set(requestId, controller);

  try {
    const result = await prepareTranscriptionAudioUpload(input, {
      ...options,
      signal: controller.signal,
      onProgress: (progress) => {
        postWorkerMessage({
          type: AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.progress,
          requestId,
          progress,
        });
      },
    });

    postWorkerMessage({
      type: AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.complete,
      requestId,
      result,
    });
  } catch (error) {
    postWorkerMessage({
      type: AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.error,
      requestId,
      error: serializeWorkerError(error),
    });
  } finally {
    activeRequests.delete(requestId);
  }
}

function postWorkerMessage(message: AudioPreparationWorkerResponseMessage) {
  ctx.postMessage(message);
}

function serializeWorkerError(error: unknown): SerializedAudioPreparationWorkerError {
  if (error instanceof TranscriptionError) {
    return {
      name: error.name,
      message: error.message,
      code: error.code,
      providerId: error.providerId,
      providerJobId: error.providerJobId,
      technicalDetails: serializeErrorDetail(error.technicalDetails),
      originalError: serializeErrorDetail(error.originalError),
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
    message: "Transcription audio preparation failed.",
  };
}

function serializeErrorDetail(detail: unknown): unknown {
  if (detail instanceof Error) {
    return {
      name: detail.name,
      message: detail.message,
    };
  }

  if (
    detail === null ||
    typeof detail === "string" ||
    typeof detail === "number" ||
    typeof detail === "boolean"
  ) {
    return detail;
  }

  return undefined;
}

export {};
