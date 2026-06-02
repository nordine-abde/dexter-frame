export type TranscriptionProviderId = "openai-whisper" | "assemblyai";
export type ImportedTranscriptProviderId = "imported";
export type TranscriptDocumentProviderId = TranscriptionProviderId | ImportedTranscriptProviderId;

export type TranscriptDocumentId = string;
export type TranscriptSegmentId = string;
export type TranscriptWordId = string;
export type TranscriptSpeakerId = string;
export type TranscriptSourceChunkId = string;

export type TranscriptDocumentStatus = "completed" | "partial" | "failed";

export interface TranscriptDocument {
  readonly id: TranscriptDocumentId;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly providerId: TranscriptDocumentProviderId;
  readonly modelId: string;
  readonly language?: string;
  readonly detectedLanguage?: string;
  readonly createdAt: string;
  readonly status: TranscriptDocumentStatus;
  readonly text: string;
  readonly segments: readonly TranscriptSegment[];
  readonly words: readonly TranscriptWord[];
  readonly speakers: readonly TranscriptSpeaker[];
  readonly warnings: readonly TranscriptWarning[];
  readonly sourceChunks: readonly TranscriptSourceChunk[];
  readonly metadata?: TranscriptDocumentMetadata;
}

export type TranscriptMetadataValue =
  | string
  | number
  | boolean
  | null
  | readonly TranscriptMetadataValue[]
  | { readonly [key: string]: TranscriptMetadataValue };

export interface TranscriptDocumentMetadata {
  readonly mediaHash?: string;
  readonly originalSourceAssetId?: string;
  readonly originalSourceAssetName?: string;
  readonly originalSourceDuration?: number;
  readonly rawProviderResponse?: TranscriptMetadataValue;
  readonly rawProviderResponseChunks?: readonly TranscriptMetadataValue[];
  readonly sourceFileSize?: number;
  readonly sourceFileType?: string;
  readonly transcriptionProviderId?: TranscriptDocumentProviderId;
  readonly transcriptionModelId?: string;
  readonly transcriptionOptions?: Readonly<Record<string, TranscriptMetadataValue>>;
  readonly importedFileName?: string;
  readonly importedFileType?: string;
  readonly importedAt?: string;
  readonly cachedAt?: string;
  readonly [key: string]: TranscriptMetadataValue | undefined;
}

export interface TranscriptSegment {
  readonly id: TranscriptSegmentId;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speakerId?: TranscriptSpeakerId;
  readonly confidence?: number;
  readonly wordIds: readonly TranscriptWordId[];
}

export interface TranscriptWord {
  readonly id: TranscriptWordId;
  readonly segmentId?: TranscriptSegmentId;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly normalizedText: string;
  readonly speakerId?: TranscriptSpeakerId;
  readonly confidence?: number;
}

export interface TranscriptSpeaker {
  readonly id: TranscriptSpeakerId;
  readonly label: string;
}

export interface TranscriptWarning {
  readonly code: string;
  readonly message: string;
}

export interface TranscriptSourceChunk {
  readonly id: TranscriptSourceChunkId;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly providerJobId?: string;
}

export interface TranscriptionProviderCapabilities {
  readonly id: TranscriptionProviderId;
  readonly label: string;
  readonly kind: "remote";
  readonly requiresApiKey: true;
  readonly audioLeavesBrowser: true;
  readonly supportsWordTimestamps: boolean;
  readonly supportsSegmentTimestamps: boolean;
  readonly supportsSpeakerDiarization: boolean;
  readonly supportsLanguageDetection: boolean;
  readonly supportsLanguageHint: boolean;
  readonly supportsPrompt: boolean;
  readonly supportsAsyncJobs: boolean;
  readonly supportsCancellation: boolean;
  readonly maxUploadBytes?: number;
  readonly maxDurationSeconds?: number;
  readonly supportedInputMimeTypes?: readonly string[];
  readonly supportedInputExtensions?: readonly string[];
}

export type TranscriptionJobPhase =
  | "validating"
  | "extracting-audio"
  | "uploading"
  | "queued"
  | "transcribing"
  | "polling"
  | "normalizing"
  | "completed"
  | "failed"
  | "cancelled";

export interface TranscriptionProgress {
  readonly jobId: string;
  readonly phase: TranscriptionJobPhase;
  readonly progress: number;
  readonly message?: string;
  readonly uploadedBytes?: number;
  readonly totalBytes?: number;
  readonly providerJobId?: string;
}

export interface TranscriptionRequest {
  readonly jobId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly file: File | Blob;
  readonly chunks?: readonly TranscriptionUploadChunk[];
  readonly apiKey: string;
  readonly language?: string;
  readonly prompt?: string;
  readonly speakerDiarization?: boolean;
  readonly expectedSpeakers?: number;
}

export interface TranscriptionUploadChunk {
  readonly file: File | Blob;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly transcriptStart: number;
  readonly transcriptEnd: number;
}

export interface TranscriptionProviderOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TranscriptionProgress) => void;
}

export interface TranscriptionProvider {
  readonly capabilities: TranscriptionProviderCapabilities;

  transcribe(
    request: TranscriptionRequest,
    options?: TranscriptionProviderOptions,
  ): Promise<TranscriptDocument>;
}

export type TranscriptionErrorCode =
  | "missing-api-key"
  | "invalid-request"
  | "unsupported-file-type"
  | "file-too-large"
  | "duration-too-long"
  | "audio-extraction-failed"
  | "browser-upload-blocked"
  | "provider-auth-failed"
  | "provider-rate-limited"
  | "provider-job-failed"
  | "network-error"
  | "cancelled"
  | "normalization-failed";

export interface TranscriptionErrorOptions {
  readonly providerId?: TranscriptionProviderId;
  readonly providerJobId?: string;
  readonly technicalDetails?: unknown;
  readonly originalError?: unknown;
}

export class TranscriptionError extends Error {
  readonly code: TranscriptionErrorCode;
  readonly providerId?: TranscriptionProviderId;
  readonly providerJobId?: string;
  readonly technicalDetails?: unknown;
  readonly originalError?: unknown;

  constructor(code: TranscriptionErrorCode, message: string, options: TranscriptionErrorOptions = {}) {
    super(message);
    this.name = "TranscriptionError";
    this.code = code;
    this.providerId = options.providerId;
    this.providerJobId = options.providerJobId;
    this.technicalDetails = options.technicalDetails;
    this.originalError = options.originalError;
  }
}
