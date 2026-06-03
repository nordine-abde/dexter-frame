import { createSourceCaptionCuesFromTranscript } from "../captions/transcript";
import { createTimelineCaptionCuesFromTranscript } from "../engine/operations";
import type { CaptionCue } from "../engine/types";
import { cloneTranscriptForAsset, type TranscriptCloneTarget } from "./transcript-cache-store";
import {
  parseTranscriptImport,
  type TranscriptImportFileOptions,
  type TranscriptImportInput,
  type TranscriptImportTarget,
} from "./transcript-import";
import {
  TRANSCRIPT_WORKER_MESSAGE_TYPE,
  type SerializedTranscriptWorkerError,
  type TranscriptWorkerCreateTimelineCaptionCuesInput,
  type TranscriptWorkerProgress,
  type TranscriptWorkerRequestMessage,
  type TranscriptWorkerResponseMessage,
  type TranscriptWorkerTaskOptions,
} from "./transcript-worker-protocol";
import { normalizeTranscriptDocument } from "./normalization";
import { TranscriptionError, type TranscriptionErrorCode, type TranscriptDocument } from "./types";

export type TranscriptWorkerFactory = () => Worker;

export interface TranscriptWorkerClientOptions {
  readonly workerFactory?: TranscriptWorkerFactory;
  readonly useWorker?: boolean;
}

export interface TranscriptWorkerClient {
  parseTranscriptImportFile(
    file: File,
    target: TranscriptImportTarget,
    options?: TranscriptImportFileOptions & TranscriptWorkerTaskOptions,
  ): Promise<TranscriptDocument>;
  parseTranscriptImport(input: TranscriptImportInput, options?: TranscriptWorkerTaskOptions): Promise<TranscriptDocument>;
  normalizeTranscriptDocument(transcript: TranscriptDocument, options?: TranscriptWorkerTaskOptions): Promise<TranscriptDocument>;
  cloneCachedTranscript(
    transcript: TranscriptDocument,
    target: TranscriptCloneTarget,
    options?: TranscriptWorkerTaskOptions,
  ): Promise<TranscriptDocument>;
  createSourceCaptionCues(
    transcript: TranscriptDocument,
    options?: TranscriptWorkerTaskOptions,
  ): Promise<readonly CaptionCue[]>;
  createTimelineCaptionCues(
    input: TranscriptWorkerCreateTimelineCaptionCuesInput,
    options?: TranscriptWorkerTaskOptions,
  ): Promise<readonly CaptionCue[]>;
}

export function createTranscriptWorkerClient(clientOptions: TranscriptWorkerClientOptions = {}): TranscriptWorkerClient {
  return {
    parseTranscriptImportFile: (file, target, options) =>
      parseTranscriptImportFileOffMain(file, target, {
        ...options,
        ...clientOptions,
      }),
    parseTranscriptImport: (input, options) =>
      runTranscriptWorkerTask<TranscriptDocument>({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript,
        requestId: createWorkerRequestId(),
        input,
      }, options, clientOptions),
    normalizeTranscriptDocument: (transcript, options) =>
      runTranscriptWorkerTask<TranscriptDocument>({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript,
        requestId: createWorkerRequestId(),
        transcript,
      }, options, clientOptions),
    cloneCachedTranscript: (transcript, target, options) =>
      runTranscriptWorkerTask<TranscriptDocument>({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript,
        requestId: createWorkerRequestId(),
        transcript,
        target,
      }, options, clientOptions),
    createSourceCaptionCues: (transcript, options) =>
      runTranscriptWorkerTask<readonly CaptionCue[]>({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues,
        requestId: createWorkerRequestId(),
        transcript,
      }, options, clientOptions),
    createTimelineCaptionCues: (input, options) =>
      runTranscriptWorkerTask<readonly CaptionCue[]>({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues,
        requestId: createWorkerRequestId(),
        input,
      }, options, clientOptions),
  };
}

export async function parseTranscriptImportOffMain(
  input: TranscriptImportInput,
  options?: TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<TranscriptDocument> {
  return runTranscriptWorkerTask<TranscriptDocument>({
    type: TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript,
    requestId: createWorkerRequestId(),
    input,
  }, options, options);
}

export async function parseTranscriptImportFileOffMain(
  file: File,
  target: TranscriptImportTarget,
  options?: TranscriptImportFileOptions & TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<TranscriptDocument> {
  throwIfCancelled(options?.signal);

  const content = await file.text();
  throwIfCancelled(options?.signal);

  return parseTranscriptImportOffMain({
    content,
    target: {
      ...target,
      sourceFileSize: target.sourceFileSize ?? file.size,
      sourceFileType: target.sourceFileType ?? file.type,
    },
    fileName: file.name,
    fileType: file.type,
    format: options?.format,
    language: options?.language,
  }, options);
}

export async function normalizeTranscriptDocumentOffMain(
  transcript: TranscriptDocument,
  options?: TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<TranscriptDocument> {
  return runTranscriptWorkerTask<TranscriptDocument>({
    type: TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript,
    requestId: createWorkerRequestId(),
    transcript,
  }, options, options);
}

export async function cloneCachedTranscriptOffMain(
  transcript: TranscriptDocument,
  target: TranscriptCloneTarget,
  options?: TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<TranscriptDocument> {
  return runTranscriptWorkerTask<TranscriptDocument>({
    type: TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript,
    requestId: createWorkerRequestId(),
    transcript,
    target,
  }, options, options);
}

export async function createSourceCaptionCuesOffMain(
  transcript: TranscriptDocument,
  options?: TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<readonly CaptionCue[]> {
  return runTranscriptWorkerTask<readonly CaptionCue[]>({
    type: TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues,
    requestId: createWorkerRequestId(),
    transcript,
  }, options, options);
}

export async function createTimelineCaptionCuesOffMain(
  input: TranscriptWorkerCreateTimelineCaptionCuesInput,
  options?: TranscriptWorkerTaskOptions & TranscriptWorkerClientOptions,
): Promise<readonly CaptionCue[]> {
  return runTranscriptWorkerTask<readonly CaptionCue[]>({
    type: TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues,
    requestId: createWorkerRequestId(),
    input,
  }, options, options);
}

function runTranscriptWorkerTask<T>(
  message: Exclude<TranscriptWorkerRequestMessage, { readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel }>,
  taskOptions: TranscriptWorkerTaskOptions | undefined,
  clientOptions: TranscriptWorkerClientOptions | undefined,
): Promise<T> {
  if (taskOptions?.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  if (clientOptions?.useWorker === false || typeof Worker === "undefined") {
    return runTranscriptTaskOnMainThread<T>(message, taskOptions);
  }

  let worker: Worker;
  try {
    worker = createTranscriptWorker(clientOptions?.workerFactory);
  } catch {
    return runTranscriptTaskOnMainThread<T>(message, taskOptions);
  }

  return runTranscriptTaskWithWorker<T>(worker, message, taskOptions);
}

function runTranscriptTaskWithWorker<T>(
  worker: Worker,
  message: Exclude<TranscriptWorkerRequestMessage, { readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel }>,
  options: TranscriptWorkerTaskOptions | undefined,
): Promise<T> {
  let settled = false;
  let didRequestCancel = false;
  let cancelTimeout: number | undefined;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      options?.signal?.removeEventListener("abort", handleAbort);
      if (cancelTimeout !== undefined) {
        globalThis.clearTimeout(cancelTimeout);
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

    const handleAbort = () => {
      didRequestCancel = true;
      worker.postMessage({
        type: TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel,
        requestId: message.requestId,
      });
      cancelTimeout = globalThis.setTimeout(() => {
        settle(() => reject(createAbortError()));
      }, 1000);
    };

    worker.onmessage = (event: MessageEvent<TranscriptWorkerResponseMessage>) => {
      const response = event.data;
      if (response.requestId !== message.requestId) {
        return;
      }

      if (response.type === TRANSCRIPT_WORKER_MESSAGE_TYPE.progress) {
        options?.onProgress?.(response.progress);
        return;
      }

      settle(() => {
        if (response.type === TRANSCRIPT_WORKER_MESSAGE_TYPE.complete) {
          resolve(response.result as T);
          return;
        }

        reject(deserializeWorkerError(response.error));
      });
    };

    const handleWorkerUnavailable = () => {
      settle(() => {
        if (didRequestCancel) {
          reject(createAbortError());
          return;
        }

        void runTranscriptTaskOnMainThread<T>(message, options).then(resolve, reject);
      });
    };

    worker.onerror = handleWorkerUnavailable;
    worker.onmessageerror = handleWorkerUnavailable;
    options?.signal?.addEventListener("abort", handleAbort, { once: true });

    try {
      worker.postMessage(message);
    } catch {
      settle(() => {
        if (didRequestCancel) {
          reject(createAbortError());
          return;
        }

        void runTranscriptTaskOnMainThread<T>(message, options).then(resolve, reject);
      });
    }
  });
}

async function runTranscriptTaskOnMainThread<T>(
  message: Exclude<TranscriptWorkerRequestMessage, { readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel }>,
  options: TranscriptWorkerTaskOptions | undefined,
): Promise<T> {
  const emit = (progress: TranscriptWorkerProgress) => options?.onProgress?.(progress);
  const operation = message.type;
  const progress = (phase: TranscriptWorkerProgress["phase"], value: number, messageText?: string) =>
    emit({
      operation,
      phase,
      progress: value,
      ...(messageText === undefined ? {} : { message: messageText }),
    });

  progress("queued", 0);
  throwIfCancelled(options?.signal);

  switch (message.type) {
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript: {
      progress("parsing", 0.15, "Parsing transcript import.");
      const transcript = parseTranscriptImport(message.input);
      throwIfCancelled(options?.signal);
      progress("completed", 1);
      return transcript as T;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript: {
      progress("normalizing", 0.15, "Normalizing transcript.");
      const transcript = normalizeTranscriptDocument(message.transcript);
      throwIfCancelled(options?.signal);
      progress("completed", 1);
      return transcript as T;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript: {
      progress("cloning", 0.15, "Cloning cached transcript.");
      const transcript = cloneTranscriptForAsset(message.transcript, message.target);
      throwIfCancelled(options?.signal);
      progress("completed", 1);
      return transcript as T;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues: {
      progress("captions", 0.15, "Creating caption cues.");
      const cues = createSourceCaptionCuesFromTranscript(message.transcript);
      throwIfCancelled(options?.signal);
      progress("completed", 1);
      return cues as T;
    }
    case TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues: {
      progress("captions", 0.15, "Creating timeline caption cues.");
      const transcript = message.input.transcript ?? resolveProjectTranscript(message.input);
      const cues = createTimelineCaptionCuesFromTranscript(message.input.project, transcript);
      throwIfCancelled(options?.signal);
      progress("completed", 1);
      return cues as T;
    }
  }
}

function createTranscriptWorker(workerFactory: TranscriptWorkerFactory | undefined): Worker {
  if (workerFactory) {
    return workerFactory();
  }

  return new Worker(new URL("./transcript-worker.ts", import.meta.url), { type: "module" });
}

function resolveProjectTranscript(input: TranscriptWorkerCreateTimelineCaptionCuesInput): TranscriptDocument {
  if (!input.transcriptId) {
    throw new Error("A transcript or transcriptId is required to create timeline caption cues.");
  }

  const transcript = input.project.transcripts[input.transcriptId];
  if (!transcript) {
    throw new Error(`Transcript '${input.transcriptId}' was not found.`);
  }

  return transcript;
}

function deserializeWorkerError(error: SerializedTranscriptWorkerError): Error {
  if (error.name === "AbortError") {
    return createAbortError();
  }

  if (error.code !== undefined) {
    return new TranscriptionError(error.code as TranscriptionErrorCode, error.message, {
      technicalDetails: error.technicalDetails,
    });
  }

  const result = new Error(error.message);
  result.name = error.name || "Error";
  return result;
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function createAbortError(): DOMException {
  return new DOMException("Transcript worker task was cancelled.", "AbortError");
}

function createWorkerRequestId(): number {
  return Date.now() + Math.floor(Math.random() * 1_000_000);
}
