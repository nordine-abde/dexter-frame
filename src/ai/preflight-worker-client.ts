import { preflightAiClipProposal } from "../ai-clipping/chunking";
import type { AiClipPreflightRequest, AiClipPreflightResult } from "../ai-clipping/types";
import { preflightAiEditProposal } from "../ai-editing/chunking";
import type { AiEditPreflightRequest, AiEditPreflightResult } from "../ai-editing/types";
import type {
  AiPreflightJobType,
  AiPreflightProgress,
  AiPreflightRequestFor,
  AiPreflightResultFor,
  AiPreflightWorkerOutboundMessage,
  AiPreflightWorkerResultMessage,
} from "./preflight-worker-protocol";

export interface AiPreflightWorkerClientOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: AiPreflightProgress) => void;
  readonly fallbackToMainThread?: boolean;
  readonly workerUrl?: URL;
}

export function preflightAiClipProposalOffMainThread(
  request: AiClipPreflightRequest,
  options: AiPreflightWorkerClientOptions = {},
): Promise<AiClipPreflightResult> {
  return preflightAiProposalOffMainThread("clip", request, options);
}

export function preflightAiEditProposalOffMainThread(
  request: AiEditPreflightRequest,
  options: AiPreflightWorkerClientOptions = {},
): Promise<AiEditPreflightResult> {
  return preflightAiProposalOffMainThread("edit", request, options);
}

export function preflightAiProposalOffMainThread<TJobType extends AiPreflightJobType>(
  jobType: TJobType,
  request: AiPreflightRequestFor<TJobType>,
  options: AiPreflightWorkerClientOptions = {},
): Promise<AiPreflightResultFor<TJobType>> {
  if (options.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  if (typeof Worker === "undefined") {
    return runFallbackPreflight(jobType, request, options);
  }

  const fallbackToMainThread = options.fallbackToMainThread !== false;

  return new Promise((resolve, reject) => {
    let settled = false;
    let worker: Worker;
    const requestId = createRequestId();
    const abort = () => {
      settle(() => {
        try {
          worker.postMessage({ kind: "preflight/cancel", id: requestId });
        } catch {
          // The worker may have failed before it could receive cancellation.
        }

        options.onProgress?.({
          phase: "cancelled",
          fraction: 0,
          message: `${getJobLabel(jobType)} preflight cancelled.`,
        });
        reject(createAbortError());
      });
    };

    const settle = (callback: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      options.signal?.removeEventListener("abort", abort);
      worker.terminate();
      callback();
    };

    try {
      worker = new Worker(options.workerUrl ?? new URL("./preflight-worker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      if (!fallbackToMainThread) {
        reject(error);
        return;
      }

      resolve(runFallbackPreflight(jobType, request, options));
      return;
    }

    options.onProgress?.({
      phase: "queued",
      fraction: 0,
      message: `${getJobLabel(jobType)} preflight queued.`,
    });
    options.signal?.addEventListener("abort", abort, { once: true });

    worker.onmessage = (event: MessageEvent<AiPreflightWorkerOutboundMessage>) => {
      const message = event.data;
      if (message.id !== requestId) {
        return;
      }

      if (message.kind === "preflight/progress") {
        options.onProgress?.(message.progress);
        return;
      }

      if (message.kind === "preflight/result") {
        let result: AiPreflightResultFor<TJobType>;
        try {
          result = getTypedResult(jobType, message);
        } catch (error) {
          settle(() => {
            reject(error);
          });
          return;
        }

        settle(() => {
          resolve(result);
        });
        return;
      }

      if (message.kind === "preflight/cancelled") {
        settle(() => {
          reject(createAbortError());
        });
        return;
      }

      settle(() => {
        reject(createWorkerError(message.error));
      });
    };

    worker.onerror = (event) => {
      settle(() => {
        if (!fallbackToMainThread || options.signal?.aborted) {
          reject(createWorkerError({ name: "Error", message: event.message || `${getJobLabel(jobType)} preflight failed.` }));
          return;
        }

        resolve(runFallbackPreflight(jobType, request, options));
      });
    };

    worker.postMessage({
      kind: "preflight/request",
      id: requestId,
      jobType,
      request,
    });
  });
}

function runFallbackPreflight<TJobType extends AiPreflightJobType>(
  jobType: TJobType,
  request: AiPreflightRequestFor<TJobType>,
  options: AiPreflightWorkerClientOptions,
): Promise<AiPreflightResultFor<TJobType>> {
  options.onProgress?.({
    phase: "fallback",
    fraction: 0,
    message: `${getJobLabel(jobType)} preflight is running on the main thread.`,
  });

  if (options.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  try {
    const result =
      jobType === "clip"
        ? preflightAiClipProposal(request as AiClipPreflightRequest)
        : preflightAiEditProposal(request as AiEditPreflightRequest);
    options.onProgress?.({
      phase: "complete",
      fraction: 1,
      message: `${getJobLabel(jobType)} preflight completed.`,
    });
    return Promise.resolve(result as AiPreflightResultFor<TJobType>);
  } catch (error) {
    return Promise.reject(error);
  }
}

function getTypedResult<TJobType extends AiPreflightJobType>(
  jobType: TJobType,
  message: AiPreflightWorkerResultMessage,
): AiPreflightResultFor<TJobType> {
  if (message.jobType !== jobType) {
    throw new Error(`${getJobLabel(jobType)} preflight worker returned a ${message.jobType} result.`);
  }

  return message.result as AiPreflightResultFor<TJobType>;
}

function createWorkerError(error: { readonly name?: string; readonly message?: string }) {
  const workerError = new Error(error.message || "AI preflight failed.");
  workerError.name = error.name || "Error";
  return workerError;
}

function createAbortError() {
  if (typeof DOMException !== "undefined") {
    return new DOMException("AI preflight cancelled.", "AbortError");
  }

  const error = new Error("AI preflight cancelled.");
  error.name = "AbortError";
  return error;
}

function createRequestId() {
  return Date.now() + Math.floor(Math.random() * 1_000_000);
}

function getJobLabel(jobType: AiPreflightJobType) {
  return jobType === "clip" ? "AI clipping" : "AI editing";
}
