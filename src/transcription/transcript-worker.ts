/// <reference lib="webworker" />

import { createSourceCaptionCuesFromTranscript } from "../captions/transcript";
import { createTimelineCaptionCuesFromTranscript } from "../engine/operations";
import { cloneTranscriptForAsset } from "./transcript-cache-store";
import { parseTranscriptImport } from "./transcript-import";
import {
  TRANSCRIPT_WORKER_MESSAGE_TYPE,
  type SerializedTranscriptWorkerError,
  type TranscriptWorkerOperation,
  type TranscriptWorkerRequestMessage,
  type TranscriptWorkerResponseMessage,
} from "./transcript-worker-protocol";
import { normalizeTranscriptDocument } from "./normalization";
import { TranscriptionError } from "./types";

const ctx = self as DedicatedWorkerGlobalScope;
const activeRequests = new Map<number, AbortController>();

ctx.addEventListener("message", (event: MessageEvent<TranscriptWorkerRequestMessage>) => {
  const message = event.data;

  if (message.type === TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel) {
    activeRequests.get(message.requestId)?.abort();
    return;
  }

  void runTranscriptWorkerRequest(message);
});

async function runTranscriptWorkerRequest(message: Exclude<TranscriptWorkerRequestMessage, { readonly type: "cancel" }>): Promise<void> {
  const controller = new AbortController();
  activeRequests.set(message.requestId, controller);

  try {
    const result = await runTask(message, controller.signal);
    postWorkerMessage({
      type: TRANSCRIPT_WORKER_MESSAGE_TYPE.complete,
      requestId: message.requestId,
      result,
    });
  } catch (error) {
    postWorkerMessage({
      type: TRANSCRIPT_WORKER_MESSAGE_TYPE.error,
      requestId: message.requestId,
      error: serializeWorkerError(error),
    });
  } finally {
    activeRequests.delete(message.requestId);
  }
}

async function runTask(
  message: Exclude<TranscriptWorkerRequestMessage, { readonly type: "cancel" }>,
  signal: AbortSignal,
) {
  const emit = (phase: "queued" | "parsing" | "normalizing" | "cloning" | "captions" | "completed", progress: number, messageText?: string) => {
    postWorkerMessage({
      type: TRANSCRIPT_WORKER_MESSAGE_TYPE.progress,
      requestId: message.requestId,
      progress: {
        operation: message.type as TranscriptWorkerOperation,
        phase,
        progress,
        ...(messageText === undefined ? {} : { message: messageText }),
      },
    });
  };

  emit("queued", 0);
  throwIfCancelled(signal);

  switch (message.type) {
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript: {
      emit("parsing", 0.15, "Parsing transcript import.");
      const transcript = parseTranscriptImport(message.input);
      throwIfCancelled(signal);
      emit("completed", 1);
      return transcript;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript: {
      emit("normalizing", 0.15, "Normalizing transcript.");
      const transcript = normalizeTranscriptDocument(message.transcript);
      throwIfCancelled(signal);
      emit("completed", 1);
      return transcript;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript: {
      emit("cloning", 0.15, "Cloning cached transcript.");
      const transcript = cloneTranscriptForAsset(message.transcript, message.target);
      throwIfCancelled(signal);
      emit("completed", 1);
      return transcript;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues: {
      emit("captions", 0.15, "Creating caption cues.");
      const cues = createSourceCaptionCuesFromTranscript(message.transcript);
      throwIfCancelled(signal);
      emit("completed", 1);
      return cues;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues: {
      emit("captions", 0.15, "Creating timeline caption cues.");
      const transcript = message.input.transcript ?? resolveProjectTranscript(message.input.project, message.input.transcriptId);
      const cues = createTimelineCaptionCuesFromTranscript(message.input.project, transcript);
      throwIfCancelled(signal);
      emit("completed", 1);
      return cues;
    }
  }
}

function resolveProjectTranscript(project: Parameters<typeof createTimelineCaptionCuesFromTranscript>[0], transcriptId: string | undefined) {
  if (!transcriptId) {
    throw new Error("A transcript or transcriptId is required to create timeline caption cues.");
  }

  const transcript = project.transcripts[transcriptId];
  if (!transcript) {
    throw new Error(`Transcript '${transcriptId}' was not found.`);
  }

  return transcript;
}

function postWorkerMessage(message: TranscriptWorkerResponseMessage) {
  ctx.postMessage(message);
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new DOMException("Transcript worker task was cancelled.", "AbortError");
  }
}

function serializeWorkerError(error: unknown): SerializedTranscriptWorkerError {
  if (error instanceof TranscriptionError) {
    return {
      name: error.name,
      message: error.message,
      code: error.code,
      technicalDetails: serializeErrorDetail(error.technicalDetails),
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
    message: "Transcript worker task failed.",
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
