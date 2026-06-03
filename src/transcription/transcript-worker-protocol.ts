import type { CaptionCue, EditorProject } from "../engine/types";
import type { TranscriptCloneTarget } from "./transcript-cache-store";
import type { TranscriptImportInput } from "./transcript-import";
import type { TranscriptDocument } from "./types";

export const TRANSCRIPT_WORKER_MESSAGE_TYPE = {
  importTranscript: "import-transcript",
  normalizeTranscript: "normalize-transcript",
  cloneCachedTranscript: "clone-cached-transcript",
  createSourceCaptionCues: "create-source-caption-cues",
  createTimelineCaptionCues: "create-timeline-caption-cues",
  cancel: "cancel",
  progress: "progress",
  complete: "complete",
  error: "error",
} as const;

export type TranscriptWorkerOperation =
  | typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript
  | typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript
  | typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript
  | typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues
  | typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues;

export type TranscriptWorkerProgressPhase =
  | "queued"
  | "parsing"
  | "normalizing"
  | "cloning"
  | "captions"
  | "completed"
  | "cancelled"
  | "failed";

export interface TranscriptWorkerProgress {
  readonly operation: TranscriptWorkerOperation;
  readonly phase: TranscriptWorkerProgressPhase;
  readonly progress: number;
  readonly message?: string;
}

export interface TranscriptWorkerTaskOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TranscriptWorkerProgress) => void;
}

export interface TranscriptWorkerImportTranscriptMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.importTranscript;
  readonly requestId: number;
  readonly input: TranscriptImportInput;
}

export interface TranscriptWorkerNormalizeTranscriptMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.normalizeTranscript;
  readonly requestId: number;
  readonly transcript: TranscriptDocument;
}

export interface TranscriptWorkerCloneCachedTranscriptMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cloneCachedTranscript;
  readonly requestId: number;
  readonly transcript: TranscriptDocument;
  readonly target: TranscriptCloneTarget;
}

export interface TranscriptWorkerCreateSourceCaptionCuesMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.createSourceCaptionCues;
  readonly requestId: number;
  readonly transcript: TranscriptDocument;
}

export interface TranscriptWorkerCreateTimelineCaptionCuesInput {
  readonly project: EditorProject;
  readonly transcript?: TranscriptDocument;
  readonly transcriptId?: string;
}

export interface TranscriptWorkerCreateTimelineCaptionCuesMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.createTimelineCaptionCues;
  readonly requestId: number;
  readonly input: TranscriptWorkerCreateTimelineCaptionCuesInput;
}

export interface TranscriptWorkerCancelMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.cancel;
  readonly requestId: number;
}

export type TranscriptWorkerRequestMessage =
  | TranscriptWorkerImportTranscriptMessage
  | TranscriptWorkerNormalizeTranscriptMessage
  | TranscriptWorkerCloneCachedTranscriptMessage
  | TranscriptWorkerCreateSourceCaptionCuesMessage
  | TranscriptWorkerCreateTimelineCaptionCuesMessage
  | TranscriptWorkerCancelMessage;

export type TranscriptWorkerCompleteResult =
  | TranscriptDocument
  | readonly CaptionCue[];

export interface TranscriptWorkerProgressMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.progress;
  readonly requestId: number;
  readonly progress: TranscriptWorkerProgress;
}

export interface TranscriptWorkerCompleteMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.complete;
  readonly requestId: number;
  readonly result: TranscriptWorkerCompleteResult;
}

export interface SerializedTranscriptWorkerError {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
  readonly technicalDetails?: unknown;
}

export interface TranscriptWorkerErrorMessage {
  readonly type: typeof TRANSCRIPT_WORKER_MESSAGE_TYPE.error;
  readonly requestId: number;
  readonly error: SerializedTranscriptWorkerError;
}

export type TranscriptWorkerResponseMessage =
  | TranscriptWorkerProgressMessage
  | TranscriptWorkerCompleteMessage
  | TranscriptWorkerErrorMessage;
