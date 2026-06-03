import type {
  PreparedTranscriptionAudioUpload,
  PrepareTranscriptionAudioUploadInput,
  PrepareTranscriptionAudioUploadOptions,
} from "./audio-preparation";
import type { TranscriptionErrorCode, TranscriptionProgress, TranscriptionProviderId } from "./types";

export const AUDIO_PREPARATION_WORKER_MESSAGE_TYPE = {
  prepare: "prepare",
  cancel: "cancel",
  progress: "progress",
  complete: "complete",
  error: "error",
} as const;

export type AudioPreparationWorkerMessageType =
  (typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE)[keyof typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE];

export type AudioPreparationWorkerPrepareOptions = Pick<
  PrepareTranscriptionAudioUploadOptions,
  "progressStart" | "progressEnd" | "wavChunking"
>;

export interface AudioPreparationWorkerPrepareMessage {
  readonly type: typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.prepare;
  readonly requestId: number;
  readonly input: PrepareTranscriptionAudioUploadInput;
  readonly options?: AudioPreparationWorkerPrepareOptions;
}

export interface AudioPreparationWorkerCancelMessage {
  readonly type: typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.cancel;
  readonly requestId: number;
}

export type AudioPreparationWorkerRequestMessage =
  | AudioPreparationWorkerPrepareMessage
  | AudioPreparationWorkerCancelMessage;

export interface AudioPreparationWorkerProgressMessage {
  readonly type: typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.progress;
  readonly requestId: number;
  readonly progress: TranscriptionProgress;
}

export interface AudioPreparationWorkerCompleteMessage {
  readonly type: typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.complete;
  readonly requestId: number;
  readonly result: PreparedTranscriptionAudioUpload;
}

export interface SerializedAudioPreparationWorkerError {
  readonly name: string;
  readonly message: string;
  readonly code?: TranscriptionErrorCode;
  readonly providerId?: TranscriptionProviderId;
  readonly providerJobId?: string;
  readonly technicalDetails?: unknown;
  readonly originalError?: unknown;
}

export interface AudioPreparationWorkerErrorMessage {
  readonly type: typeof AUDIO_PREPARATION_WORKER_MESSAGE_TYPE.error;
  readonly requestId: number;
  readonly error: SerializedAudioPreparationWorkerError;
}

export type AudioPreparationWorkerResponseMessage =
  | AudioPreparationWorkerProgressMessage
  | AudioPreparationWorkerCompleteMessage
  | AudioPreparationWorkerErrorMessage;
