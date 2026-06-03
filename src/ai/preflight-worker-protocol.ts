import type { AiClipPreflightRequest, AiClipPreflightResult } from "../ai-clipping/types";
import type { AiEditPreflightRequest, AiEditPreflightResult } from "../ai-editing/types";

export type AiPreflightJobType = "clip" | "edit";

export interface AiPreflightRequestByJobType {
  readonly clip: AiClipPreflightRequest;
  readonly edit: AiEditPreflightRequest;
}

export interface AiPreflightResultByJobType {
  readonly clip: AiClipPreflightResult;
  readonly edit: AiEditPreflightResult;
}

export type AiPreflightRequestFor<TJobType extends AiPreflightJobType> = AiPreflightRequestByJobType[TJobType];
export type AiPreflightResultFor<TJobType extends AiPreflightJobType> = AiPreflightResultByJobType[TJobType];

export interface AiPreflightProgress {
  readonly phase: "queued" | "running" | "complete" | "fallback" | "cancelled";
  readonly fraction: number;
  readonly message: string;
}

interface AiPreflightWorkerRequestMessageBase<TJobType extends AiPreflightJobType> {
  readonly kind: "preflight/request";
  readonly id: number;
  readonly jobType: TJobType;
  readonly request: AiPreflightRequestFor<TJobType>;
}

export type AiPreflightWorkerRequestMessage =
  | AiPreflightWorkerRequestMessageBase<"clip">
  | AiPreflightWorkerRequestMessageBase<"edit">;

export interface AiPreflightWorkerCancelMessage {
  readonly kind: "preflight/cancel";
  readonly id: number;
}

export type AiPreflightWorkerInboundMessage = AiPreflightWorkerRequestMessage | AiPreflightWorkerCancelMessage;

export interface LegacyAiClipPreflightWorkerRequestMessage {
  readonly id: number;
  readonly request: AiClipPreflightRequest;
}

export interface LegacyAiClipPreflightWorkerResponseMessage {
  readonly id: number;
  readonly result?: AiClipPreflightResult;
  readonly error?: AiPreflightWorkerSerializedError;
}

interface AiPreflightWorkerProgressMessageBase<TJobType extends AiPreflightJobType> {
  readonly kind: "preflight/progress";
  readonly id: number;
  readonly jobType: TJobType;
  readonly progress: AiPreflightProgress;
}

interface AiPreflightWorkerResultMessageBase<TJobType extends AiPreflightJobType> {
  readonly kind: "preflight/result";
  readonly id: number;
  readonly jobType: TJobType;
  readonly result: AiPreflightResultFor<TJobType>;
}

interface AiPreflightWorkerErrorMessageBase<TJobType extends AiPreflightJobType> {
  readonly kind: "preflight/error";
  readonly id: number;
  readonly jobType: TJobType;
  readonly error: AiPreflightWorkerSerializedError;
}

export type AiPreflightWorkerProgressMessage =
  | AiPreflightWorkerProgressMessageBase<"clip">
  | AiPreflightWorkerProgressMessageBase<"edit">;

export type AiPreflightWorkerResultMessage =
  | AiPreflightWorkerResultMessageBase<"clip">
  | AiPreflightWorkerResultMessageBase<"edit">;

export type AiPreflightWorkerErrorMessage =
  | AiPreflightWorkerErrorMessageBase<"clip">
  | AiPreflightWorkerErrorMessageBase<"edit">;

export interface AiPreflightWorkerCancelledMessage {
  readonly kind: "preflight/cancelled";
  readonly id: number;
}

export type AiPreflightWorkerOutboundMessage =
  | AiPreflightWorkerProgressMessage
  | AiPreflightWorkerResultMessage
  | AiPreflightWorkerErrorMessage
  | AiPreflightWorkerCancelledMessage;

export interface AiPreflightWorkerSerializedError {
  readonly name: string;
  readonly message: string;
}
