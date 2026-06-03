import {
  createProviderCompletionRequest,
  extractChatCompletionAssistantText,
  readChatCompletionJsonResponse,
  type ChatCompletionsRequestMessage,
} from "../ai/chat-completions-request";
import {
  createAiEditTranscriptSliceLocal,
  normalizeAiEditProposalLocal,
  postProcessAiEditProposalLocal,
  resolveAiEditProposalLocal,
} from "../ai/ai-local-compute-client";
import { preflightAiEditProposal } from "./chunking";
import {
  DEFAULT_AI_EDITING_SYSTEM_PROMPT,
  buildAiEditUserContent,
} from "./proposal";
import type {
  AiEditCompletionSettings,
  AiEditKeepRange,
  AiEditPreflightResult,
  AiEditProposal,
  AiEditProposalRequest,
  AiEditProviderOptions,
  AiEditRawCompletionText,
  AiEditRejectedRange,
  AiEditValidatedProposal,
} from "./types";
import { AiEditingError } from "./types";

export async function createChatCompletionsAiEditProposal(
  request: AiEditProposalRequest,
  options: AiEditProviderOptions = {},
): Promise<AiEditValidatedProposal> {
  const apiKey = request.settings.apiKey.trim();
  const model = request.settings.model.trim();
  const userPrompt = request.userPrompt.trim();

  if (!request.transcript || request.transcript.status !== "completed") {
    throw new AiEditingError("missing_transcript", "A completed transcript is required before AI editing.");
  }

  if (!apiKey) {
    throw new AiEditingError("missing_api_key", "AI editing requires an API key.");
  }

  if (!model) {
    throw new AiEditingError("missing_model", "Choose a Chat Completions model before running AI editing.");
  }

  if (!userPrompt) {
    throw new AiEditingError("missing_prompt", "Write an edit prompt before running AI editing.");
  }

  const preflight = preflightAiEditProposal(request);
  if (preflight.requiresChunking) {
    if (!preflight.chunkingEnabled) {
      throw new AiEditingError(
        "context_budget_exceeded",
        "AI editing transcript exceeds the estimated context budget and chunking is disabled.",
        preflight,
      );
    }

    if (preflight.chunks.length === 0) {
      throw new AiEditingError(
        "context_budget_exceeded",
        "AI editing transcript exceeds the estimated context budget and could not be chunked safely.",
        preflight,
      );
    }

    return createChunkedChatCompletionsAiEditProposal(request, apiKey, preflight, options);
  }

  const rawText = await fetchChatCompletionText(
    request.settings,
    apiKey,
    [
      {
        role: "system",
        content: DEFAULT_AI_EDITING_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: buildAiEditUserContent(request.transcript, userPrompt),
      },
    ],
    options.signal,
  );
  const processed = await postProcessAiEditProposalLocal(rawText, request.transcript, { signal: options.signal });

  return {
    proposal: processed.proposal,
    ranges: processed.ranges,
    warnings: [...preflight.warnings, ...processed.warnings],
    rawText,
    mode: "single-shot",
    preflight,
    rawTexts: [{ kind: "generation", text: rawText }],
  };
}

async function createChunkedChatCompletionsAiEditProposal(
  request: AiEditProposalRequest,
  apiKey: string,
  preflight: AiEditPreflightResult,
  options: AiEditProviderOptions,
): Promise<AiEditValidatedProposal> {
  const rawTexts: AiEditRawCompletionText[] = [];
  const proposalWarnings = [
    ...preflight.warnings,
    `AI editing split the transcript into ${preflight.chunks.length} chunks; overlapping keep ranges were merged after validation.`,
  ];
  const keepRanges: AiEditKeepRange[] = [];
  const rejectedRanges: AiEditRejectedRange[] = [];

  for (const chunk of preflight.chunks) {
    const chunkTranscript = await createAiEditTranscriptSliceLocal(request.transcript, chunk, { signal: options.signal });
    const rawText = await fetchChatCompletionText(
      request.settings,
      apiKey,
      [
        {
          role: "system",
          content: DEFAULT_AI_EDITING_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: buildAiEditUserContent(chunkTranscript, request.userPrompt, { chunk }),
        },
      ],
      options.signal,
    );
    rawTexts.push({ kind: "generation", chunkId: chunk.id, text: rawText });

    let chunkProposal: AiEditProposal;
    try {
      chunkProposal = await normalizeAiEditProposalLocal(rawText, request.transcript, { signal: options.signal });
    } catch (error) {
      if (error instanceof AiEditingError && error.code === "empty_proposal") {
        proposalWarnings.push(`AI editing ${chunk.id} returned no usable keep ranges.`);
        continue;
      }

      throw error;
    }

    for (const warning of chunkProposal.warnings ?? []) {
      proposalWarnings.push(`${chunk.id}: ${warning}`);
    }

    keepRanges.push(...chunkProposal.keepRanges);
    rejectedRanges.push(...(chunkProposal.rejectedRanges ?? []));
  }

  if (keepRanges.length === 0) {
    throw new AiEditingError("empty_proposal", "AI editing chunks did not return any usable keep ranges.");
  }

  const combinedProposal: AiEditProposal = {
    transcriptId: request.transcript.id,
    sourceAssetId: request.transcript.sourceAssetId,
    title: "Chunked AI edit proposal",
    summary: `Generated from ${preflight.chunks.length} transcript chunks.`,
    keepRanges,
    rejectedRanges: rejectedRanges.length > 0 ? rejectedRanges : undefined,
    warnings: proposalWarnings,
  };
  const resolved = await resolveAiEditProposalLocal(combinedProposal, request.transcript, { signal: options.signal });
  const finalProposal = {
    ...combinedProposal,
    warnings: resolved.warnings,
  };

  return {
    proposal: finalProposal,
    ranges: resolved.ranges,
    warnings: resolved.warnings,
    rawText: combineRawCompletionTexts(rawTexts),
    mode: "chunked",
    preflight,
    rawTexts,
  };
}

async function fetchChatCompletionText(
  settings: AiEditCompletionSettings,
  apiKey: string,
  messages: readonly ChatCompletionsRequestMessage[],
  signal?: AbortSignal,
) {
  let providerRequest: ReturnType<typeof createProviderCompletionRequest>;
  try {
    providerRequest = createProviderCompletionRequest({
      apiKey,
      baseUrl: settings.baseUrl,
      settings,
      messages,
    });
  } catch (error) {
    throw new AiEditingError(
      "provider_error",
      error instanceof Error ? error.message : "Unsupported AI provider API kind.",
      error,
    );
  }

  let response: Response;
  try {
    response = await fetch(providerRequest.url, {
      method: "POST",
      headers: providerRequest.headers,
      body: JSON.stringify(providerRequest.body),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new AiEditingError("cancelled", "AI edit cancelled.", error);
    }

    throw new AiEditingError("network_error", "AI edit request failed before the provider responded.", error);
  }

  const responseBody = await readChatCompletionJsonResponse(response, createNonJsonAiEditResponseError);
  if (!response.ok) {
    const providerMessage = responseBody.error?.message?.trim();
    throw new AiEditingError(
      "provider_error",
      providerMessage || `AI edit provider returned ${response.status}.`,
      responseBody,
    );
  }

  return extractChatCompletionAssistantText(responseBody, createMissingTextAiEditResponseError);
}

function combineRawCompletionTexts(rawTexts: readonly AiEditRawCompletionText[]) {
  return rawTexts
    .map((item) => {
      const label = item.chunkId ? `${item.kind}:${item.chunkId}` : item.kind;
      return `[${label}]\n${item.text}`;
    })
    .join("\n\n");
}

function createNonJsonAiEditResponseError(technicalDetails?: unknown) {
  return new AiEditingError("invalid_response", "AI edit provider returned a non-JSON response.", technicalDetails);
}

function createMissingTextAiEditResponseError(technicalDetails?: unknown) {
  return new AiEditingError(
    "invalid_response",
    "AI edit provider response did not contain assistant text.",
    technicalDetails,
  );
}
