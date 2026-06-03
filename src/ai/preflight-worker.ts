/// <reference lib="webworker" />

import { preflightAiClipProposal } from "../ai-clipping/chunking";
import { preflightAiEditProposal } from "../ai-editing/chunking";
import type {
  AiPreflightJobType,
  AiPreflightWorkerInboundMessage,
  AiPreflightWorkerOutboundMessage,
  AiPreflightWorkerRequestMessage,
  AiPreflightWorkerSerializedError,
  LegacyAiClipPreflightWorkerRequestMessage,
  LegacyAiClipPreflightWorkerResponseMessage,
} from "./preflight-worker-protocol";

const ctx = self as DedicatedWorkerGlobalScope;
const cancelledRequestIds = new Set<number>();

ctx.addEventListener("message", (event: MessageEvent<AiPreflightWorkerInboundMessage | LegacyAiClipPreflightWorkerRequestMessage>) => {
  const message = event.data;

  if (!("kind" in message)) {
    handleLegacyAiClipPreflightRequest(message);
    return;
  }

  if (message.kind === "preflight/cancel") {
    cancelledRequestIds.add(message.id);
    postWorkerMessage({
      kind: "preflight/cancelled",
      id: message.id,
    });
    return;
  }

  handlePreflightRequest(message);
});

function handleLegacyAiClipPreflightRequest(message: LegacyAiClipPreflightWorkerRequestMessage) {
  try {
    postLegacyWorkerMessage({
      id: message.id,
      result: preflightAiClipProposal(message.request),
    });
  } catch (error) {
    postLegacyWorkerMessage({
      id: message.id,
      error: serializeWorkerError(error, "clip"),
    });
  }
}

function handlePreflightRequest(message: AiPreflightWorkerRequestMessage) {
  const { id, jobType } = message;

  if (cancelledRequestIds.has(id)) {
    postWorkerMessage({ kind: "preflight/cancelled", id });
    return;
  }

  try {
    postProgress(id, jobType, "running", 0.05, getRunningMessage(jobType));

    if (message.jobType === "clip") {
      const result = preflightAiClipProposal(message.request);
      if (cancelledRequestIds.has(id)) {
        postWorkerMessage({ kind: "preflight/cancelled", id });
        return;
      }

      postProgress(id, jobType, "complete", 1, getCompleteMessage(jobType));
      postWorkerMessage({
        kind: "preflight/result",
        id,
        jobType: message.jobType,
        result,
      });
      return;
    }

    const result = preflightAiEditProposal(message.request);
    if (cancelledRequestIds.has(id)) {
      postWorkerMessage({ kind: "preflight/cancelled", id });
      return;
    }

    postProgress(id, jobType, "complete", 1, getCompleteMessage(jobType));
    postWorkerMessage({
      kind: "preflight/result",
      id,
      jobType: message.jobType,
      result,
    });
  } catch (error) {
    postWorkerMessage({
      kind: "preflight/error",
      id,
      jobType,
      error: serializeWorkerError(error, jobType),
    });
  } finally {
    cancelledRequestIds.delete(id);
  }
}

function postProgress(
  id: number,
  jobType: AiPreflightJobType,
  phase: "running" | "complete",
  fraction: number,
  message: string,
) {
  postWorkerMessage({
    kind: "preflight/progress",
    id,
    jobType,
    progress: {
      phase,
      fraction,
      message,
    },
  });
}

function postWorkerMessage(message: AiPreflightWorkerOutboundMessage) {
  ctx.postMessage(message);
}

function postLegacyWorkerMessage(message: LegacyAiClipPreflightWorkerResponseMessage) {
  ctx.postMessage(message);
}

function serializeWorkerError(error: unknown, jobType: AiPreflightJobType): AiPreflightWorkerSerializedError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return {
    name: "Error",
    message: `${getJobLabel(jobType)} preflight failed.`,
  };
}

function getRunningMessage(jobType: AiPreflightJobType) {
  return `${getJobLabel(jobType)} preflight is estimating context budget and chunks.`;
}

function getCompleteMessage(jobType: AiPreflightJobType) {
  return `${getJobLabel(jobType)} preflight completed.`;
}

function getJobLabel(jobType: AiPreflightJobType) {
  return jobType === "clip" ? "AI clipping" : "AI editing";
}

export {};
