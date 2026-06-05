import type { TranscriptDocument } from "../transcription";
import {
  estimateTranscriptPlanningTokens,
  preflightTranscriptChunking,
} from "../ai/transcript-planning";
import { buildAiEditUserContent, serializeTranscriptForAiEdit } from "./proposal";
import type { AiEditPreflightRequest, AiEditPreflightResult } from "./types";

export function preflightAiEditProposal(request: AiEditPreflightRequest): AiEditPreflightResult {
  return preflightTranscriptChunking({
    transcript: request.transcript,
    userPrompt: request.userPrompt,
    model: request.settings.model,
    maxCompletionTokens: request.settings.maxCompletionTokens,
    chunking: request.chunking,
    emptyChunkId: "ai-edit-empty",
    warningLabel: "AI editing",
    buildUserContent: buildAiEditUserContent,
    estimateTranscriptTokens: estimateAiEditTranscriptTokens,
  }) as AiEditPreflightResult;
}

export function estimateAiEditTokens(text: string, model?: string): number {
  return estimateTranscriptPlanningTokens(text, model);
}

function estimateAiEditTranscriptTokens(transcript: TranscriptDocument, model?: string) {
  return estimateAiEditTokens(JSON.stringify(serializeTranscriptForAiEdit(transcript)), model);
}
