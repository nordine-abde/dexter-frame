import type {
  TranscriptionProgress,
  TranscriptionProviderId,
  TranscriptionRequest,
  TranscriptDocument,
} from "./types";

export const TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE = {
  transcribe: "transcription-provider/transcribe",
  cancel: "transcription-provider/cancel",
  progress: "transcription-provider/progress",
  complete: "transcription-provider/complete",
  error: "transcription-provider/error",
} as const;

export interface TranscriptionProviderWorkerTranscribeMessage {
  readonly type: typeof TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.transcribe;
  readonly requestId: number;
  readonly providerId: TranscriptionProviderId;
  readonly request: TranscriptionRequest;
}

export interface TranscriptionProviderWorkerCancelMessage {
  readonly type: typeof TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.cancel;
  readonly requestId: number;
}

export type TranscriptionProviderWorkerRequestMessage =
  | TranscriptionProviderWorkerTranscribeMessage
  | TranscriptionProviderWorkerCancelMessage;

export interface TranscriptionProviderWorkerProgressMessage {
  readonly type: typeof TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.progress;
  readonly requestId: number;
  readonly progress: TranscriptionProgress;
}

export interface TranscriptionProviderWorkerCompleteMessage {
  readonly type: typeof TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.complete;
  readonly requestId: number;
  readonly transcript: TranscriptDocument;
}

export interface SerializedTranscriptionProviderWorkerError {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
  readonly providerId?: TranscriptionProviderId;
  readonly providerJobId?: string;
  readonly technicalDetails?: unknown;
}

export interface TranscriptionProviderWorkerErrorMessage {
  readonly type: typeof TRANSCRIPTION_PROVIDER_WORKER_MESSAGE_TYPE.error;
  readonly requestId: number;
  readonly error: SerializedTranscriptionProviderWorkerError;
}

export type TranscriptionProviderWorkerResponseMessage =
  | TranscriptionProviderWorkerProgressMessage
  | TranscriptionProviderWorkerCompleteMessage
  | TranscriptionProviderWorkerErrorMessage;
