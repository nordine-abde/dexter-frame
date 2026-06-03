export type ChatCompletionsProviderId =
  | "openai"
  | "gemini"
  | "anthropic"
  | "groq"
  | "xai"
  | "deepseek"
  | "openrouter"
  | "opencode-go";

export type AiProviderApiKind = "openai-chat-completions" | "anthropic-messages";

export type ChatCompletionsTokenParameterMode = "max_completion_tokens" | "max_tokens";

export interface AiTokenCountingMetadata {
  readonly kind: "official-api" | "local-tokenizer" | "usage-response" | "model-tokenizer" | "fallback-estimate";
  readonly label: string;
  readonly notes?: string;
  readonly sourceUrls?: readonly string[];
}

export interface AiTokenCostPerMillion {
  readonly input?: number | string;
  readonly cachedInput?: number | string;
  readonly output?: number | string;
  readonly notes?: string;
}

export interface ChatCompletionsModelPreset {
  readonly id: string;
  readonly label: string;
  readonly recommendedFor: readonly string[];
  readonly contextWindowTokens?: number;
  readonly maxInputTokens?: number;
  readonly maxOutputTokens?: number;
  readonly defaultMaxCompletionTokens?: number;
  readonly costsPerMillionTokens?: AiTokenCostPerMillion;
  readonly notes?: string;
  readonly sourceUrls: readonly string[];
  readonly tokenCounting: readonly AiTokenCountingMetadata[];
}

export interface ChatCompletionsProviderPreset {
  readonly id: ChatCompletionsProviderId;
  readonly label: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly nativeBaseUrl?: string;
  readonly defaultModel: string;
  readonly tokenParameterMode: ChatCompletionsTokenParameterMode;
  readonly defaultContextWindowTokens?: number;
  readonly defaultMaxCompletionTokens?: number;
  readonly notes?: string;
  readonly sourceUrls: readonly string[];
  readonly apiKind: AiProviderApiKind;
  readonly tokenCounting: readonly AiTokenCountingMetadata[];
  readonly models: readonly ChatCompletionsModelPreset[];
}

export const DEFAULT_CHAT_COMPLETIONS_PROVIDER_ID: ChatCompletionsProviderId = "openai";

const OPENAI_PRICING_URL = "https://platform.openai.com/docs/pricing/";
const OPENAI_GPT_5_1_URL = "https://platform.openai.com/docs/models/gpt-5.1";
const OPENAI_TOKEN_COUNTING_URL = "https://developers.openai.com/api/docs/guides/token-counting";
const TIKTOKEN_COUNTING_URL = "https://developers.openai.com/cookbook/examples/how_to_count_tokens_with_tiktoken";
const GEMINI_PRICING_URL = "https://ai.google.dev/gemini-api/docs/pricing";
const GEMINI_MODELS_URL = "https://ai.google.dev/gemini-api/docs/models/gemini-v2";
const GEMINI_TOKENS_URL = "https://ai.google.dev/gemini-api/docs/tokens";
const ANTHROPIC_MODELS_URL = "https://platform.claude.com/docs/en/about-claude/models/overview";
const ANTHROPIC_PRICING_URL = "https://docs.anthropic.com/en/docs/about-claude/pricing";
const ANTHROPIC_TOKEN_COUNTING_URL = "https://anthropic.mintlify.app/en/docs/build-with-claude/token-counting";
const GROQ_MODELS_URL = "https://console.groq.com/docs/models";
const GROQ_PRICING_URL = "https://groq.com/pricing";
const XAI_MODELS_URL = "https://docs.x.ai/developers/models";
const XAI_PRICING_URL = "https://docs.x.ai/developers/pricing";
const DEEPSEEK_PRICING_URL = "https://api-docs.deepseek.com/quick_start/pricing";
const DEEPSEEK_TOKEN_USAGE_URL = "https://api-docs.deepseek.com/quick_start/token_usage";
const OPENROUTER_MODELS_URL = "https://openrouter.ai/docs/api/api-reference/models/get-models";
const OPENCODE_URL = "https://opencode.ai/";

const OPENAI_TOKEN_COUNTING: readonly AiTokenCountingMetadata[] = [
  {
    kind: "official-api",
    label: "OpenAI Token Counting API",
    notes:
      "POST /v1/responses/input_tokens counts Responses payloads. Chat Completions budgets and costs should still be treated as estimates.",
    sourceUrls: [OPENAI_TOKEN_COUNTING_URL],
  },
  {
    kind: "local-tokenizer",
    label: "tiktoken or js-tiktoken",
    notes: "Local tokenizer estimate for Chat Completions prompts; provider-reported usage is authoritative after a call.",
    sourceUrls: [TIKTOKEN_COUNTING_URL],
  },
];

const GEMINI_TOKEN_COUNTING: readonly AiTokenCountingMetadata[] = [
  {
    kind: "official-api",
    label: "Gemini Count Tokens API / JS SDK",
    notes: "Use native Gemini token counting when available; OpenAI-compatible request costs remain estimates until usage returns.",
    sourceUrls: [GEMINI_TOKENS_URL],
  },
];

const ANTHROPIC_TOKEN_COUNTING: readonly AiTokenCountingMetadata[] = [
  {
    kind: "official-api",
    label: "Anthropic Messages count_tokens",
    notes: "POST /v1/messages/count_tokens and the TypeScript SDK count Anthropic Messages payloads.",
    sourceUrls: [ANTHROPIC_TOKEN_COUNTING_URL],
  },
];

const USAGE_OR_ESTIMATE_TOKEN_COUNTING: readonly AiTokenCountingMetadata[] = [
  {
    kind: "usage-response",
    label: "Provider usage response",
    notes: "Prefer usage returned by the provider after completion.",
  },
  {
    kind: "fallback-estimate",
    label: "Fallback estimate",
    notes: "No exact public token counting API is documented for this provider; preflight budgets and costs are estimates.",
  },
];

const MODEL_TOKENIZER_OR_ESTIMATE_TOKEN_COUNTING: readonly AiTokenCountingMetadata[] = [
  {
    kind: "model-tokenizer",
    label: "Model tokenizer",
    notes: "Use the tokenizer declared by the selected model when available.",
  },
  {
    kind: "usage-response",
    label: "Provider usage response",
    notes: "Provider usage is authoritative after completion.",
  },
  {
    kind: "fallback-estimate",
    label: "Fallback estimate",
    notes: "Preflight budgets and costs are estimates when tokenizer metadata is missing.",
  },
];

export const CHAT_COMPLETIONS_PROVIDER_PRESETS = [
  {
    id: "openai",
    label: "OpenAI",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5.1",
    tokenParameterMode: "max_completion_tokens",
    defaultContextWindowTokens: 400_000,
    defaultMaxCompletionTokens: 8_192,
    notes: "Default Dexter Frame behavior. Uses Chat Completions, not Responses. Token budgets and costs are estimates.",
    sourceUrls: [OPENAI_PRICING_URL, OPENAI_GPT_5_1_URL, OPENAI_TOKEN_COUNTING_URL, TIKTOKEN_COUNTING_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: OPENAI_TOKEN_COUNTING,
    models: [
      {
        id: "gpt-5.1",
        label: "GPT-5.1",
        recommendedFor: ["Best OpenAI quality", "long context", "reasoning-heavy edits"],
        contextWindowTokens: 400_000,
        maxInputTokens: 400_000,
        maxOutputTokens: 128_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: { input: 1.25, cachedInput: 0.125, output: 10 },
        notes: "Use OpenAI token counting or tiktoken/js-tiktoken estimates before a request; final usage can differ.",
        sourceUrls: [OPENAI_PRICING_URL, OPENAI_GPT_5_1_URL, OPENAI_TOKEN_COUNTING_URL],
        tokenCounting: OPENAI_TOKEN_COUNTING,
      },
      {
        id: "gpt-5-mini",
        label: "GPT-5 Mini",
        recommendedFor: ["Lower-cost OpenAI edits", "fast drafts", "balanced quality"],
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 0.25, cachedInput: 0.025, output: 2 },
        notes: "Context window and maximum output were not verified in the 2026-06-03 catalog snapshot.",
        sourceUrls: [OPENAI_PRICING_URL, OPENAI_TOKEN_COUNTING_URL],
        tokenCounting: OPENAI_TOKEN_COUNTING,
      },
      {
        id: "gpt-4o",
        label: "GPT-4o",
        recommendedFor: ["Stable multimodal-era OpenAI model", "general editing", "compatibility"],
        contextWindowTokens: 128_000,
        maxInputTokens: 128_000,
        maxOutputTokens: 16_384,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 2.5, cachedInput: 1.25, output: 10 },
        notes: "Older but broadly compatible Chat Completions choice.",
        sourceUrls: [OPENAI_PRICING_URL, OPENAI_TOKEN_COUNTING_URL, TIKTOKEN_COUNTING_URL],
        tokenCounting: OPENAI_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "gemini",
    label: "Gemini",
    name: "Google AI Studio / Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    nativeBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_048_576,
    defaultMaxCompletionTokens: 8_192,
    notes: "Google OpenAI-compatible endpoint. Some Gemini-native options are not exposed by Dexter Frame yet.",
    sourceUrls: [GEMINI_PRICING_URL, GEMINI_MODELS_URL, GEMINI_TOKENS_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: GEMINI_TOKEN_COUNTING,
    models: [
      {
        id: "gemini-2.5-pro",
        label: "Gemini 2.5 Pro",
        recommendedFor: ["Highest Gemini quality", "large context", "complex reasoning"],
        contextWindowTokens: 1_048_576,
        maxInputTokens: 1_048_576,
        maxOutputTokens: 65_536,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: {
          input: "1.25 up to 200k tokens, 2.50 above 200k tokens",
          output: "10 up to 200k tokens, 15 above 200k tokens",
          notes: "Tiered by prompt size.",
        },
        sourceUrls: [GEMINI_PRICING_URL, GEMINI_MODELS_URL, GEMINI_TOKENS_URL],
        tokenCounting: GEMINI_TOKEN_COUNTING,
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        recommendedFor: ["Fast Gemini edits", "large context at lower cost", "balanced throughput"],
        contextWindowTokens: 1_048_576,
        maxInputTokens: 1_048_576,
        maxOutputTokens: 65_536,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: {
          input: "0.30 for text/image/video, 1.00 for audio",
          output: 2.5,
        },
        sourceUrls: [GEMINI_PRICING_URL, GEMINI_MODELS_URL, GEMINI_TOKENS_URL],
        tokenCounting: GEMINI_TOKEN_COUNTING,
      },
      {
        id: "gemini-2.5-flash-lite",
        label: "Gemini 2.5 Flash-Lite",
        recommendedFor: ["Lowest-cost Gemini drafts", "large context summarization", "quick previews"],
        contextWindowTokens: 1_048_576,
        maxInputTokens: 1_048_576,
        maxOutputTokens: 65_536,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: {
          input: "0.10 for text/image/video, 0.30 for audio",
          output: 0.4,
        },
        sourceUrls: [GEMINI_PRICING_URL, GEMINI_MODELS_URL, GEMINI_TOKENS_URL],
        tokenCounting: GEMINI_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    name: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-6",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_000_000,
    defaultMaxCompletionTokens: 8_192,
    notes: "Anthropic is not OpenAI Chat Completions compatible. UI/adapters must use the Messages API for this provider.",
    sourceUrls: [ANTHROPIC_MODELS_URL, ANTHROPIC_PRICING_URL, ANTHROPIC_TOKEN_COUNTING_URL],
    apiKind: "anthropic-messages",
    tokenCounting: ANTHROPIC_TOKEN_COUNTING,
    models: [
      {
        id: "claude-opus-4-8",
        label: "Claude Opus 4.8",
        recommendedFor: ["Highest Claude quality", "long context", "hard reasoning"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        maxOutputTokens: 128_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: { input: 5, output: 25 },
        sourceUrls: [ANTHROPIC_MODELS_URL, ANTHROPIC_PRICING_URL, ANTHROPIC_TOKEN_COUNTING_URL],
        tokenCounting: ANTHROPIC_TOKEN_COUNTING,
      },
      {
        id: "claude-sonnet-4-6",
        label: "Claude Sonnet 4.6",
        recommendedFor: ["Balanced Claude quality", "long context", "production editing"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        maxOutputTokens: 64_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: { input: 3, output: 15 },
        sourceUrls: [ANTHROPIC_MODELS_URL, ANTHROPIC_PRICING_URL, ANTHROPIC_TOKEN_COUNTING_URL],
        tokenCounting: ANTHROPIC_TOKEN_COUNTING,
      },
      {
        id: "claude-haiku-4-5-20251001",
        label: "Claude Haiku 4.5",
        recommendedFor: ["Lower-cost Claude drafts", "fast structured edits", "shorter context"],
        contextWindowTokens: 200_000,
        maxInputTokens: 200_000,
        maxOutputTokens: 64_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 1, output: 5 },
        sourceUrls: [ANTHROPIC_MODELS_URL, ANTHROPIC_PRICING_URL, ANTHROPIC_TOKEN_COUNTING_URL],
        tokenCounting: ANTHROPIC_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "groq",
    label: "Groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "meta-llama/llama-4-scout-17b-16e-instruct",
    tokenParameterMode: "max_completion_tokens",
    defaultContextWindowTokens: 128_000,
    defaultMaxCompletionTokens: 4_096,
    notes: "OpenAI-compatible endpoint. JSON mode support depends on the selected model.",
    sourceUrls: [GROQ_MODELS_URL, GROQ_PRICING_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
    models: [
      {
        id: "meta-llama/llama-4-scout-17b-16e-instruct",
        label: "Llama 4 Scout 17B 16E Instruct",
        recommendedFor: ["Fast low-cost edits", "general chat completions", "large context"],
        contextWindowTokens: 128_000,
        maxInputTokens: 128_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 0.11, output: 0.34 },
        sourceUrls: [GROQ_MODELS_URL, GROQ_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
      {
        id: "qwen/qwen3-32b",
        label: "Qwen3 32B",
        recommendedFor: ["Reasoning at low latency", "code-aware edits", "balanced cost"],
        contextWindowTokens: 131_000,
        maxInputTokens: 131_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 0.29, output: 0.59 },
        sourceUrls: [GROQ_MODELS_URL, GROQ_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
      {
        id: "moonshotai/kimi-k2-instruct-0905",
        label: "Kimi K2 Instruct 0905",
        recommendedFor: ["Agentic edits", "longer Groq context", "higher-quality drafts"],
        contextWindowTokens: 256_000,
        maxInputTokens: 256_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 1, cachedInput: 0.5, output: 3 },
        sourceUrls: [GROQ_MODELS_URL, GROQ_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "xai",
    label: "xAI",
    name: "xAI / Grok",
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4.3",
    tokenParameterMode: "max_completion_tokens",
    defaultContextWindowTokens: 1_000_000,
    defaultMaxCompletionTokens: 4_096,
    notes: "OpenAI-compatible endpoint. Public maximum output token limits were not listed in this catalog snapshot.",
    sourceUrls: [XAI_MODELS_URL, XAI_PRICING_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
    models: [
      {
        id: "grok-4.3",
        label: "Grok 4.3",
        recommendedFor: ["Current Grok quality", "large context", "general editing"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 1.25, cachedInput: 0.2, output: 2.5 },
        notes: "Maximum output token limit was not public in the 2026-06-03 catalog snapshot.",
        sourceUrls: [XAI_MODELS_URL, XAI_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
      {
        id: "grok-build-0.1",
        label: "Grok Build 0.1",
        recommendedFor: ["Build-oriented tasks", "coding assistance", "medium-large context"],
        contextWindowTokens: 256_000,
        maxInputTokens: 256_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 1, cachedInput: 0.2, output: 2 },
        notes: "Maximum output token limit was not public in the 2026-06-03 catalog snapshot.",
        sourceUrls: [XAI_MODELS_URL, XAI_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
      {
        id: "grok-4.20-0309-reasoning",
        label: "Grok 4.20 0309 Reasoning",
        recommendedFor: ["Reasoning", "large context", "analysis-heavy edits"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        defaultMaxCompletionTokens: 4_096,
        costsPerMillionTokens: { input: 1.25, cachedInput: 0.2, output: 2.5 },
        notes: "Maximum output token limit was not public in the 2026-06-03 catalog snapshot.",
        sourceUrls: [XAI_MODELS_URL, XAI_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-v4-flash",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_000_000,
    defaultMaxCompletionTokens: 8_192,
    notes: "OpenAI-compatible endpoint. Thinking/reasoning options are not exposed by Dexter Frame yet.",
    sourceUrls: [DEEPSEEK_PRICING_URL, DEEPSEEK_TOKEN_USAGE_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: [
      {
        kind: "local-tokenizer",
        label: "DeepSeek offline tokenizer",
        notes: "DeepSeek documents offline tokenizer assets; usage responses remain authoritative after a call.",
        sourceUrls: [DEEPSEEK_TOKEN_USAGE_URL],
      },
      ...USAGE_OR_ESTIMATE_TOKEN_COUNTING,
    ],
    models: [
      {
        id: "deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        recommendedFor: ["Low-cost long context", "fast drafts", "large transcript edits"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        maxOutputTokens: 384_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: {
          input: "0.14 cache miss",
          cachedInput: 0.0028,
          output: 0.28,
        },
        sourceUrls: [DEEPSEEK_PRICING_URL, DEEPSEEK_TOKEN_USAGE_URL],
        tokenCounting: MODEL_TOKENIZER_OR_ESTIMATE_TOKEN_COUNTING,
      },
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        recommendedFor: ["Higher-quality DeepSeek edits", "long context", "complex instructions"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        maxOutputTokens: 384_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: {
          input: "0.435 cache miss",
          cachedInput: 0.003625,
          output: 0.87,
        },
        sourceUrls: [DEEPSEEK_PRICING_URL, DEEPSEEK_TOKEN_USAGE_URL],
        tokenCounting: MODEL_TOKENIZER_OR_ESTIMATE_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    tokenParameterMode: "max_tokens",
    notes:
      "OpenAI-compatible gateway. Browser CORS and optional attribution headers can vary by account and model. Dynamic model data is available from GET /models.",
    sourceUrls: [OPENROUTER_MODELS_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: MODEL_TOKENIZER_OR_ESTIMATE_TOKEN_COUNTING,
    models: [
      {
        id: "openrouter/auto",
        label: "OpenRouter Auto",
        recommendedFor: ["Dynamic routing", "provider fallback", "testing multiple model catalogs"],
        costsPerMillionTokens: {
          notes:
            "Prices are variable by routed model. GET /models returns id, name, context_length, pricing.prompt, pricing.completion, top_provider.max_completion_tokens, and architecture.tokenizer.",
        },
        notes: "Resolve live model limits and pricing from OpenRouter GET /models before displaying exact costs.",
        sourceUrls: [OPENROUTER_MODELS_URL],
        tokenCounting: MODEL_TOKENIZER_OR_ESTIMATE_TOKEN_COUNTING,
      },
    ],
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    name: "OpenCode Go",
    baseUrl: "https://opencode.ai/zen/go/v1",
    defaultModel: "deepseek-v4-flash",
    tokenParameterMode: "max_tokens",
    defaultContextWindowTokens: 1_000_000,
    defaultMaxCompletionTokens: 8_192,
    notes:
      "Requires an OpenCode Go API key. Experimental and low confidence: public model/listing data is not stable, and browser CORS compatibility should be validated before enabling by default.",
    sourceUrls: [OPENCODE_URL],
    apiKind: "openai-chat-completions",
    tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
    models: [
      {
        id: "deepseek-v4-flash",
        label: "DeepSeek V4 Flash",
        recommendedFor: ["Experimental OpenCode Go default", "long context", "low-cost drafts"],
        contextWindowTokens: 1_000_000,
        maxInputTokens: 1_000_000,
        maxOutputTokens: 384_000,
        defaultMaxCompletionTokens: 8_192,
        costsPerMillionTokens: {
          notes: "OpenCode Go public pricing and model listing data was not stable in the 2026-06-03 catalog snapshot.",
        },
        notes: "Inherited from the previous Dexter Frame provider default; validate against OpenCode Go before production use.",
        sourceUrls: [OPENCODE_URL, DEEPSEEK_PRICING_URL],
        tokenCounting: USAGE_OR_ESTIMATE_TOKEN_COUNTING,
      },
    ],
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

export function listChatCompletionsModelPresets(
  providerId: ChatCompletionsProviderId | string | null | undefined,
): readonly ChatCompletionsModelPreset[] {
  return getChatCompletionsProviderPreset(providerId).models;
}

export function getDefaultChatCompletionsModelPreset(
  providerId: ChatCompletionsProviderId | string | null | undefined,
): ChatCompletionsModelPreset {
  const provider = getChatCompletionsProviderPreset(providerId);
  return provider.models.find((model) => model.id === provider.defaultModel) ?? provider.models[0];
}

export function findChatCompletionsModelPreset(
  providerId: ChatCompletionsProviderId | string | null | undefined,
  modelId: string | null | undefined,
): ChatCompletionsModelPreset | undefined {
  if (!modelId) {
    return undefined;
  }

  return getChatCompletionsProviderPreset(providerId).models.find((model) => model.id === modelId);
}

export function resolveChatCompletionsModelPreset(
  providerId: ChatCompletionsProviderId | string | null | undefined,
  modelId: string | null | undefined,
): ChatCompletionsModelPreset {
  return findChatCompletionsModelPreset(providerId, modelId) ?? getDefaultChatCompletionsModelPreset(providerId);
}

export function resolveChatCompletionsTokenParameterMode(
  providerId: ChatCompletionsProviderId | string | null | undefined,
  tokenParameterMode: ChatCompletionsTokenParameterMode | null | undefined,
): ChatCompletionsTokenParameterMode {
  return tokenParameterMode ?? getChatCompletionsProviderPreset(providerId).tokenParameterMode;
}
