import {
  getChatCompletionsProviderPreset,
  resolveChatCompletionsTokenParameterMode,
  type AiProviderApiKind,
  type ChatCompletionsProviderId,
  type ChatCompletionsTokenParameterMode,
} from "./chat-completions-presets";

export type ChatCompletionProviderResponse = ChatCompletionResponse | AnthropicMessagesResponse;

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

export interface AnthropicMessagesResponse {
  readonly content?: readonly unknown[];
  readonly error?: {
    readonly message?: string;
  };
}

export interface ChatCompletionsRequestSettings {
  readonly providerId?: ChatCompletionsProviderId | string;
  readonly apiKind?: AiProviderApiKind | string;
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

export interface CreateProviderCompletionRequestInput extends CreateChatCompletionsRequestBodyInput {
  readonly apiKey: string;
  readonly baseUrl: string;
}

export interface ProviderCompletionRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

export function chatCompletionsUrl(baseUrl: string) {
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, "") || "https://api.openai.com/v1";
  return trimmedBaseUrl.endsWith("/chat/completions") ? trimmedBaseUrl : `${trimmedBaseUrl}/chat/completions`;
}

export function anthropicMessagesUrl(baseUrl: string) {
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, "") || "https://api.anthropic.com";
  if (trimmedBaseUrl.endsWith("/messages")) {
    return trimmedBaseUrl;
  }

  return trimmedBaseUrl.endsWith("/v1") ? `${trimmedBaseUrl}/messages` : `${trimmedBaseUrl}/v1/messages`;
}

export function createProviderCompletionRequest(input: CreateProviderCompletionRequestInput): ProviderCompletionRequest {
  const apiKind = resolveProviderApiKind(input.settings);

  if (apiKind === "openai-chat-completions") {
    return {
      url: chatCompletionsUrl(input.baseUrl),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: createChatCompletionsRequestBody(input),
    };
  }

  if (apiKind === "anthropic-messages") {
    return {
      url: anthropicMessagesUrl(input.baseUrl),
      headers: {
        "Content-Type": "application/json",
        "x-api-key": input.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: createAnthropicMessagesRequestBody(input),
    };
  }

  throw new Error(`Unsupported AI provider API kind: ${apiKind}`);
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

export function createAnthropicMessagesRequestBody(input: CreateChatCompletionsRequestBodyInput) {
  const body: Record<string, unknown> = {
    model: input.settings.model.trim(),
    max_tokens: input.settings.maxCompletionTokens,
    temperature: input.settings.temperature,
    messages: input.messages.flatMap((message) => {
      if (message.role !== "user" && message.role !== "assistant") {
        return [];
      }

      const content = extractMessageContentText(message.content);
      return content ? [{ role: message.role, content }] : [];
    }),
  };

  const system = input.messages
    .filter((message) => message.role === "system" || message.role === "developer")
    .map((message) => extractMessageContentText(message.content))
    .filter((content) => content.length > 0)
    .join("\n\n");
  if (system) {
    body.system = system;
  }

  return body;
}

export async function readChatCompletionJsonResponse(
  response: Response,
  createInvalidResponseError: (technicalDetails?: unknown) => Error,
): Promise<ChatCompletionProviderResponse> {
  try {
    return (await response.json()) as ChatCompletionProviderResponse;
  } catch (error) {
    throw createInvalidResponseError(error);
  }
}

export function extractChatCompletionAssistantText(
  response: ChatCompletionProviderResponse,
  createInvalidResponseError: (technicalDetails?: unknown) => Error,
) {
  const content =
    "content" in response ? response.content : (response as ChatCompletionResponse).choices?.[0]?.message?.content;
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

function resolveProviderApiKind(settings: ChatCompletionsRequestSettings) {
  return settings.apiKind ?? getChatCompletionsProviderPreset(settings.providerId).apiKind;
}

function extractMessageContentText(content: unknown) {
  if (typeof content === "string") {
    return content.trim();
  }

  if (Array.isArray(content)) {
    return content.map(extractContentPartText).join("").trim();
  }

  return extractContentPartText(content).trim();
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
