/// <reference lib="webworker" />

import { preflightAiClipProposal } from "./chunking";
import type { AiClipPreflightRequest, AiClipPreflightResult } from "./types";

interface AiClipPreflightWorkerRequestMessage {
  readonly id: number;
  readonly request: AiClipPreflightRequest;
}

interface AiClipPreflightWorkerResponseMessage {
  readonly id: number;
  readonly result?: AiClipPreflightResult;
  readonly error?: {
    readonly name: string;
    readonly message: string;
  };
}

const ctx = self as DedicatedWorkerGlobalScope;

ctx.addEventListener("message", (event: MessageEvent<AiClipPreflightWorkerRequestMessage>) => {
  const { id, request } = event.data;

  try {
    postWorkerMessage({
      id,
      result: preflightAiClipProposal(request),
    });
  } catch (error) {
    postWorkerMessage({
      id,
      error: serializeWorkerError(error),
    });
  }
});

function postWorkerMessage(message: AiClipPreflightWorkerResponseMessage) {
  ctx.postMessage(message);
}

function serializeWorkerError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return {
    name: "Error",
    message: "AI clipping preflight failed.",
  };
}

export {};
