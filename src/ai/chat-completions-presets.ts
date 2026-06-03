export type ChatCompletionsProviderId =
  | "openai"
  | "openrouter"
  | "groq"
  | "gemini"
  | "deepseek"
  | "opencode-go";

export type ChatCompletionsTokenParameterMode = "max_completion_tokens" | "max_tokens";

export interface ChatCompletionsProviderPreset {
  readonly id: ChatCompletionsProviderId;
  readonly label: string;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly tokenParameterMode: ChatCompletionsTokenParameterMode;
  readonly defaultContextWindowTokens?: number;
  readonly notes?: string;
}

export const DEFAULT_CHAT_COMPLETIONS_PROVIDER_ID: ChatCompletionsProviderId = "openai";

export const CHAT_COMPLETIONS_PROVIDER_PRESETS = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    tokenParameterMode: "max_completion_tokens",
    notes: "Default Dexter Frame behavior. Uses Chat Completions, not Responses.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    tokenParameterMode: "max_tokens",
    notes: "OpenAI-compatible gateway. Browser CORS and optional attribution headers can vary by account and model.",
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    tokenParameterMode: "max_completion_tokens",
    notes: "OpenAI-compatible endpoint. JSON mode support depends on the selected model.",
  },
  {
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-3.5-flash",
    tokenParameterMode: "max_tokens",
    notes: "Google OpenAI-compatible endpoint. Some Gemini-specific options are not exposed by Dexter Frame yet.",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-v4-flash",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_000_000,
    notes: "OpenAI-compatible endpoint. Thinking/reasoning options are not exposed by Dexter Frame yet.",
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    defaultModel: "deepseek-v4-flash",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_000_000,
    notes: "Requires an OpenCode Go API key. Browser CORS compatibility should be validated before enabling by default.",
  },
] as const satisfies readonly ChatCompletionsProviderPreset[];

export function listChatCompletionsProviderPresets(): readonly ChatCompletionsProviderPreset[] {
  return CHAT_COMPLETIONS_PROVIDER_PRESETS;
}

export function getChatCompletionsProviderPreset(
  providerId: ChatCompletionsProviderId | string | null | undefined,
): ChatCompletionsProviderPreset {
  return (
    CHAT_COMPLETIONS_PROVIDER_PRESETS.find((preset) => preset.id === providerId) ??
    CHAT_COMPLETIONS_PROVIDER_PRESETS.find((preset) => preset.id === DEFAULT_CHAT_COMPLETIONS_PROVIDER_ID)!
  );
}

export function resolveChatCompletionsTokenParameterMode(
  providerId: ChatCompletionsProviderId | string | null | undefined,
  tokenParameterMode: ChatCompletionsTokenParameterMode | null | undefined,
): ChatCompletionsTokenParameterMode {
  return tokenParameterMode ?? getChatCompletionsProviderPreset(providerId).tokenParameterMode;
}
