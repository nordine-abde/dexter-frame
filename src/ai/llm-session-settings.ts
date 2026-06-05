import type { ChatCompletionsModelPreset, ChatCompletionsProviderPreset } from './chat-completions-presets';

export const LLM_DEFAULT_TEMPERATURE = 0.2;
export const LLM_DEFAULT_MAX_COMPLETION_TOKENS = 4000;
export const LLM_MAX_COMPLETION_TOKENS_LIMIT = 128_000;
export const LLM_CONTEXT_WINDOW_TOKENS_LIMIT = 2_000_000;
export const LLM_SESSION_STORAGE_KEY = 'dexter-frame:llm-session:v1';

export interface LlmSessionSettings {
  readonly providerId?: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly prompt?: string;
  readonly clipPrompt?: string;
  readonly temperature?: number;
  readonly maxCompletionTokens?: number;
  readonly contextWindowTokens?: number | null;
  readonly jsonMode?: boolean;
}

type SessionStorageReader = Pick<Storage, 'getItem'>;
type SessionStorageWriter = Pick<Storage, 'setItem'>;

export function readLlmSessionSettings(storage: SessionStorageReader | null = browserSessionStorage()): LlmSessionSettings {
  if (!storage) {
    return {};
  }

  try {
    return parseLlmSessionSettings(storage.getItem(LLM_SESSION_STORAGE_KEY));
  } catch {
    return {};
  }
}

export function parseLlmSessionSettings(raw: string | null): LlmSessionSettings {
  if (!raw) {
    return {};
  }

  try {
    const parsed = JSON.parse(raw) as Partial<LlmSessionSettings>;
    return {
      providerId: typeof parsed.providerId === 'string' ? parsed.providerId : undefined,
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : undefined,
      model: typeof parsed.model === 'string' ? parsed.model : undefined,
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : undefined,
      clipPrompt: typeof parsed.clipPrompt === 'string' ? parsed.clipPrompt : undefined,
      temperature: typeof parsed.temperature === 'number' ? parsed.temperature : undefined,
      maxCompletionTokens: typeof parsed.maxCompletionTokens === 'number' ? parsed.maxCompletionTokens : undefined,
      contextWindowTokens:
        typeof parsed.contextWindowTokens === 'number' || parsed.contextWindowTokens === null
          ? parsed.contextWindowTokens
          : undefined,
      jsonMode: typeof parsed.jsonMode === 'boolean' ? parsed.jsonMode : undefined,
    };
  } catch {
    return {};
  }
}

export function writeLlmSessionSettings(
  settings: LlmSessionSettings,
  storage: SessionStorageWriter | null = browserSessionStorage(),
) {
  if (!storage) {
    return;
  }

  try {
    storage.setItem(LLM_SESSION_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Session persistence is opportunistic; blocked storage should not break editing.
  }
}

export function resolveInitialAiPrompt(
  storedPrompt: string | undefined,
  defaultPrompt: string,
  legacyDefaultPrompt: string,
) {
  const trimmed = storedPrompt?.trim();
  if (!trimmed || trimmed === legacyDefaultPrompt) {
    return defaultPrompt;
  }

  return storedPrompt ?? defaultPrompt;
}

export function defaultLlmMaxCompletionTokens(
  provider: Pick<ChatCompletionsProviderPreset, 'defaultMaxCompletionTokens'>,
  modelPreset?: Pick<ChatCompletionsModelPreset, 'defaultMaxCompletionTokens' | 'maxOutputTokens'> | null,
) {
  const defaultMaxCompletionTokens =
    modelPreset?.defaultMaxCompletionTokens ?? provider.defaultMaxCompletionTokens ?? LLM_DEFAULT_MAX_COMPLETION_TOKENS;
  const normalized = normalizeLlmMaxCompletionTokens(defaultMaxCompletionTokens);
  return modelPreset?.maxOutputTokens ? Math.min(normalized, modelPreset.maxOutputTokens) : normalized;
}

export function normalizeLlmTemperature(value: number) {
  if (!Number.isFinite(value)) {
    return LLM_DEFAULT_TEMPERATURE;
  }

  return Math.min(2, Math.max(0, value));
}

export function normalizeLlmMaxCompletionTokens(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return LLM_DEFAULT_MAX_COMPLETION_TOKENS;
  }

  return Math.min(LLM_MAX_COMPLETION_TOKENS_LIMIT, Math.max(1, Math.round(value)));
}

export function normalizeLlmContextWindowTokens(value: number | null) {
  if (value === null) {
    return null;
  }

  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  return Math.min(LLM_CONTEXT_WINDOW_TOKENS_LIMIT, Math.max(1, Math.round(value)));
}

function browserSessionStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.sessionStorage;
}
