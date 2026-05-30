import {
  DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
  buildAiClipUserContent,
  normalizeAiClipProposal,
  parseAiClipJson,
  resolveAiClipProposalClips,
} from "./proposal";
import type { AiClipProposalRequest, AiClipProviderOptions, AiClipValidatedProposal } from "./types";
import { AiClippingError } from "./types";

interface ChatCompletionResponse {
  readonly choices?: readonly ChatCompletionChoice[];
  readonly error?: {
    readonly message?: string;
  };
}

interface ChatCompletionChoice {
  readonly message?: {
    readonly content?: unknown;
  };
}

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

  const responseBody = await readJsonResponse(response);
  if (!response.ok) {
    const providerMessage = responseBody.error?.message?.trim();
    throw new AiClippingError(
      "provider_error",
      providerMessage || `AI clipping provider returned ${response.status}.`,
      responseBody,
    );
  }

  const rawText = extractAssistantText(responseBody);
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
  const body: Record<string, unknown> = {
    model: request.settings.model.trim(),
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
    temperature: request.settings.temperature,
    max_completion_tokens: request.settings.maxCompletionTokens,
    stream: false,
  };

  if (request.settings.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  return body;
}

function chatCompletionsUrl(baseUrl: string) {
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, "") || "https://api.openai.com/v1";
  return trimmedBaseUrl.endsWith("/chat/completions") ? trimmedBaseUrl : `${trimmedBaseUrl}/chat/completions`;
}

async function readJsonResponse(response: Response): Promise<ChatCompletionResponse> {
  try {
    return (await response.json()) as ChatCompletionResponse;
  } catch (error) {
    throw new AiClippingError("invalid_response", "AI clipping provider returned a non-JSON response.", error);
  }
}

function extractAssistantText(response: ChatCompletionResponse) {
  const content = response.choices?.[0]?.message?.content;
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    const text = content.map(extractContentPartText).join("").trim();
    if (text) {
      return text;
    }
  }

  throw new AiClippingError("invalid_response", "AI clipping provider response did not contain assistant text.", response);
}

function extractContentPartText(part: unknown) {
  if (typeof part === "string") {
    return part;
  }

  if (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string") {
    return part.text;
  }

  return "";
}
