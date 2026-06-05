import { describe, expect, it } from 'vitest';
import {
  LLM_DEFAULT_MAX_COMPLETION_TOKENS,
  LLM_SESSION_STORAGE_KEY,
  defaultLlmMaxCompletionTokens,
  normalizeLlmContextWindowTokens,
  normalizeLlmMaxCompletionTokens,
  parseLlmSessionSettings,
  readLlmSessionSettings,
  resolveInitialAiPrompt,
  writeLlmSessionSettings,
} from './llm-session-settings';

describe('LLM session settings', () => {
  it('parses only supported session fields', () => {
    expect(
      parseLlmSessionSettings(
        JSON.stringify({
          providerId: 'openai',
          baseUrl: 123,
          model: 'gpt-test',
          temperature: 0.4,
          maxCompletionTokens: 'many',
          contextWindowTokens: null,
          jsonMode: true,
        }),
      ),
    ).toEqual({
      providerId: 'openai',
      baseUrl: undefined,
      model: 'gpt-test',
      prompt: undefined,
      clipPrompt: undefined,
      temperature: 0.4,
      maxCompletionTokens: undefined,
      contextWindowTokens: null,
      jsonMode: true,
    });
  });

  it('reads and writes through injected storage', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    writeLlmSessionSettings({ providerId: 'anthropic', model: 'claude-test' }, storage);

    expect(store.has(LLM_SESSION_STORAGE_KEY)).toBe(true);
    expect(readLlmSessionSettings(storage)).toMatchObject({
      providerId: 'anthropic',
      model: 'claude-test',
    });
  });

  it('preserves legacy prompt and token normalization behavior', () => {
    expect(resolveInitialAiPrompt('', 'default prompt', 'legacy prompt')).toBe('default prompt');
    expect(resolveInitialAiPrompt('legacy prompt', 'default prompt', 'legacy prompt')).toBe('default prompt');
    expect(resolveInitialAiPrompt('custom prompt', 'default prompt', 'legacy prompt')).toBe('custom prompt');
    expect(normalizeLlmMaxCompletionTokens(0)).toBe(LLM_DEFAULT_MAX_COMPLETION_TOKENS);
    expect(normalizeLlmContextWindowTokens(-1)).toBeNull();
  });

  it('caps default max completion tokens to model limits', () => {
    expect(defaultLlmMaxCompletionTokens({ defaultMaxCompletionTokens: 10_000 }, { maxOutputTokens: 2000 })).toBe(2000);
  });
});
