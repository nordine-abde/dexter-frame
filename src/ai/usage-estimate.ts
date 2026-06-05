import type { AiClipPreflightResult } from "../ai-clipping";
import type { AiEditPreflightResult } from "../ai-editing";
import type {
  AiTokenCostPerMillion,
  ChatCompletionsModelPreset,
  ChatCompletionsProviderPreset,
} from "./chat-completions-presets";

export type AiUsageEstimateKind = "clip" | "edit";
export type AiUsageEstimateCostBasis = "calculated" | "variable-pricing" | "missing-pricing";

export interface AiUsageEstimateView {
  readonly kind: AiUsageEstimateKind;
  readonly mode: "single-shot" | "chunked";
  readonly model: string;
  readonly chunkCount: number;
  readonly generationCalls: number;
  readonly totalCalls: number;
  readonly optionalDedupCalls: number;
  readonly estimatedInputTokens: number;
  readonly estimatedMaxOutputTokens: number;
  readonly contextWindowTokens: number;
  readonly availableInputTokens: number;
  readonly maxCompletionTokens: number;
  readonly usesFallbackContextWindow: boolean;
  readonly estimatedCostUsd?: number;
  readonly costBasis: AiUsageEstimateCostBasis;
  readonly costNote?: string;
  readonly warnings: readonly string[];
}

type AiPreflightResult = AiClipPreflightResult | AiEditPreflightResult;

export function createAiUsageEstimateView(options: {
  readonly kind: AiUsageEstimateKind;
  readonly preflight: AiPreflightResult;
  readonly provider: ChatCompletionsProviderPreset;
  readonly modelPreset: ChatCompletionsModelPreset | null;
}): AiUsageEstimateView {
  const { preflight } = options;
  const generationCalls = Math.max(0, preflight.estimatedGenerationCalls);
  const estimatedInputTokens =
    preflight.mode === "chunked" && preflight.chunks.length > 0
      ? preflight.chunks.reduce((sum, chunk) => sum + chunk.estimatedInputTokens, 0)
      : preflight.budget.estimatedSingleShotInputTokens;
  const cost = estimateUsageCost({
    inputTokens: estimatedInputTokens,
    maxOutputTokens: generationCalls * preflight.budget.maxCompletionTokens,
    costs: options.modelPreset?.costsPerMillionTokens,
    provider: options.provider,
    modelPreset: options.modelPreset,
  });

  return {
    kind: options.kind,
    mode: preflight.mode,
    model: preflight.budget.model,
    chunkCount: preflight.mode === "chunked" ? preflight.chunks.length : 1,
    generationCalls,
    totalCalls: preflight.estimatedTotalCalls,
    optionalDedupCalls: estimateOptionalDedupCalls(preflight),
    estimatedInputTokens,
    estimatedMaxOutputTokens: generationCalls * preflight.budget.maxCompletionTokens,
    contextWindowTokens: preflight.budget.contextWindowTokens,
    availableInputTokens: preflight.budget.availableInputTokens,
    maxCompletionTokens: preflight.budget.maxCompletionTokens,
    usesFallbackContextWindow: preflight.budget.usesFallbackContextWindow,
    ...cost,
    warnings: preflight.warnings,
  };
}

function estimateOptionalDedupCalls(preflight: AiPreflightResult): number {
  if (!("canDedup" in preflight) || !preflight.canDedup || preflight.estimatedDedupCalls > 0) {
    return 0;
  }

  return 1;
}

function estimateUsageCost(options: {
  readonly inputTokens: number;
  readonly maxOutputTokens: number;
  readonly costs: AiTokenCostPerMillion | undefined;
  readonly provider: ChatCompletionsProviderPreset;
  readonly modelPreset: ChatCompletionsModelPreset | null;
}): Pick<AiUsageEstimateView, "estimatedCostUsd" | "costBasis" | "costNote"> {
  if (!options.costs) {
    return {
      costBasis: "missing-pricing",
      costNote: options.modelPreset?.notes ?? options.provider.notes ?? "No preset pricing for this model.",
    };
  }

  const inputRate = resolveCostRatePerMillion(options.costs.input);
  const outputRate = resolveCostRatePerMillion(options.costs.output);
  if (inputRate === null || outputRate === null) {
    return {
      costBasis: "variable-pricing",
      costNote: options.costs.notes ?? "Pricing is variable or unavailable for this model.",
    };
  }

  return {
    costBasis: "calculated",
    estimatedCostUsd:
      (options.inputTokens / 1_000_000) * inputRate +
      (options.maxOutputTokens / 1_000_000) * outputRate,
    costNote:
      typeof options.costs.input === "string" || typeof options.costs.output === "string"
        ? "Uses the highest numeric preset price and the configured max output reservation."
        : "Uses estimated input and the configured max output reservation.",
  };
}

function resolveCostRatePerMillion(value: string | number | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const rates = extractNumericCostRates(value);
  return rates.length > 0 ? Math.max(...rates) : null;
}

function extractNumericCostRates(value: string): number[] {
  const rates: number[] = [];
  const numberPattern = /\d+(?:\.\d+)?/g;

  for (const match of value.matchAll(numberPattern)) {
    const rawValue = match[0];
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + rawValue.length;
    const nextNonSpace = value.slice(endIndex).trimStart()[0]?.toLowerCase();
    if (nextNonSpace === "k" || nextNonSpace === "m" || nextNonSpace === "b") {
      continue;
    }

    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && parsed >= 0) {
      rates.push(parsed);
    }
  }

  return rates;
}
