import type { TranscriptDocument } from "../transcription";
import type { FindAiClipDedupGroupsOptions } from "../ai-clipping/dedup";
import type {
  AiClipDedupGroup,
  AiClipProposal,
  AiClipResolvedCandidate,
  AiClipTranscriptChunkPlan,
} from "../ai-clipping/types";
import type { AiClipDedupDecision } from "../ai-clipping/dedup";
import type { AiEditProposal, AiEditResolvedRange, AiEditTranscriptChunkPlan } from "../ai-editing/types";

export type AiLocalComputeRequest =
  | AiClipTranscriptSliceComputeRequest
  | AiEditTranscriptSliceComputeRequest
  | AiClipProposalNormalizeComputeRequest
  | AiClipProposalResolveComputeRequest
  | AiClipProposalPostProcessComputeRequest
  | AiClipDedupGroupsComputeRequest
  | AiClipDedupUserContentComputeRequest
  | AiClipDedupDecisionComputeRequest
  | AiEditProposalNormalizeComputeRequest
  | AiEditProposalResolveComputeRequest
  | AiEditProposalPostProcessComputeRequest;

export interface AiClipTranscriptSliceComputeRequest {
  readonly kind: "ai-clip-transcript-slice";
  readonly transcript: TranscriptDocument;
  readonly chunk: Pick<AiClipTranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">;
}

export interface AiEditTranscriptSliceComputeRequest {
  readonly kind: "ai-edit-transcript-slice";
  readonly transcript: TranscriptDocument;
  readonly chunk: Pick<AiEditTranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">;
}

export interface AiClipProposalPostProcessComputeRequest {
  readonly kind: "ai-clip-proposal-postprocess";
  readonly rawText: string;
  readonly transcript: TranscriptDocument;
}

export interface AiClipProposalNormalizeComputeRequest {
  readonly kind: "ai-clip-proposal-normalize";
  readonly rawText: string;
  readonly transcript: TranscriptDocument;
}

export interface AiClipProposalResolveComputeRequest {
  readonly kind: "ai-clip-proposal-resolve";
  readonly proposal: AiClipProposal;
  readonly transcript: TranscriptDocument;
}

export interface AiClipDedupGroupsComputeRequest {
  readonly kind: "ai-clip-dedup-groups";
  readonly candidates: readonly AiClipResolvedCandidate[];
  readonly options?: FindAiClipDedupGroupsOptions;
}

export interface AiClipDedupUserContentComputeRequest {
  readonly kind: "ai-clip-dedup-user-content";
  readonly candidates: readonly AiClipResolvedCandidate[];
  readonly groups: readonly AiClipDedupGroup[];
}

export interface AiClipDedupDecisionComputeRequest {
  readonly kind: "ai-clip-dedup-decision";
  readonly rawText: string;
  readonly groups: readonly AiClipDedupGroup[];
}

export interface AiEditProposalPostProcessComputeRequest {
  readonly kind: "ai-edit-proposal-postprocess";
  readonly rawText: string;
  readonly transcript: TranscriptDocument;
}

export interface AiEditProposalNormalizeComputeRequest {
  readonly kind: "ai-edit-proposal-normalize";
  readonly rawText: string;
  readonly transcript: TranscriptDocument;
}

export interface AiEditProposalResolveComputeRequest {
  readonly kind: "ai-edit-proposal-resolve";
  readonly proposal: AiEditProposal;
  readonly transcript: TranscriptDocument;
}

export interface AiLocalComputeResultByKind {
  readonly "ai-clip-transcript-slice": TranscriptDocument;
  readonly "ai-edit-transcript-slice": TranscriptDocument;
  readonly "ai-clip-proposal-normalize": AiClipProposal;
  readonly "ai-clip-proposal-resolve": AiClipProposalPostProcessResult;
  readonly "ai-clip-proposal-postprocess": AiClipProposalPostProcessResult;
  readonly "ai-clip-dedup-groups": readonly AiClipDedupGroup[];
  readonly "ai-clip-dedup-user-content": string;
  readonly "ai-clip-dedup-decision": AiClipDedupDecision | null;
  readonly "ai-edit-proposal-normalize": AiEditProposal;
  readonly "ai-edit-proposal-resolve": AiEditProposalPostProcessResult;
  readonly "ai-edit-proposal-postprocess": AiEditProposalPostProcessResult;
}

export type AiLocalComputeResult<TRequest extends AiLocalComputeRequest> =
  AiLocalComputeResultByKind[TRequest["kind"]];

export interface AiClipProposalPostProcessResult {
  readonly proposal: AiClipProposal;
  readonly clips: readonly AiClipResolvedCandidate[];
  readonly warnings: readonly string[];
}

export interface AiEditProposalPostProcessResult {
  readonly proposal: AiEditProposal;
  readonly ranges: readonly AiEditResolvedRange[];
  readonly warnings: readonly string[];
}

export type AiLocalComputeWorkerRequestMessage =
  | {
      readonly type: "request";
      readonly id: number;
      readonly request: AiLocalComputeRequest;
    }
  | {
      readonly type: "cancel";
      readonly id: number;
    };

export interface AiLocalComputeWorkerResponseMessage {
  readonly id: number;
  readonly result?: AiLocalComputeResultByKind[AiLocalComputeRequest["kind"]];
  readonly error?: AiLocalComputeSerializedError;
}

export interface AiLocalComputeSerializedError {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
}
