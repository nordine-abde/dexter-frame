import {
  createAiClipTranscriptSlice,
  createAiClipTranscriptTokenEstimator,
  estimateAiClipTokens,
  planAiClipTranscriptChunks,
  resolveAiClipModelContextWindowTokens,
} from "../ai-clipping/chunking";
import type { TranscriptDocument } from "../transcription";
import { buildAiEditUserContent, DEFAULT_AI_EDITING_SYSTEM_PROMPT, serializeTranscriptForAiEdit } from "./proposal";
import type {
  AiEditContextBudget,
  AiEditPreflightRequest,
  AiEditPreflightResult,
  AiEditTranscriptChunkPlan,
} from "./types";

const DEFAULT_SAFETY_MARGIN_RATIO = 0.08;
const DEFAULT_OVERLAP_SECONDS = 20;
const MIN_AVAILABLE_INPUT_TOKENS = 512;
const MIN_CHUNK_TRANSCRIPT_TOKENS = 256;
const DEFAULT_MAX_COMPLETION_TOKENS = 1024;

export function preflightAiEditProposal(request: AiEditPreflightRequest): AiEditPreflightResult {
  const contextWindow = resolveAiClipModelContextWindowTokens(
    request.settings.model,
    request.chunking?.contextWindowTokens,
  );
  const maxCompletionTokens = positiveIntegerOrFallback(
    request.settings.maxCompletionTokens,
    DEFAULT_MAX_COMPLETION_TOKENS,
  );
  const safetyMarginTokens = resolveSafetyMarginTokens(contextWindow.tokens, request.chunking);
  const availableInputTokens = Math.max(0, contextWindow.tokens - maxCompletionTokens - safetyMarginTokens);
  const emptyChunk: AiEditTranscriptChunkPlan = {
    id: "ai-edit-empty",
    index: 0,
    total: 1,
    start: 0,
    end: 0,
    segmentIds: [],
    wordIds: [],
    estimatedTranscriptTokens: 0,
    estimatedInputTokens: 0,
    overlapPreviousSeconds: 0,
    overlapNextSeconds: 0,
  };
  const emptyTranscript = createAiClipTranscriptSlice(request.transcript, emptyChunk);
  const tokenEstimateModel = request.settings.model;
  const estimatedSystemPromptTokens = estimateAiEditTokens(DEFAULT_AI_EDITING_SYSTEM_PROMPT, tokenEstimateModel);
  const estimatedSchemaAndPromptTokens = Math.max(
    estimateAiEditTokens(buildAiEditUserContent(emptyTranscript, request.userPrompt), tokenEstimateModel),
    estimateAiEditTokens(
      buildAiEditUserContent(emptyTranscript, request.userPrompt, { chunk: emptyChunk }),
      tokenEstimateModel,
    ),
  );
  const estimatedTranscriptTokens = estimateAiEditTranscriptTokens(request.transcript, tokenEstimateModel);
  const estimatedSingleShotInputTokens =
    estimatedSystemPromptTokens +
    estimateAiEditTokens(buildAiEditUserContent(request.transcript, request.userPrompt), tokenEstimateModel);
  const maxChunkTranscriptTokens = Math.max(
    0,
    availableInputTokens - estimatedSystemPromptTokens - estimatedSchemaAndPromptTokens,
  );
  const budget: AiEditContextBudget = {
    model: request.settings.model.trim(),
    contextWindowTokens: contextWindow.tokens,
    usesFallbackContextWindow: contextWindow.usesFallback,
    maxCompletionTokens,
    safetyMarginTokens,
    availableInputTokens,
    estimatedSystemPromptTokens,
    estimatedSchemaAndPromptTokens,
    estimatedTranscriptTokens,
    estimatedSingleShotInputTokens,
    maxChunkTranscriptTokens,
  };
  const warnings: string[] = [];

  if (contextWindow.usesFallback) {
    warnings.push("AI editing preflight used a conservative fallback context window because the model is unknown.");
  }

  if (availableInputTokens < MIN_AVAILABLE_INPUT_TOKENS) {
    warnings.push("AI editing has very little input budget after reserving output tokens and safety margin.");
  }

  const requiresChunking = estimatedSingleShotInputTokens > availableInputTokens;
  const chunkingEnabled = request.chunking?.enabled !== false;

  if (!requiresChunking) {
    return {
      mode: "single-shot",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 1,
      estimatedTotalCalls: 1,
      budget,
      chunks: [],
      warnings,
    };
  }

  if (!chunkingEnabled) {
    warnings.push("AI editing transcript exceeds the estimated context budget, but chunking is disabled.");
    return {
      mode: "single-shot",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 1,
      estimatedTotalCalls: 1,
      budget,
      chunks: [],
      warnings,
    };
  }

  if (maxChunkTranscriptTokens < MIN_CHUNK_TRANSCRIPT_TOKENS) {
    warnings.push("AI editing prompt overhead exceeds the chunk input budget.");
    return {
      mode: "chunked",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 0,
      estimatedTotalCalls: 0,
      budget,
      chunks: [],
      warnings,
    };
  }

  const chunks = planAiClipTranscriptChunks(request.transcript, {
    maxChunkTranscriptTokens,
    estimatedSystemPromptTokens,
    estimatedSchemaAndPromptTokens,
    overlapSeconds: normalizeNonNegativeNumber(request.chunking?.overlapSeconds, DEFAULT_OVERLAP_SECONDS),
    maxChunks: positiveIntegerOrFallback(request.chunking?.maxChunks, Number.MAX_SAFE_INTEGER),
    warnings,
    estimateTranscriptTokens: (transcript) => estimateAiEditTranscriptTokens(transcript, tokenEstimateModel),
    estimateTranscriptTokensForChunk: createAiClipTranscriptTokenEstimator(request.transcript, tokenEstimateModel),
    warningLabel: "AI editing",
  });

  return {
    mode: "chunked",
    requiresChunking,
    chunkingEnabled,
    estimatedGenerationCalls: chunks.length,
    estimatedTotalCalls: chunks.length,
    budget,
    chunks,
    warnings,
  };
}

export function estimateAiEditTokens(text: string, model?: string): number {
  return estimateAiClipTokens(text, model);
}

function estimateAiEditTranscriptTokens(transcript: TranscriptDocument, model?: string) {
  return estimateAiEditTokens(JSON.stringify(serializeTranscriptForAiEdit(transcript)), model);
}

function resolveSafetyMarginTokens(
  contextWindowTokens: number,
  chunking: AiEditPreflightRequest["chunking"],
) {
  const explicitMargin = positiveInteger(chunking?.safetyMarginTokens);
  if (explicitMargin !== null) {
    return Math.min(explicitMargin, Math.max(0, contextWindowTokens - MIN_AVAILABLE_INPUT_TOKENS));
  }

  const ratio = normalizeNonNegativeNumber(chunking?.safetyMarginRatio, DEFAULT_SAFETY_MARGIN_RATIO);
  const margin = Math.max(256, Math.ceil(contextWindowTokens * ratio));
  return Math.min(margin, Math.max(0, contextWindowTokens - MIN_AVAILABLE_INPUT_TOKENS));
}

function normalizeNonNegativeNumber(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function positiveIntegerOrFallback(value: number | undefined, fallback: number) {
  return positiveInteger(value) ?? fallback;
}

function positiveInteger(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}
