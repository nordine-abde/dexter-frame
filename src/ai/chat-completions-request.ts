import {
  resolveChatCompletionsTokenParameterMode,
  type ChatCompletionsProviderId,
  type ChatCompletionsTokenParameterMode,
} from "./chat-completions-presets";

export interface ChatCompletionResponse {
  readonly choices?: readonly ChatCompletionChoice[];
  readonly error?: {
    readonly message?: string;
  };
}

export interface ChatCompletionChoice {
  readonly message?: {
    readonly content?: unknown;
  };
}

export interface ChatCompletionsRequestSettings {
  readonly providerId?: ChatCompletionsProviderId | string;
  readonly model: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly jsonMode: boolean;
  readonly tokenParameterMode?: ChatCompletionsTokenParameterMode;
}

export interface ChatCompletionsRequestMessage {
  readonly role: "system" | "developer" | "user" | "assistant";
  readonly content: unknown;
}

export interface CreateChatCompletionsRequestBodyInput {
  readonly settings: ChatCompletionsRequestSettings;
  readonly messages: readonly ChatCompletionsRequestMessage[];
}

export function chatCompletionsUrl(baseUrl: string) {
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, "") || "https://api.openai.com/v1";
  return trimmedBaseUrl.endsWith("/chat/completions") ? trimmedBaseUrl : `${trimmedBaseUrl}/chat/completions`;
}

export function createChatCompletionsRequestBody(input: CreateChatCompletionsRequestBodyInput) {
  const tokenParameterMode = resolveChatCompletionsTokenParameterMode(
    input.settings.providerId,
    input.settings.tokenParameterMode,
  );
  const body: Record<string, unknown> = {
    model: input.settings.model.trim(),
    messages: input.messages,
    temperature: input.settings.temperature,
    [tokenParameterMode]: input.settings.maxCompletionTokens,
    stream: false,
  };

  if (input.settings.jsonMode) {
    body.response_format = { type: "json_object" };
  }

  return body;
}

export async function readChatCompletionJsonResponse(
  response: Response,
  createInvalidResponseError: (technicalDetails?: unknown) => Error,
): Promise<ChatCompletionResponse> {
  try {
    return (await response.json()) as ChatCompletionResponse;
  } catch (error) {
    throw createInvalidResponseError(error);
  }
}

export function extractChatCompletionAssistantText(
  response: ChatCompletionResponse,
  createInvalidResponseError: (technicalDetails?: unknown) => Error,
) {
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

  throw createInvalidResponseError(response);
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
