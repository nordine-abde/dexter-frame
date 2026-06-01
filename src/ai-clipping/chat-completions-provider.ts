import {
  chatCompletionsUrl,
  createChatCompletionsRequestBody,
  extractChatCompletionAssistantText,
  readChatCompletionJsonResponse,
} from "../ai/chat-completions-request";
import {
  DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
  buildAiClipUserContent,
  normalizeAiClipProposal,
  parseAiClipJson,
  resolveAiClipProposalClips,
} from "./proposal";
import type { AiClipProposalRequest, AiClipProviderOptions, AiClipValidatedProposal } from "./types";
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

  const rawText = extractChatCompletionAssistantText(responseBody, createMissingTextAiClipResponseError);
  const parsed = parseAiClipJson(rawText);
  const proposal = normalizeAiClipProposal(parsed, request.transcript);
  const resolved = resolveAiClipProposalClips(request.transcript, proposal);

  return {
    proposal,
    clips: resolved.clips,
    warnings: resolved.warnings,
    rawText,
  };
}

function createChatCompletionRequestBody(request: AiClipProposalRequest) {
  return createChatCompletionsRequestBody({
    settings: request.settings,
    messages: [
      {
        role: "system",
        content: DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content: buildAiClipUserContent(request.transcript, request.userPrompt),
      },
    ],
  });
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
