import type { TranscriptDocument } from "../transcription";
import type { ChatCompletionsProviderId, ChatCompletionsTokenParameterMode } from "../ai/chat-completions-presets";

export interface AiEditCompletionSettings {
  readonly providerId?: ChatCompletionsProviderId | string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly jsonMode: boolean;
  readonly tokenParameterMode?: ChatCompletionsTokenParameterMode;
}

export interface AiEditProposalRequest {
  readonly transcript: TranscriptDocument;
  readonly userPrompt: string;
  readonly settings: AiEditCompletionSettings;
}

export interface AiEditProviderOptions {
  readonly signal?: AbortSignal;
}

export interface AiEditProposal {
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly title: string;
  readonly summary: string;
  readonly keepRanges: readonly AiEditKeepRange[];
  readonly rejectedRanges?: readonly AiEditRejectedRange[];
  readonly warnings?: readonly string[];
}

export interface AiEditKeepRange {
  readonly startWordId?: string;
  readonly endWordId?: string;
  readonly startSegmentId?: string;
  readonly endSegmentId?: string;
  readonly approximateStart?: number;
  readonly approximateEnd?: number;
  readonly reason?: string;
  readonly confidence?: number;
}

export interface AiEditRejectedRange {
  readonly startWordId?: string;
  readonly endWordId?: string;
  readonly startSegmentId?: string;
  readonly endSegmentId?: string;
  readonly approximateStart?: number;
  readonly approximateEnd?: number;
  readonly reason?: string;
}

export interface AiEditResolvedRange {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly reason?: string;
  readonly confidence?: number;
}

export interface AiEditValidatedProposal {
  readonly proposal: AiEditProposal;
  readonly ranges: readonly AiEditResolvedRange[];
  readonly warnings: readonly string[];
  readonly rawText: string;
}

export type AiEditingErrorCode =
  | "missing_api_key"
  | "missing_model"
  | "missing_prompt"
  | "missing_transcript"
  | "network_error"
  | "provider_error"
  | "invalid_response"
  | "empty_proposal"
  | "cancelled";

export class AiEditingError extends Error {
  readonly code: AiEditingErrorCode;
  readonly technicalDetails?: unknown;

  constructor(code: AiEditingErrorCode, message: string, technicalDetails?: unknown) {
    super(message);
    this.name = "AiEditingError";
    this.code = code;
    this.technicalDetails = technicalDetails;
  }
}
