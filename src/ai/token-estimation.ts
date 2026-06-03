import {
  encodingForModel,
  getEncoding,
  type Tiktoken,
  type TiktokenEncoding,
  type TiktokenModel,
} from "js-tiktoken";

const TOKEN_ESTIMATE_CHAR_DIVISOR = 4;
const TOKEN_ESTIMATE_WORD_MULTIPLIER = 1.3;
const FALLBACK_ENCODINGS: readonly TiktokenEncoding[] = ["o200k_base", "cl100k_base"];

const encodingByKey = new Map<string, Tiktoken>();

export function estimateTextTokensWithTiktoken(text: string, model?: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }

  const tiktokenEstimate = estimateWithTiktoken(trimmed, model);
  if (tiktokenEstimate !== null) {
    return Math.max(1, tiktokenEstimate);
  }

  return estimateTextTokensHeuristic(trimmed);
}

export function estimateTextTokensHeuristic(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }

  const charEstimate = Math.ceil(trimmed.length / TOKEN_ESTIMATE_CHAR_DIVISOR);
  const words = trimmed.match(/\S+/g)?.length ?? 0;
  const wordEstimate = Math.ceil(words * TOKEN_ESTIMATE_WORD_MULTIPLIER);
  return Math.max(1, charEstimate, wordEstimate);
}

function estimateWithTiktoken(text: string, model?: string): number | null {
  const encoding = resolveEncoding(model);
  if (!encoding) {
    return null;
  }

  try {
    return encoding.encode(text, [], "all").length;
  } catch {
    return null;
  }
}

function resolveEncoding(model?: string): Tiktoken | null {
  const normalizedModel = model?.trim();
  if (normalizedModel) {
    const modelKey = `model:${normalizedModel}`;
    const cached = encodingByKey.get(modelKey);
    if (cached) {
      return cached;
    }

    try {
      const encoding = encodingForModel(normalizedModel as TiktokenModel);
      encodingByKey.set(modelKey, encoding);
      return encoding;
    } catch {
      // Unknown provider/model ids fall through to a general OpenAI-compatible encoding.
    }
  }

  for (const encodingName of FALLBACK_ENCODINGS) {
    const encodingKey = `encoding:${encodingName}`;
    const cached = encodingByKey.get(encodingKey);
    if (cached) {
      return cached;
    }

    try {
      const encoding = getEncoding(encodingName);
      encodingByKey.set(encodingKey, encoding);
      return encoding;
    } catch {
      continue;
    }
  }

  return null;
}
