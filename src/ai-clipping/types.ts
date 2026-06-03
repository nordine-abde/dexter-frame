import type { TranscriptDocument } from "../transcription";
import type { ChatCompletionsProviderId, ChatCompletionsTokenParameterMode } from "../ai/chat-completions-presets";

export interface AiClipCompletionSettings {
  readonly providerId?: ChatCompletionsProviderId | string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly jsonMode: boolean;
  readonly tokenParameterMode?: ChatCompletionsTokenParameterMode;
}

export interface AiClipProposalRequest {
  readonly transcript: TranscriptDocument;
  readonly userPrompt: string;
  readonly settings: AiClipCompletionSettings;
  readonly chunking?: AiClipChunkingOptions;
}

export interface AiClipProviderOptions {
  readonly signal?: AbortSignal;
  readonly preflight?: AiClipPreflightResult;
}

export type AiClipProposalMode = "single-shot" | "chunked";

export interface AiClipChunkingOptions {
  readonly enabled?: boolean;
  readonly dedup?: boolean;
  readonly contextWindowTokens?: number;
  readonly safetyMarginTokens?: number;
  readonly safetyMarginRatio?: number;
  readonly overlapSeconds?: number;
  readonly maxChunks?: number;
  readonly dedupOverlapRatio?: number;
  readonly dedupOverlapSeconds?: number;
}

export interface AiClipPreflightRequest {
  readonly transcript: TranscriptDocument;
  readonly userPrompt: string;
  readonly settings: Pick<AiClipCompletionSettings, "providerId" | "model" | "maxCompletionTokens">;
  readonly chunking?: AiClipChunkingOptions;
}

export interface AiClipContextBudget {
  readonly model: string;
  readonly contextWindowTokens: number;
  readonly usesFallbackContextWindow: boolean;
  readonly maxCompletionTokens: number;
  readonly safetyMarginTokens: number;
  readonly availableInputTokens: number;
  readonly estimatedSystemPromptTokens: number;
  readonly estimatedSchemaAndPromptTokens: number;
  readonly estimatedTranscriptTokens: number;
  readonly estimatedSingleShotInputTokens: number;
  readonly maxChunkTranscriptTokens: number;
}

export interface AiClipTranscriptChunkPlan {
  readonly id: string;
  readonly index: number;
  readonly total: number;
  readonly start: number;
  readonly end: number;
  readonly segmentIds: readonly string[];
  readonly wordIds: readonly string[];
  readonly estimatedTranscriptTokens: number;
  readonly estimatedInputTokens: number;
  readonly overlapPreviousSeconds: number;
  readonly overlapNextSeconds: number;
}

export interface AiClipPreflightResult {
  readonly mode: AiClipProposalMode;
  readonly requiresChunking: boolean;
  readonly chunkingEnabled: boolean;
  readonly canDedup: boolean;
  readonly dedupRequested: boolean;
  readonly estimatedGenerationCalls: number;
  readonly estimatedDedupCalls: number;
  readonly estimatedTotalCalls: number;
  readonly budget: AiClipContextBudget;
  readonly chunks: readonly AiClipTranscriptChunkPlan[];
  readonly warnings: readonly string[];
}

export interface AiClipProposal {
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly clips: readonly AiClipCandidate[];
  readonly warnings?: readonly string[];
}

export interface AiClipCandidate {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly reason: string;
  readonly platform?: string;
  readonly aspectRatio?: string;
  readonly durationSeconds?: number;
  readonly sourceRanges: readonly AiClipSourceRange[];
  readonly origin?: AiClipCandidateOrigin;
}

export interface AiClipCandidateOrigin {
  readonly mode: AiClipProposalMode;
  readonly chunkId?: string;
  readonly chunkIndex?: number;
  readonly chunkStart?: number;
  readonly chunkEnd?: number;
  readonly order: number;
  readonly originalCandidateId?: string;
}

export interface AiClipSourceRange {
  readonly startWordId?: string;
  readonly endWordId?: string;
  readonly startSegmentId?: string;
  readonly endSegmentId?: string;
  readonly approximateStart?: number;
  readonly approximateEnd?: number;
  readonly reason?: string;
  readonly confidence?: number;
}

export interface AiClipResolvedRange {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly reason?: string;
  readonly confidence?: number;
}

export interface AiClipResolvedCandidate {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly reason: string;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly platform?: string;
  readonly aspectRatio?: string;
  readonly durationSeconds?: number;
  readonly resolvedDuration: number;
  readonly sourceRanges: readonly AiClipResolvedRange[];
  readonly origin?: AiClipCandidateOrigin;
}

export interface AiClipValidatedProposal {
  readonly proposal: AiClipProposal;
  readonly clips: readonly AiClipResolvedCandidate[];
  readonly warnings: readonly string[];
  readonly rawText: string;
  readonly mode?: AiClipProposalMode;
  readonly preflight?: AiClipPreflightResult;
  readonly rawTexts?: readonly AiClipRawCompletionText[];
  readonly dedup?: AiClipDedupResult;
}

export interface AiClipRawCompletionText {
  readonly kind: "generation" | "dedup";
  readonly chunkId?: string;
  readonly text: string;
}

export interface AiClipDedupGroup {
  readonly id: string;
  readonly candidateIds: readonly string[];
  readonly start: number;
  readonly end: number;
  readonly overlapSeconds: number;
  readonly overlapRatio: number;
}

export interface AiClipDedupResult {
  readonly attempted: boolean;
  readonly succeeded: boolean;
  readonly groups: readonly AiClipDedupGroup[];
  readonly keepCandidateIds: readonly string[];
  readonly dropCandidateIds: readonly string[];
  readonly warnings: readonly string[];
}

export type AiClippingErrorCode =
  | "missing_api_key"
  | "missing_model"
  | "missing_prompt"
  | "missing_transcript"
  | "network_error"
  | "provider_error"
  | "invalid_response"
  | "empty_proposal"
  | "context_budget_exceeded"
  | "cancelled";

export class AiClippingError extends Error {
  readonly code: AiClippingErrorCode;
  readonly technicalDetails?: unknown;

  constructor(code: AiClippingErrorCode, message: string, technicalDetails?: unknown) {
    super(message);
    this.name = "AiClippingError";
    this.code = code;
    this.technicalDetails = technicalDetails;
  }
}
