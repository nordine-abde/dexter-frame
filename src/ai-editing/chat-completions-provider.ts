import {
  DEFAULT_AI_EDITING_SYSTEM_PROMPT,
  buildAiEditUserContent,
  normalizeAiEditProposal,
  parseAiEditJson,
  resolveAiEditProposalRanges,
} from "./proposal";
import type { AiEditProposalRequest, AiEditProviderOptions, AiEditValidatedProposal } from "./types";
import { AiEditingError } from "./types";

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

  const responseBody = await readJsonResponse(response);
  if (!response.ok) {
    const providerMessage = responseBody.error?.message?.trim();
    throw new AiEditingError(
      "provider_error",
      providerMessage || `AI edit provider returned ${response.status}.`,
      responseBody,
    );
  }

  const rawText = extractAssistantText(responseBody);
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
  const body: Record<string, unknown> = {
    model: request.settings.model.trim(),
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
    throw new AiEditingError("invalid_response", "AI edit provider returned a non-JSON response.", error);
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

  throw new AiEditingError("invalid_response", "AI edit provider response did not contain assistant text.", response);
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
