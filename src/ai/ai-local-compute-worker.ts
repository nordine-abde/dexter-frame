/// <reference lib="webworker" />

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
import {
  normalizeAiEditProposal,
  parseAiEditJson,
  resolveAiEditProposalRanges,
} from "../ai-editing/proposal";
import type {
  AiLocalComputeRequest,
  AiLocalComputeResult,
  AiLocalComputeSerializedError,
  AiLocalComputeWorkerRequestMessage,
  AiLocalComputeWorkerResponseMessage,
} from "./ai-local-compute-protocol";

const ctx = self as DedicatedWorkerGlobalScope;
const cancelledRequestIds = new Set<number>();

ctx.addEventListener("message", (event: MessageEvent<AiLocalComputeWorkerRequestMessage>) => {
  const message = event.data;

  if (message.type === "cancel") {
    cancelledRequestIds.add(message.id);
    return;
  }

  const { id, request } = message;
  if (cancelledRequestIds.has(id)) {
    cancelledRequestIds.delete(id);
    return;
  }

  try {
    const result = executeWorkerRequest(request);
    if (!cancelledRequestIds.has(id)) {
      postWorkerMessage({ id, result });
    }
  } catch (error) {
    if (!cancelledRequestIds.has(id)) {
      postWorkerMessage({ id, error: serializeWorkerError(error) });
    }
  } finally {
    cancelledRequestIds.delete(id);
  }
});

function postWorkerMessage(message: AiLocalComputeWorkerResponseMessage) {
  ctx.postMessage(message);
}

function executeWorkerRequest<TRequest extends AiLocalComputeRequest>(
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

function serializeWorkerError(error: unknown): AiLocalComputeSerializedError {
  if (error instanceof Error) {
    const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
    const serialized = {
      name: error.name,
      message: error.message,
    };
    return code ? { ...serialized, code } : serialized;
  }

  return {
    name: "Error",
    message: "AI local compute failed.",
  };
}

export {};
