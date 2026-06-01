import {
  chatCompletionsUrl,
  createChatCompletionsRequestBody,
  extractChatCompletionAssistantText,
  readChatCompletionJsonResponse,
} from "../ai/chat-completions-request";
import {
  DEFAULT_AI_EDITING_SYSTEM_PROMPT,
  buildAiEditUserContent,
  normalizeAiEditProposal,
  parseAiEditJson,
  resolveAiEditProposalRanges,
} from "./proposal";
import type { AiEditProposalRequest, AiEditProviderOptions, AiEditValidatedProposal } from "./types";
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

  const body = createChatCompletionRequestBody(request);
  let response: Response;
  try {
    response = await fetch(chatCompletionsUrl(request.settings.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: options.signal,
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

  const rawText = extractChatCompletionAssistantText(responseBody, createMissingTextAiEditResponseError);
  const parsed = parseAiEditJson(rawText);
  const proposal = normalizeAiEditProposal(parsed, request.transcript);
  const resolved = resolveAiEditProposalRanges(request.transcript, proposal);

  return {
    proposal,
    ranges: resolved.ranges,
    warnings: resolved.warnings,
    rawText,
  };
}

function createChatCompletionRequestBody(request: AiEditProposalRequest) {
  return createChatCompletionsRequestBody({
    settings: request.settings,
    messages: [
      {
        role: "system",
        content: DEFAULT_AI_EDITING_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: buildAiEditUserContent(request.transcript, request.userPrompt),
      },
    ],
  });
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
