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
}

export interface AiClipProviderOptions {
  readonly signal?: AbortSignal;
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
}

export interface AiClipValidatedProposal {
  readonly proposal: AiClipProposal;
  readonly clips: readonly AiClipResolvedCandidate[];
  readonly warnings: readonly string[];
  readonly rawText: string;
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
