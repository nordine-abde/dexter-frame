import {
  createProviderCompletionRequest,
  extractChatCompletionAssistantText,
  readChatCompletionJsonResponse,
  type ChatCompletionsRequestMessage,
} from "../ai/chat-completions-request";
import {
  buildAiClipDedupUserContentLocal,
  createAiClipTranscriptSliceLocal,
  findAiClipDedupGroupsLocal,
  normalizeAiClipProposalLocal,
  normalizeAiClipDedupDecisionLocal,
  postProcessAiClipProposalLocal,
  resolveAiClipProposalLocal,
} from "../ai/ai-local-compute-client";
import { estimateAiClipTokens, preflightAiClipProposal } from "./chunking";
import {
  DEFAULT_AI_CLIPPING_DEDUP_SYSTEM_PROMPT,
} from "./dedup";
import {
  DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
  buildAiClipUserContent,
} from "./proposal";
import type {
  AiClipCandidate,
  AiClipCompletionSettings,
  AiClipDedupResult,
  AiClipPreflightResult,
  AiClipProposal,
  AiClipProposalRequest,
  AiClipProviderOptions,
  AiClipRawCompletionText,
  AiClipResolvedCandidate,
  AiClipTranscriptChunkPlan,
  AiClipValidatedProposal,
} from "./types";
import { AiClippingError } from "./types";

export async function createChatCompletionsAiClipProposal(
  request: AiClipProposalRequest,
  options: AiClipProviderOptions = {},
): Promise<AiClipValidatedProposal> {
  const apiKey = request.settings.apiKey.trim();
  const model = request.settings.model.trim();
  const userPrompt = request.userPrompt.trim();

  if (!request.transcript || request.transcript.status !== "completed") {
    throw new AiClippingError("missing_transcript", "A completed transcript is required before AI clipping.");
  }

  if (!apiKey) {
    throw new AiClippingError("missing_api_key", "AI clipping requires an API key.");
  }

  if (!model) {
    throw new AiClippingError("missing_model", "Choose a Chat Completions model before running AI clipping.");
  }

  if (!userPrompt) {
    throw new AiClippingError("missing_prompt", "Write a clipping prompt before running AI clipping.");
  }

  const preflight = options.preflight ?? preflightAiClipProposal(request);
  if (preflight.requiresChunking) {
    if (!preflight.chunkingEnabled) {
      throw new AiClippingError(
        "context_budget_exceeded",
        "AI clipping transcript exceeds the estimated context budget and chunking is disabled.",
        preflight,
      );
    }

    if (preflight.chunks.length === 0) {
      throw new AiClippingError(
        "context_budget_exceeded",
        "AI clipping transcript exceeds the estimated context budget and could not be chunked safely.",
        preflight,
      );
    }

    return createChunkedChatCompletionsAiClipProposal(request, apiKey, preflight, options);
  }

  const rawText = await fetchChatCompletionText(
    request.settings,
    apiKey,
    [
      {
        role: "system",
        content: DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: buildAiClipUserContent(request.transcript, userPrompt),
      },
    ],
    options.signal,
  );
  const processed = await postProcessAiClipProposalLocal(rawText, request.transcript, { signal: options.signal });

  return {
    proposal: processed.proposal,
    clips: processed.clips,
    warnings: [...preflight.warnings, ...processed.warnings],
    rawText,
    mode: "single-shot",
    preflight,
    rawTexts: [{ kind: "generation", text: rawText }],
  };
}

async function createChunkedChatCompletionsAiClipProposal(
  request: AiClipProposalRequest,
  apiKey: string,
  preflight: AiClipPreflightResult,
  options: AiClipProviderOptions,
): Promise<AiClipValidatedProposal> {
  const rawTexts: AiClipRawCompletionText[] = [];
  const proposalWarnings = [...preflight.warnings];
  const candidates: AiClipCandidate[] = [];
  const usedCandidateIds = new Set<string>();
  let candidateOrder = 0;

  for (const chunk of preflight.chunks) {
    const chunkTranscript = await createAiClipTranscriptSliceLocal(request.transcript, chunk, { signal: options.signal });
    const rawText = await fetchChatCompletionText(
      request.settings,
      apiKey,
      [
        {
          role: "system",
          content: DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: buildAiClipUserContent(chunkTranscript, request.userPrompt, { chunk }),
        },
      ],
      options.signal,
    );
    rawTexts.push({ kind: "generation", chunkId: chunk.id, text: rawText });

    let chunkProposal: AiClipProposal;
    try {
      chunkProposal = await normalizeAiClipProposalLocal(rawText, request.transcript, { signal: options.signal });
    } catch (error) {
      if (error instanceof AiClippingError && error.code === "empty_proposal") {
        proposalWarnings.push(`AI clipping ${chunk.id} returned no usable candidates.`);
        continue;
      }

      throw error;
    }

    for (const warning of chunkProposal.warnings ?? []) {
      proposalWarnings.push(`${chunk.id}: ${warning}`);
    }

    for (const candidate of chunkProposal.clips) {
      candidates.push(namespaceChunkCandidate(candidate, chunk, candidateOrder, usedCandidateIds));
      candidateOrder += 1;
    }
  }

  if (candidates.length === 0) {
    throw new AiClippingError("empty_proposal", "AI clipping chunks did not return any usable clip candidates.");
  }

  const combinedProposal: AiClipProposal = {
    transcriptId: request.transcript.id,
    sourceAssetId: request.transcript.sourceAssetId,
    clips: candidates,
    warnings: proposalWarnings,
  };
  const resolved = await resolveAiClipProposalLocal(combinedProposal, request.transcript, {
    signal: options.signal,
  });
  let finalProposal: AiClipProposal = combinedProposal;
  let finalClips = resolved.clips;
  let finalWarnings = [...resolved.warnings];
  let dedup: AiClipDedupResult | undefined;

  if (request.chunking?.dedup === true) {
    const dedupResult = await deduplicateChunkedCandidates({
      request,
      apiKey,
      preflight,
      proposal: finalProposal,
      clips: finalClips,
      rawTexts,
      signal: options.signal,
    });
    finalProposal = dedupResult.proposal;
    finalClips = dedupResult.clips;
    dedup = dedupResult.dedup;
    finalWarnings = [...finalWarnings, ...dedupResult.dedup.warnings];
  } else if (preflight.canDedup) {
    finalWarnings.push(
      "AI clipping used chunking without deduplication; adjacent chunk overlap can produce duplicate candidates.",
    );
  }

  finalProposal = {
    ...finalProposal,
    warnings: finalWarnings,
  };

  return {
    proposal: finalProposal,
    clips: finalClips,
    warnings: finalWarnings,
    rawText: combineRawCompletionTexts(rawTexts),
    mode: "chunked",
    preflight,
    rawTexts,
    dedup,
  };
}

async function deduplicateChunkedCandidates(input: {
  readonly request: AiClipProposalRequest;
  readonly apiKey: string;
  readonly preflight: AiClipPreflightResult;
  readonly proposal: AiClipProposal;
  readonly clips: readonly AiClipResolvedCandidate[];
  readonly rawTexts: AiClipRawCompletionText[];
  readonly signal?: AbortSignal;
}): Promise<{
  readonly proposal: AiClipProposal;
  readonly clips: readonly AiClipResolvedCandidate[];
  readonly dedup: AiClipDedupResult;
}> {
  const groups = await findAiClipDedupGroupsLocal(input.clips, {
    overlapRatio: input.request.chunking?.dedupOverlapRatio,
    overlapSeconds: input.request.chunking?.dedupOverlapSeconds,
    signal: input.signal,
  });

  if (groups.length === 0) {
    return {
      proposal: input.proposal,
      clips: input.clips,
      dedup: {
        attempted: false,
        succeeded: true,
        groups,
        keepCandidateIds: input.clips.map((clip) => clip.id),
        dropCandidateIds: [],
        warnings: [],
      },
    };
  }

  const userContent = await buildAiClipDedupUserContentLocal(input.clips, groups, { signal: input.signal });
  const estimatedDedupInputTokens =
    estimateAiClipTokens(DEFAULT_AI_CLIPPING_DEDUP_SYSTEM_PROMPT) + estimateAiClipTokens(userContent);
  if (estimatedDedupInputTokens > input.preflight.budget.availableInputTokens) {
    return createDedupFallback(input.proposal, input.clips, groups, [
      "AI clipping dedup was skipped because the compact dedup payload exceeded the estimated context budget.",
    ]);
  }

  try {
    const rawText = await fetchChatCompletionText(
      input.request.settings,
      input.apiKey,
      [
        {
          role: "system",
          content: DEFAULT_AI_CLIPPING_DEDUP_SYSTEM_PROMPT,
        },
        {
          role: "user",
          content: userContent,
        },
      ],
      input.signal,
    );
    input.rawTexts.push({ kind: "dedup", text: rawText });

    const decision = await normalizeAiClipDedupDecisionLocal(rawText, groups, { signal: input.signal });
    if (!decision) {
      return createDedupFallback(input.proposal, input.clips, groups, [
        "AI clipping dedup response was invalid; kept all chunk candidates.",
      ]);
    }

    const dropCandidateIds = new Set(decision.dropCandidateIds);
    const clips = input.clips.filter((clip) => !dropCandidateIds.has(clip.id));
    const proposal = {
      ...input.proposal,
      clips: input.proposal.clips.filter((clip) => !dropCandidateIds.has(clip.id)),
    };

    return {
      proposal,
      clips,
      dedup: {
        attempted: true,
        succeeded: true,
        groups,
        keepCandidateIds: clips.map((clip) => clip.id),
        dropCandidateIds: decision.dropCandidateIds,
        warnings: decision.warnings,
      },
    };
  } catch (error) {
    if (error instanceof AiClippingError && error.code === "cancelled") {
      throw error;
    }

    return createDedupFallback(input.proposal, input.clips, groups, [
      "AI clipping dedup failed; kept all chunk candidates.",
    ]);
  }
}

function createDedupFallback(
  proposal: AiClipProposal,
  clips: readonly AiClipResolvedCandidate[],
  groups: readonly AiClipDedupResult["groups"][number][],
  warnings: readonly string[],
) {
  return {
    proposal,
    clips,
    dedup: {
      attempted: true,
      succeeded: false,
      groups,
      keepCandidateIds: clips.map((clip) => clip.id),
      dropCandidateIds: [],
      warnings,
    },
  };
}

async function fetchChatCompletionText(
  settings: AiClipCompletionSettings,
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
    throw new AiClippingError(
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
      throw new AiClippingError("cancelled", "AI clipping cancelled.", error);
    }

    throw new AiClippingError("network_error", "AI clipping request failed before the provider responded.", error);
  }

  const responseBody = await readChatCompletionJsonResponse(response, createNonJsonAiClipResponseError);
  if (!response.ok) {
    const providerMessage = responseBody.error?.message?.trim();
    throw new AiClippingError(
      "provider_error",
      providerMessage || `AI clipping provider returned ${response.status}.`,
      responseBody,
    );
  }

  return extractChatCompletionAssistantText(responseBody, createMissingTextAiClipResponseError);
}

function namespaceChunkCandidate(
  candidate: AiClipCandidate,
  chunk: AiClipTranscriptChunkPlan,
  order: number,
  usedCandidateIds: Set<string>,
): AiClipCandidate {
  const originalCandidateId = candidate.id;
  const baseId = sanitizeCandidateId(`${chunk.id}-${originalCandidateId || `clip-${order + 1}`}`);
  const id = uniqueCandidateId(baseId, usedCandidateIds);

  return {
    ...candidate,
    id,
    origin: {
      mode: "chunked",
      chunkId: chunk.id,
      chunkIndex: chunk.index,
      chunkStart: chunk.start,
      chunkEnd: chunk.end,
      order,
      originalCandidateId,
    },
  };
}

function uniqueCandidateId(baseId: string, usedCandidateIds: Set<string>) {
  let id = baseId || "clip";
  let suffix = 2;

  while (usedCandidateIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }

  usedCandidateIds.add(id);
  return id;
}

function sanitizeCandidateId(value: string) {
  return (
    value
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 96) || "clip"
  );
}

function combineRawCompletionTexts(rawTexts: readonly AiClipRawCompletionText[]) {
  return rawTexts
    .map((item) => {
      const label = item.chunkId ? `${item.kind}:${item.chunkId}` : item.kind;
      return `[${label}]\n${item.text}`;
    })
    .join("\n\n");
}

function createNonJsonAiClipResponseError(technicalDetails?: unknown) {
  return new AiClippingError("invalid_response", "AI clipping provider returned a non-JSON response.", technicalDetails);
}

function createMissingTextAiClipResponseError(technicalDetails?: unknown) {
  return new AiClippingError(
    "invalid_response",
    "AI clipping provider response did not contain assistant text.",
    technicalDetails,
  );
}
