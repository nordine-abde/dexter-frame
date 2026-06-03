import { createAiClipTranscriptSlice } from "../ai-clipping/chunking";
import {
  buildAiClipDedupUserContent,
  findAiClipDedupGroups,
  normalizeAiClipDedupDecision,
} from "../ai-clipping/dedup";
import {
  normalizeAiClipProposal,
  parseAiClipJson,
  resolveAiClipProposalClips,
} from "../ai-clipping/proposal";
import { AiClippingError } from "../ai-clipping/types";
import type {
  AiClipDedupGroup,
  AiClipProposal,
  AiClipResolvedCandidate,
  AiClipTranscriptChunkPlan,
} from "../ai-clipping/types";
import {
  normalizeAiEditProposal,
  parseAiEditJson,
  resolveAiEditProposalRanges,
} from "../ai-editing/proposal";
import { AiEditingError } from "../ai-editing/types";
import type { AiEditProposal, AiEditTranscriptChunkPlan } from "../ai-editing/types";
import type { TranscriptDocument } from "../transcription";
import type {
  AiClipProposalPostProcessResult,
  AiEditProposalPostProcessResult,
  AiLocalComputeRequest,
  AiLocalComputeResult,
  AiLocalComputeSerializedError,
  AiLocalComputeWorkerRequestMessage,
  AiLocalComputeWorkerResponseMessage,
} from "./ai-local-compute-protocol";

export interface AiLocalComputeClientOptions {
  readonly signal?: AbortSignal;
  readonly useWorker?: boolean;
}

let nextRequestId = 1;

export function createAiClipTranscriptSliceLocal(
  transcript: TranscriptDocument,
  chunk: Pick<AiClipTranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">,
  options: AiLocalComputeClientOptions = {},
) {
  return runAiLocalCompute({ kind: "ai-clip-transcript-slice", transcript, chunk }, options);
}

export function createAiEditTranscriptSliceLocal(
  transcript: TranscriptDocument,
  chunk: Pick<AiEditTranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">,
  options: AiLocalComputeClientOptions = {},
) {
  return runAiLocalCompute({ kind: "ai-edit-transcript-slice", transcript, chunk }, options);
}

export function postProcessAiClipProposalLocal(
  rawText: string,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiClipProposalPostProcessResult> {
  return runAiLocalCompute({ kind: "ai-clip-proposal-postprocess", rawText, transcript }, options);
}

export function normalizeAiClipProposalLocal(
  rawText: string,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiClipProposal> {
  return runAiLocalCompute({ kind: "ai-clip-proposal-normalize", rawText, transcript }, options);
}

export function resolveAiClipProposalLocal(
  proposal: AiClipProposal,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiClipProposalPostProcessResult> {
  return runAiLocalCompute({ kind: "ai-clip-proposal-resolve", proposal, transcript }, options);
}

export function findAiClipDedupGroupsLocal(
  candidates: readonly AiClipResolvedCandidate[],
  options: AiLocalComputeClientOptions & {
    readonly overlapRatio?: number;
    readonly overlapSeconds?: number;
  } = {},
): Promise<readonly AiClipDedupGroup[]> {
  const { signal, useWorker, overlapRatio, overlapSeconds } = options;
  const dedupOptions = {
    ...(typeof overlapRatio === "number" ? { overlapRatio } : {}),
    ...(typeof overlapSeconds === "number" ? { overlapSeconds } : {}),
  };
  return runAiLocalCompute(
    {
      kind: "ai-clip-dedup-groups",
      candidates,
      options: dedupOptions,
    },
    { signal, useWorker },
  );
}

export function buildAiClipDedupUserContentLocal(
  candidates: readonly AiClipResolvedCandidate[],
  groups: readonly AiClipDedupGroup[],
  options: AiLocalComputeClientOptions = {},
) {
  return runAiLocalCompute({ kind: "ai-clip-dedup-user-content", candidates, groups }, options);
}

export function normalizeAiClipDedupDecisionLocal(
  rawText: string,
  groups: readonly AiClipDedupGroup[],
  options: AiLocalComputeClientOptions = {},
) {
  return runAiLocalCompute({ kind: "ai-clip-dedup-decision", rawText, groups }, options);
}

export function postProcessAiEditProposalLocal(
  rawText: string,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiEditProposalPostProcessResult> {
  return runAiLocalCompute({ kind: "ai-edit-proposal-postprocess", rawText, transcript }, options);
}

export function normalizeAiEditProposalLocal(
  rawText: string,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiEditProposal> {
  return runAiLocalCompute({ kind: "ai-edit-proposal-normalize", rawText, transcript }, options);
}

export function resolveAiEditProposalLocal(
  proposal: AiEditProposal,
  transcript: TranscriptDocument,
  options: AiLocalComputeClientOptions = {},
): Promise<AiEditProposalPostProcessResult> {
  return runAiLocalCompute({ kind: "ai-edit-proposal-resolve", proposal, transcript }, options);
}

export function executeAiLocalComputeRequest<TRequest extends AiLocalComputeRequest>(
  request: TRequest,
): AiLocalComputeResult<TRequest> {
  switch (request.kind) {
    case "ai-clip-transcript-slice":
    case "ai-edit-transcript-slice":
      return createAiClipTranscriptSlice(request.transcript, request.chunk) as AiLocalComputeResult<TRequest>;
    case "ai-clip-proposal-normalize":
      return normalizeAiClipProposal(parseAiClipJson(request.rawText), request.transcript) as AiLocalComputeResult<TRequest>;
    case "ai-clip-proposal-resolve": {
      const resolved = resolveAiClipProposalClips(request.transcript, request.proposal);
      return {
        proposal: request.proposal,
        clips: resolved.clips,
        warnings: resolved.warnings,
      } as AiLocalComputeResult<TRequest>;
    }
    case "ai-clip-proposal-postprocess": {
      const proposal = normalizeAiClipProposal(parseAiClipJson(request.rawText), request.transcript);
      const resolved = resolveAiClipProposalClips(request.transcript, proposal);
      return {
        proposal,
        clips: resolved.clips,
        warnings: resolved.warnings,
      } as AiLocalComputeResult<TRequest>;
    }
    case "ai-clip-dedup-groups":
      return findAiClipDedupGroups(request.candidates, request.options) as AiLocalComputeResult<TRequest>;
    case "ai-clip-dedup-user-content":
      return buildAiClipDedupUserContent(request.candidates, request.groups) as AiLocalComputeResult<TRequest>;
    case "ai-clip-dedup-decision":
      return normalizeAiClipDedupDecision(parseAiClipJson(request.rawText), request.groups) as AiLocalComputeResult<TRequest>;
    case "ai-edit-proposal-normalize":
      return normalizeAiEditProposal(parseAiEditJson(request.rawText), request.transcript) as AiLocalComputeResult<TRequest>;
    case "ai-edit-proposal-resolve": {
      const resolved = resolveAiEditProposalRanges(request.transcript, request.proposal);
      return {
        proposal: request.proposal,
        ranges: resolved.ranges,
        warnings: resolved.warnings,
      } as AiLocalComputeResult<TRequest>;
    }
    case "ai-edit-proposal-postprocess": {
      const proposal = normalizeAiEditProposal(parseAiEditJson(request.rawText), request.transcript);
      const resolved = resolveAiEditProposalRanges(request.transcript, proposal);
      return {
        proposal,
        ranges: resolved.ranges,
        warnings: resolved.warnings,
      } as AiLocalComputeResult<TRequest>;
    }
  }
}

async function runAiLocalCompute<TRequest extends AiLocalComputeRequest>(
  request: TRequest,
  options: AiLocalComputeClientOptions,
): Promise<AiLocalComputeResult<TRequest>> {
  throwIfAborted(request, options.signal);

  if (options.useWorker === false || typeof Worker === "undefined") {
    return runMainThreadFallback(request, options.signal);
  }

  try {
    return await runWorkerCompute(request, options.signal);
  } catch (error) {
    if (isAbortError(error) || isDomainComputeError(error)) {
      throw error;
    }

    return runMainThreadFallback(request, options.signal);
  }
}

function runMainThreadFallback<TRequest extends AiLocalComputeRequest>(
  request: TRequest,
  signal?: AbortSignal,
): AiLocalComputeResult<TRequest> {
  throwIfAborted(request, signal);
  const result = executeAiLocalComputeRequest(request);
  throwIfAborted(request, signal);
  return result;
}

function runWorkerCompute<TRequest extends AiLocalComputeRequest>(
  request: TRequest,
  signal?: AbortSignal,
): Promise<AiLocalComputeResult<TRequest>> {
  const id = nextRequestId;
  nextRequestId += 1;

  const worker = new Worker(new URL("./ai-local-compute-worker.ts", import.meta.url), { type: "module" });
  let settled = false;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      settled = true;
      signal?.removeEventListener("abort", handleAbort);
      worker.removeEventListener("message", handleMessage);
      worker.removeEventListener("error", handleWorkerError);
      worker.terminate();
    };
    const rejectWithCleanup = (error: unknown) => {
      if (settled) {
        return;
      }

      cleanup();
      reject(error);
    };
    const handleAbort = () => {
      worker.postMessage({ type: "cancel", id } satisfies AiLocalComputeWorkerRequestMessage);
      rejectWithCleanup(createCancelledError(request));
    };
    const handleMessage = (event: MessageEvent<AiLocalComputeWorkerResponseMessage>) => {
      const message = event.data;
      if (message.id !== id || settled) {
        return;
      }

      cleanup();
      if (message.error) {
        reject(deserializeAiLocalComputeError(message.error, request));
        return;
      }

      resolve(message.result as AiLocalComputeResult<TRequest>);
    };
    const handleWorkerError = (event: ErrorEvent) => {
      rejectWithCleanup(event.error ?? new Error(event.message || "AI local compute worker failed."));
    };

    signal?.addEventListener("abort", handleAbort, { once: true });
    worker.addEventListener("message", handleMessage);
    worker.addEventListener("error", handleWorkerError);

    if (signal?.aborted) {
      handleAbort();
      return;
    }

    worker.postMessage({ type: "request", id, request } satisfies AiLocalComputeWorkerRequestMessage);
  });
}

function deserializeAiLocalComputeError(
  error: AiLocalComputeSerializedError,
  request: AiLocalComputeRequest,
) {
  if (isAiClipRequest(request)) {
    return new AiClippingError(error.code === "empty_proposal" ? "empty_proposal" : "invalid_response", error.message);
  }

  return new AiEditingError(error.code === "empty_proposal" ? "empty_proposal" : "invalid_response", error.message);
}

function throwIfAborted(request: AiLocalComputeRequest, signal?: AbortSignal) {
  if (signal?.aborted) {
    throw createCancelledError(request);
  }
}

function createCancelledError(request: AiLocalComputeRequest) {
  if (isAiClipRequest(request)) {
    return new AiClippingError("cancelled", "AI clipping cancelled.");
  }

  return new AiEditingError("cancelled", "AI edit cancelled.");
}

function isAiClipRequest(request: AiLocalComputeRequest) {
  return request.kind.startsWith("ai-clip-");
}

function isDomainComputeError(error: unknown) {
  return error instanceof AiClippingError || error instanceof AiEditingError;
}

function isAbortError(error: unknown) {
  return (
    error instanceof DOMException && error.name === "AbortError"
  );
}
