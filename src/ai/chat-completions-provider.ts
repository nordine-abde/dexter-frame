import {
  createProviderCompletionRequest,
  extractChatCompletionAssistantText,
  readChatCompletionJsonResponse,
  type ChatCompletionsRequestMessage,
  type ChatCompletionsRequestSettings,
} from "./chat-completions-request";

export interface FetchChatCompletionTextInput {
  readonly settings: ChatCompletionsRequestSettings;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly messages: readonly ChatCompletionsRequestMessage[];
  readonly signal?: AbortSignal;
  readonly providerStatusMessage: (status: number) => string;
  readonly createCancelledError: (technicalDetails?: unknown) => Error;
  readonly createNetworkError: (technicalDetails?: unknown) => Error;
  readonly createProviderError: (message: string, technicalDetails?: unknown) => Error;
  readonly createInvalidResponseError: (technicalDetails?: unknown) => Error;
  readonly createMissingTextError?: (technicalDetails?: unknown) => Error;
}

export interface RawCompletionText {
  readonly kind: string;
  readonly chunkId?: string;
  readonly text: string;
}

export async function fetchChatCompletionText(input: FetchChatCompletionTextInput) {
  let providerRequest: ReturnType<typeof createProviderCompletionRequest>;
  try {
    providerRequest = createProviderCompletionRequest({
      apiKey: input.apiKey,
      baseUrl: input.baseUrl,
      settings: input.settings,
      messages: input.messages,
    });
  } catch (error) {
    throw input.createProviderError(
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
      signal: input.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw input.createCancelledError(error);
    }

    throw input.createNetworkError(error);
  }

  const responseBody = await readChatCompletionJsonResponse(response, input.createInvalidResponseError);
  if (!response.ok) {
    const providerMessage = responseBody.error?.message?.trim();
    throw input.createProviderError(providerMessage || input.providerStatusMessage(response.status), responseBody);
  }

  return extractChatCompletionAssistantText(responseBody, input.createMissingTextError ?? input.createInvalidResponseError);
}

export function combineRawCompletionTexts(rawTexts: readonly RawCompletionText[]) {
  return rawTexts
    .map((item) => {
      const label = item.chunkId ? `${item.kind}:${item.chunkId}` : item.kind;
      return `[${label}]\n${item.text}`;
    })
    .join("\n\n");
}
