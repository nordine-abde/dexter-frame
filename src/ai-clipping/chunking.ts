import type { TranscriptDocument } from "../transcription";
import {
  createTranscriptSlice,
  createTranscriptTokenEstimator,
  estimateTranscriptPlanningTokens,
  planTranscriptChunks,
  preflightTranscriptChunking,
  resolveModelContextWindowTokens,
  type ModelContextWindow,
  type PlanTranscriptChunksOptions,
  type TranscriptChunkTokenEstimateInput,
} from "../ai/transcript-planning";
import { buildAiClipUserContent, serializeTranscriptForAiClip } from "./proposal";
import type {
  AiClipContextBudget,
  AiClipPreflightRequest,
  AiClipPreflightResult,
  AiClipTranscriptChunkPlan,
} from "./types";

export type PlanAiClipTranscriptChunksOptions = PlanTranscriptChunksOptions;

export type AiClipTranscriptTokenEstimateInput = TranscriptChunkTokenEstimateInput;

export function preflightAiClipProposal(request: AiClipPreflightRequest): AiClipPreflightResult {
  const basePreflight = preflightTranscriptChunking({
    transcript: request.transcript,
    userPrompt: request.userPrompt,
    model: request.settings.model,
    maxCompletionTokens: request.settings.maxCompletionTokens,
    chunking: request.chunking,
    emptyChunkId: "ai-clip-empty",
    warningLabel: "AI clipping",
    buildUserContent: buildAiClipUserContent,
    estimateTranscriptTokens: estimateAiClipTranscriptTokens,
  });
  const dedupRequested = request.chunking?.dedup === true;
  const canDedup = basePreflight.mode === "chunked" && basePreflight.chunks.length > 1;
  const estimatedDedupCalls = dedupRequested && canDedup ? 1 : 0;

  return {
    ...basePreflight,
    canDedup,
    dedupRequested,
    estimatedDedupCalls,
    estimatedTotalCalls: basePreflight.estimatedGenerationCalls + estimatedDedupCalls,
    budget: basePreflight.budget as AiClipContextBudget,
    chunks: basePreflight.chunks as readonly AiClipTranscriptChunkPlan[],
  };
}

export function estimateAiClipTokens(text: string, model?: string): number {
  return estimateTranscriptPlanningTokens(text, model);
}

export function estimateAiClipTranscriptTokens(transcript: TranscriptDocument, model?: string): number {
  return estimateAiClipTokens(JSON.stringify(serializeTranscriptForAiClip(transcript)), model);
}

export function createAiClipTranscriptTokenEstimator(
  transcript: TranscriptDocument,
  model?: string,
): (chunk: AiClipTranscriptTokenEstimateInput) => number {
  return createTranscriptTokenEstimator(transcript, model);
}

export function resolveAiClipModelContextWindowTokens(
  model: string,
  overrideContextWindowTokens?: number,
): ModelContextWindow {
  return resolveModelContextWindowTokens(model, overrideContextWindowTokens);
}

export function createAiClipTranscriptSlice(
  transcript: TranscriptDocument,
  chunk: Pick<AiClipTranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">,
): TranscriptDocument {
  return createTranscriptSlice(transcript, chunk);
}

export function planAiClipTranscriptChunks(
  transcript: TranscriptDocument,
  options: PlanAiClipTranscriptChunksOptions,
): readonly AiClipTranscriptChunkPlan[] {
  return planTranscriptChunks(transcript, {
    ...options,
    warningLabel: options.warningLabel ?? "AI clipping",
  }) as readonly AiClipTranscriptChunkPlan[];
}
