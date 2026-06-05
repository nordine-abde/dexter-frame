import type { TranscriptDocument, TranscriptSegment, TranscriptWord } from "../transcription";
import { estimateTextTokensWithTiktoken } from "./token-estimation";

const FALLBACK_CONTEXT_WINDOW_TOKENS = 16_384;
const DEFAULT_SAFETY_MARGIN_RATIO = 0.08;
const DEFAULT_OVERLAP_SECONDS = 20;
const MIN_AVAILABLE_INPUT_TOKENS = 512;
const MIN_CHUNK_TRANSCRIPT_TOKENS = 256;
const DEFAULT_MAX_COMPLETION_TOKENS = 1024;
const TEXT_UNIT_INITIAL_TARGET_RATIO = 0.45;
const MIN_TEXT_UNIT_TARGET_TOKENS = 32;

export interface ModelContextWindow {
  readonly tokens: number;
  readonly usesFallback: boolean;
}

export interface TranscriptContextBudget {
  readonly model: string;
  readonly contextWindowTokens: number;
  readonly usesFallbackContextWindow: boolean;
  readonly maxCompletionTokens: number;
  readonly safetyMarginTokens: number;
  readonly availableInputTokens: number;
  readonly estimatedSystemPromptTokens: number;
  readonly estimatedSchemaAndPromptTokens: number;
  readonly estimatedTranscriptTokens: number;
  readonly estimatedSingleShotInputTokens: number;
  readonly maxChunkTranscriptTokens: number;
}

export interface TranscriptChunkPlan {
  readonly id: string;
  readonly index: number;
  readonly total: number;
  readonly start: number;
  readonly end: number;
  readonly segmentIds: readonly string[];
  readonly wordIds: readonly string[];
  readonly estimatedTranscriptTokens: number;
  readonly estimatedInputTokens: number;
  readonly overlapPreviousSeconds: number;
  readonly overlapNextSeconds: number;
}

export type TranscriptChunkTokenEstimateInput = Pick<
  TranscriptChunkPlan,
  "segmentIds" | "wordIds" | "start" | "end"
>;

export interface TranscriptChunkingOptions {
  readonly enabled?: boolean;
  readonly contextWindowTokens?: number;
  readonly safetyMarginTokens?: number;
  readonly safetyMarginRatio?: number;
  readonly overlapSeconds?: number;
  readonly maxChunks?: number;
}

export interface PlanTranscriptChunksOptions {
  readonly maxChunkTranscriptTokens: number;
  readonly estimatedSystemPromptTokens: number;
  readonly estimatedSchemaAndPromptTokens: number;
  readonly overlapSeconds: number;
  readonly maxChunks: number;
  readonly warnings: string[];
  readonly estimateTranscriptTokens?: (transcript: TranscriptDocument, model?: string) => number;
  readonly estimateTranscriptTokensForChunk?: (chunk: TranscriptChunkTokenEstimateInput) => number;
  readonly warningLabel?: string;
}

export interface BuildTranscriptPlanningUserContentOptions {
  readonly chunk?: TranscriptChunkPlan;
}

export interface PreflightTranscriptChunkingRequest<TChunking extends TranscriptChunkingOptions = TranscriptChunkingOptions> {
  readonly transcript: TranscriptDocument;
  readonly userPrompt: string;
  readonly model: string;
  readonly maxCompletionTokens?: number;
  readonly chunking?: TChunking;
  readonly emptyChunkId: string;
  readonly warningLabel: string;
  readonly buildUserContent: (
    transcript: TranscriptDocument,
    options?: BuildTranscriptPlanningUserContentOptions,
  ) => string;
  readonly estimateTranscriptTokens?: (transcript: TranscriptDocument, model?: string) => number;
  readonly estimateTranscriptTokensForChunk?: (chunk: TranscriptChunkTokenEstimateInput) => number;
}

export interface TranscriptChunkingPreflightResult {
  readonly mode: "single-shot" | "chunked";
  readonly requiresChunking: boolean;
  readonly chunkingEnabled: boolean;
  readonly estimatedGenerationCalls: number;
  readonly estimatedTotalCalls: number;
  readonly budget: TranscriptContextBudget;
  readonly chunks: readonly TranscriptChunkPlan[];
  readonly warnings: readonly string[];
}

interface TranscriptChunkUnit {
  readonly segmentIds: readonly string[];
  readonly wordIds: readonly string[];
  readonly start: number;
  readonly end: number;
}

interface TranscriptChunkDraft {
  readonly start: number;
  readonly end: number;
  readonly segmentIds: readonly string[];
  readonly wordIds: readonly string[];
  readonly estimatedTranscriptTokens: number;
  readonly estimatedInputTokens: number;
}

export function preflightTranscriptChunking(
  request: PreflightTranscriptChunkingRequest,
): TranscriptChunkingPreflightResult {
  const contextWindow = resolveModelContextWindowTokens(request.model, request.chunking?.contextWindowTokens);
  const maxCompletionTokens = positiveIntegerOrFallback(request.maxCompletionTokens, DEFAULT_MAX_COMPLETION_TOKENS);
  const safetyMarginTokens = resolveSafetyMarginTokens(contextWindow.tokens, request.chunking);
  const availableInputTokens = Math.max(0, contextWindow.tokens - maxCompletionTokens - safetyMarginTokens);
  const emptyChunk: TranscriptChunkPlan = {
    id: request.emptyChunkId,
    index: 0,
    total: 1,
    start: 0,
    end: 0,
    segmentIds: [],
    wordIds: [],
    estimatedTranscriptTokens: 0,
    estimatedInputTokens: 0,
    overlapPreviousSeconds: 0,
    overlapNextSeconds: 0,
  };
  const emptyTranscript = createTranscriptSlice(request.transcript, emptyChunk);
  const tokenEstimateModel = request.model;
  const estimatedSystemPromptTokens = estimateTranscriptPlanningTokens(request.userPrompt, tokenEstimateModel);
  const estimatedSchemaAndPromptTokens = Math.max(
    estimateTranscriptPlanningTokens(request.buildUserContent(emptyTranscript), tokenEstimateModel),
    estimateTranscriptPlanningTokens(request.buildUserContent(emptyTranscript, { chunk: emptyChunk }), tokenEstimateModel),
  );
  const estimateTranscriptTokensForChunk =
    request.estimateTranscriptTokensForChunk ?? createTranscriptTokenEstimator(request.transcript, tokenEstimateModel);
  const estimatedTranscriptTokens =
    request.estimateTranscriptTokens?.(request.transcript, tokenEstimateModel) ??
    estimateTranscriptTokens(request.transcript, tokenEstimateModel);
  const estimatedSingleShotInputTokens =
    estimatedSystemPromptTokens +
    estimateTranscriptPlanningTokens(request.buildUserContent(request.transcript), tokenEstimateModel);
  const maxChunkTranscriptTokens = Math.max(
    0,
    availableInputTokens - estimatedSystemPromptTokens - estimatedSchemaAndPromptTokens,
  );
  const budget: TranscriptContextBudget = {
    model: request.model.trim(),
    contextWindowTokens: contextWindow.tokens,
    usesFallbackContextWindow: contextWindow.usesFallback,
    maxCompletionTokens,
    safetyMarginTokens,
    availableInputTokens,
    estimatedSystemPromptTokens,
    estimatedSchemaAndPromptTokens,
    estimatedTranscriptTokens,
    estimatedSingleShotInputTokens,
    maxChunkTranscriptTokens,
  };
  const warnings: string[] = [];

  if (contextWindow.usesFallback) {
    warnings.push(`${request.warningLabel} preflight used a conservative fallback context window because the model is unknown.`);
  }

  if (availableInputTokens < MIN_AVAILABLE_INPUT_TOKENS) {
    warnings.push(`${request.warningLabel} has very little input budget after reserving output tokens and safety margin.`);
  }

  const requiresChunking = estimatedSingleShotInputTokens > availableInputTokens;
  const chunkingEnabled = request.chunking?.enabled !== false;

  if (!requiresChunking) {
    return {
      mode: "single-shot",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 1,
      estimatedTotalCalls: 1,
      budget,
      chunks: [],
      warnings,
    };
  }

  if (!chunkingEnabled) {
    warnings.push(`${request.warningLabel} transcript exceeds the estimated context budget, but chunking is disabled.`);
    return {
      mode: "single-shot",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 1,
      estimatedTotalCalls: 1,
      budget,
      chunks: [],
      warnings,
    };
  }

  if (maxChunkTranscriptTokens < MIN_CHUNK_TRANSCRIPT_TOKENS) {
    warnings.push(`${request.warningLabel} prompt overhead exceeds the chunk input budget.`);
    return {
      mode: "chunked",
      requiresChunking,
      chunkingEnabled,
      estimatedGenerationCalls: 0,
      estimatedTotalCalls: 0,
      budget,
      chunks: [],
      warnings,
    };
  }

  const chunks = planTranscriptChunks(request.transcript, {
    maxChunkTranscriptTokens,
    estimatedSystemPromptTokens,
    estimatedSchemaAndPromptTokens,
    overlapSeconds: normalizeNonNegativeNumber(request.chunking?.overlapSeconds, DEFAULT_OVERLAP_SECONDS),
    maxChunks: positiveIntegerOrFallback(request.chunking?.maxChunks, Number.MAX_SAFE_INTEGER),
    warnings,
    estimateTranscriptTokens: request.estimateTranscriptTokens,
    estimateTranscriptTokensForChunk,
    warningLabel: request.warningLabel,
  });

  return {
    mode: "chunked",
    requiresChunking,
    chunkingEnabled,
    estimatedGenerationCalls: chunks.length,
    estimatedTotalCalls: chunks.length,
    budget,
    chunks,
    warnings,
  };
}

export function estimateTranscriptPlanningTokens(text: string, model?: string): number {
  return estimateTextTokensWithTiktoken(text, model);
}

export function estimateTranscriptTokens(transcript: TranscriptDocument, model?: string): number {
  return estimateTranscriptPlanningTokens(JSON.stringify(serializeTranscriptForPlanning(transcript)), model);
}

export function createTranscriptTokenEstimator(
  transcript: TranscriptDocument,
  model?: string,
): (chunk: TranscriptChunkTokenEstimateInput) => number {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const wordsBySegmentId = groupWordsBySegmentId(transcript.words);
  const baseTokens = estimateTranscriptPlanningTokens(
    JSON.stringify({
      transcriptId: transcript.id,
      sourceAssetId: transcript.sourceAssetId,
      sourceAssetName: transcript.sourceAssetName,
      sourceDuration: transcript.sourceDuration,
      language: transcript.language ?? transcript.detectedLanguage,
      text: "",
      segments: [],
    }),
    model,
  );
  const segmentsById = new Map(
    transcript.segments.map((segment) => {
      const words = segmentWordsForTokenEstimate(segment, wordsById, wordsBySegmentId);
      const wordIds = words.map((word) => word.id);
      const wordTokenById = new Map(
        words.map((word) => [word.id, estimateSerializedWordTokens(word, segment.speakerId, model)] as const),
      );
      const wordTextTokenById = new Map(
        words.map((word) => [word.id, estimateTranscriptPlanningTokens(word.text, model)] as const),
      );

      return [
        segment.id,
        {
          segment,
          wordIds,
          wordTokenById,
          wordTextTokenById,
          fullSegmentTokens: estimateSerializedSegmentTokens(segment, segment.text, words, model),
          emptySegmentTokens: estimateSerializedSegmentTokens(segment, "", [], model),
          textTokens: estimateTranscriptPlanningTokens(segment.text, model),
        },
      ] as const;
    }),
  );
  const unsegmentedWordTokenById = new Map(
    transcript.words.map((word) => [word.id, estimateSerializedWordTokens(word, undefined, model)] as const),
  );
  const unsegmentedWordTextTokenById = new Map(
    transcript.words.map((word) => [word.id, estimateTranscriptPlanningTokens(word.text, model)] as const),
  );

  return (chunk) => {
    const selectedSegmentIds = new Set(chunk.segmentIds);
    const selectedWordIds = new Set(chunk.wordIds);
    let segmentTokens = 0;
    let transcriptTextTokens = 0;

    for (const segmentId of chunk.segmentIds) {
      const meta = segmentsById.get(segmentId);
      if (!meta) {
        continue;
      }

      const coversSegmentTime =
        chunk.start <= roundTime(meta.segment.start) && chunk.end >= roundTime(meta.segment.end);
      let selectedSegmentWordCount = 0;
      let selectedWordTokens = 0;
      let selectedWordTextTokens = 0;

      for (const wordId of meta.wordIds) {
        if (!selectedWordIds.has(wordId)) {
          continue;
        }

        selectedSegmentWordCount += 1;
        selectedWordTokens += meta.wordTokenById.get(wordId) ?? 0;
        selectedWordTextTokens += meta.wordTextTokenById.get(wordId) ?? 0;
      }

      if (selectedSegmentWordCount === meta.wordIds.length && coversSegmentTime) {
        segmentTokens += meta.fullSegmentTokens;
        transcriptTextTokens += meta.textTokens;
        continue;
      }

      if (selectedSegmentWordCount > 0) {
        segmentTokens += meta.emptySegmentTokens + selectedWordTokens + selectedWordTextTokens;
        transcriptTextTokens += selectedWordTextTokens;
        continue;
      }

      const segmentTextTokens =
        meta.wordIds.length === 0 && !coversSegmentTime
          ? estimateTranscriptPlanningTokens(
              sliceSegmentTextByTime(meta.segment, chunk.start, chunk.end) || meta.segment.text,
              model,
            )
          : meta.textTokens;
      segmentTokens += meta.emptySegmentTokens + segmentTextTokens;
      transcriptTextTokens += segmentTextTokens;
    }

    let unsegmentedWordTokens = 0;
    let unsegmentedTextTokens = 0;
    let unsegmentedWordCount = 0;
    for (const wordId of chunk.wordIds) {
      const word = wordsById.get(wordId);
      if (!word || (word.segmentId && selectedSegmentIds.has(word.segmentId))) {
        continue;
      }

      unsegmentedWordTokens += unsegmentedWordTokenById.get(wordId) ?? 0;
      unsegmentedTextTokens += unsegmentedWordTextTokenById.get(wordId) ?? 0;
      unsegmentedWordCount += 1;
    }

    const unsegmentedWordsOverhead = unsegmentedWordCount > 0 ? 8 : 0;
    const arrayOverhead = chunk.segmentIds.length + unsegmentedWordCount;
    return Math.max(
      1,
      baseTokens +
        segmentTokens +
        transcriptTextTokens +
        unsegmentedWordTokens +
        unsegmentedTextTokens +
        unsegmentedWordsOverhead +
        arrayOverhead,
    );
  };
}

export function resolveModelContextWindowTokens(
  model: string,
  overrideContextWindowTokens?: number,
): ModelContextWindow {
  const override = positiveInteger(overrideContextWindowTokens);
  if (override !== null) {
    return { tokens: override, usesFallback: false };
  }

  const normalized = model.trim().toLowerCase();
  if (!normalized) {
    return { tokens: FALLBACK_CONTEXT_WINDOW_TOKENS, usesFallback: true };
  }

  if (includesAny(normalized, ["gpt-4o", "gpt-4.1", "gpt-5", "o1", "o3", "o4", "gpt-4-turbo"])) {
    return { tokens: 128_000, usesFallback: false };
  }

  if (includesAny(normalized, ["gpt-4-32k", "gpt-4.5"])) {
    return { tokens: 32_768, usesFallback: false };
  }

  if (includesAny(normalized, ["gpt-3.5-turbo-16k", "llama-3.1", "llama-3.3"])) {
    return { tokens: 16_384, usesFallback: false };
  }

  if (includesAny(normalized, ["gpt-3.5-turbo", "gpt-4"])) {
    return { tokens: 8_192, usesFallback: false };
  }

  return { tokens: FALLBACK_CONTEXT_WINDOW_TOKENS, usesFallback: true };
}

export function createTranscriptSlice(
  transcript: TranscriptDocument,
  chunk: Pick<TranscriptChunkPlan, "segmentIds" | "wordIds" | "start" | "end">,
): TranscriptDocument {
  const segmentIds = new Set(chunk.segmentIds);
  const wordIds = new Set(chunk.wordIds);
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const wordsBySegmentId = groupWordsBySegmentId(transcript.words);
  const selectedWords = transcript.words.filter((word) => wordIds.has(word.id));
  const selectedSegments = transcript.segments
    .filter((segment) => segmentIds.has(segment.id))
    .map((segment) => {
      const segmentWords = segment.wordIds
        .map((wordId) => wordsById.get(wordId))
        .filter((word): word is TranscriptWord => Boolean(word));
      const fallbackWords = wordsBySegmentId.get(segment.id) ?? [];
      const allSegmentWords = segmentWords.length > 0 ? segmentWords : fallbackWords;
      const selectedSegmentWords =
        allSegmentWords.length > 0
          ? allSegmentWords.filter((word) => wordIds.has(word.id))
          : selectedWords.filter((word) => word.segmentId === segment.id || segment.wordIds.includes(word.id));
      const segmentWordIds = selectedSegmentWords.map((word) => word.id);

      return {
        ...segment,
        text: buildChunkSegmentText(segment, selectedSegmentWords, allSegmentWords, chunk),
        wordIds: segmentWordIds,
      };
    });
  const selectedSegmentIds = new Set(selectedSegments.map((segment) => segment.id));
  const chunkText = buildChunkTranscriptText(selectedSegments, selectedWords, selectedSegmentIds);

  return {
    ...transcript,
    text: chunkText,
    segments: selectedSegments,
    words: selectedWords,
  };
}

export function planTranscriptChunks(
  transcript: TranscriptDocument,
  options: PlanTranscriptChunksOptions,
): readonly TranscriptChunkPlan[] {
  const warningLabel = options.warningLabel ?? "AI";
  const initialUnits = createTranscriptChunkUnits(transcript);
  if (initialUnits.length === 0) {
    options.warnings.push(`${warningLabel} could not chunk this transcript because it has no timed segments or words.`);
    return [];
  }
  const units = createBudgetedTranscriptChunkUnits(transcript, initialUnits, options);
  if (units.length === 0) {
    return [];
  }

  const drafts: TranscriptChunkDraft[] = [];
  let startIndex = 0;

  while (startIndex < units.length) {
    if (drafts.length >= options.maxChunks) {
      options.warnings.push(
        `${warningLabel} chunking.maxChunks=${options.maxChunks} prevents full transcript coverage; refusing to send a truncated chunk plan.`,
      );
      return [];
    }

    let bestDraft: TranscriptChunkDraft | null = null;
    let bestEndIndex = -1;
    let lowEndIndex = startIndex;
    let highEndIndex = units.length - 1;

    while (lowEndIndex <= highEndIndex) {
      const endIndex = Math.floor((lowEndIndex + highEndIndex) / 2);
      const candidateUnits = units.slice(startIndex, endIndex + 1);
      const candidateDraft = createChunkDraft(transcript, candidateUnits, options);
      if (candidateDraft.estimatedTranscriptTokens > options.maxChunkTranscriptTokens) {
        highEndIndex = endIndex - 1;
        continue;
      }

      bestDraft = candidateDraft;
      bestEndIndex = endIndex;
      lowEndIndex = endIndex + 1;
    }

    if (!bestDraft) {
      options.warnings.push(
        `${warningLabel} could not create a chunk within the estimated token budget, even after word-level splitting.`,
      );
      return [];
    }

    drafts.push(bestDraft);

    const exclusiveEndIndex = bestEndIndex + 1;
    if (exclusiveEndIndex >= units.length) {
      break;
    }

    const nextStartIndex = findNextChunkStartIndex(
      units,
      startIndex,
      exclusiveEndIndex,
      bestDraft.end,
      options.overlapSeconds,
    );
    startIndex = Math.max(nextStartIndex, startIndex + 1);
  }

  const chunks = drafts.map((draft, index) => {
    const previous = drafts[index - 1];
    const next = drafts[index + 1];
    return {
      id: `chunk-${index + 1}`,
      index,
      total: drafts.length,
      start: draft.start,
      end: draft.end,
      segmentIds: draft.segmentIds,
      wordIds: draft.wordIds,
      estimatedTranscriptTokens: draft.estimatedTranscriptTokens,
      estimatedInputTokens: draft.estimatedInputTokens,
      overlapPreviousSeconds: previous ? roundTime(Math.max(0, previous.end - draft.start)) : 0,
      overlapNextSeconds: next ? roundTime(Math.max(0, draft.end - next.start)) : 0,
    };
  });

  if (chunks.some((chunk) => chunk.estimatedTranscriptTokens > options.maxChunkTranscriptTokens)) {
    options.warnings.push(`${warningLabel} produced an over-budget chunk plan; refusing to send it.`);
    return [];
  }

  return chunks;
}

export function serializeTranscriptForPlanning(transcript: TranscriptDocument) {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const wordsBySegmentId = groupWordsBySegmentId(transcript.words);
  const segmentIds = new Set(transcript.segments.map((segment) => segment.id));
  const unsegmentedWords = transcript.words.filter((word) => !word.segmentId || !segmentIds.has(word.segmentId));

  return {
    transcriptId: transcript.id,
    sourceAssetId: transcript.sourceAssetId,
    sourceAssetName: transcript.sourceAssetName,
    sourceDuration: transcript.sourceDuration,
    language: transcript.language ?? transcript.detectedLanguage,
    text: transcript.text,
    segments: transcript.segments.map((segment) => ({
      segmentId: segment.id,
      start: roundTime(segment.start),
      end: roundTime(segment.end),
      speakerId: segment.speakerId,
      text: segment.text,
      words: segmentWordsForPlanning(segment, wordsBySegmentId.get(segment.id) ?? referencedSegmentWords(segment, wordsById)),
    })),
    ...(unsegmentedWords.length > 0 ? { unsegmentedWords: unsegmentedWords.map((word) => wordForPlanning(word)) } : {}),
  };
}

function createTranscriptChunkUnits(transcript: TranscriptDocument): readonly TranscriptChunkUnit[] {
  if (transcript.segments.length > 0) {
    const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
    const segmentIds = new Set(transcript.segments.map((segment) => segment.id));
    const wordsBySegmentId = new Map<string, TranscriptWord[]>();
    for (const word of transcript.words) {
      if (!word.segmentId) {
        continue;
      }

      const words = wordsBySegmentId.get(word.segmentId) ?? [];
      words.push(word);
      wordsBySegmentId.set(word.segmentId, words);
    }

    const segmentUnits = [...transcript.segments]
      .sort((first, second) => first.start - second.start || first.end - second.end)
      .map((segment) => {
        const segmentWords = segment.wordIds
          .map((wordId) => wordsById.get(wordId))
          .filter((word): word is TranscriptWord => Boolean(word));
        const fallbackWords = wordsBySegmentId.get(segment.id) ?? [];
        const words = segmentWords.length > 0 ? segmentWords : fallbackWords;

        return {
          segmentIds: [segment.id],
          wordIds: words.map((word) => word.id),
          start: roundTime(segment.start),
          end: roundTime(segment.end),
        };
      });
    const unsegmentedWordUnits = transcript.words
      .filter((word) => !word.segmentId || !segmentIds.has(word.segmentId))
      .map((word) => ({
        segmentIds: [],
        wordIds: [word.id],
        start: roundTime(word.start),
        end: roundTime(word.end),
      }));

    return [...segmentUnits, ...unsegmentedWordUnits].sort(
      (first, second) => first.start - second.start || first.end - second.end,
    );
  }

  return [...transcript.words]
    .sort((first, second) => first.start - second.start || first.end - second.end)
    .map((word) => ({
      segmentIds: [],
      wordIds: [word.id],
      start: roundTime(word.start),
      end: roundTime(word.end),
    }));
}

function createChunkDraft(
  transcript: TranscriptDocument,
  units: readonly TranscriptChunkUnit[],
  options: Pick<
    PlanTranscriptChunksOptions,
    | "estimatedSystemPromptTokens"
    | "estimatedSchemaAndPromptTokens"
    | "estimateTranscriptTokens"
    | "estimateTranscriptTokensForChunk"
  >,
): TranscriptChunkDraft {
  const segmentIds = unique(units.flatMap((unit) => unit.segmentIds));
  const wordIds = unique(units.flatMap((unit) => unit.wordIds));
  const start = roundTime(Math.min(...units.map((unit) => unit.start)));
  const end = roundTime(Math.max(...units.map((unit) => unit.end)));
  const tokenEstimateTarget: TranscriptChunkTokenEstimateInput = {
    segmentIds,
    wordIds,
    start,
    end,
  };
  const estimatedTranscriptTokens =
    options.estimateTranscriptTokensForChunk?.(tokenEstimateTarget) ??
    options.estimateTranscriptTokens?.(createTranscriptSlice(transcript, tokenEstimateTarget)) ??
    estimateTranscriptTokens(createTranscriptSlice(transcript, tokenEstimateTarget));

  return {
    start,
    end,
    segmentIds,
    wordIds,
    estimatedTranscriptTokens,
    estimatedInputTokens:
      options.estimatedSystemPromptTokens + options.estimatedSchemaAndPromptTokens + estimatedTranscriptTokens,
  };
}

function createBudgetedTranscriptChunkUnits(
  transcript: TranscriptDocument,
  units: readonly TranscriptChunkUnit[],
  options: Pick<
    PlanTranscriptChunksOptions,
    | "maxChunkTranscriptTokens"
    | "estimatedSystemPromptTokens"
    | "estimatedSchemaAndPromptTokens"
    | "estimateTranscriptTokens"
    | "estimateTranscriptTokensForChunk"
    | "warningLabel"
    | "warnings"
  >,
): readonly TranscriptChunkUnit[] {
  const warningLabel = options.warningLabel ?? "AI";
  const budgetedUnits: TranscriptChunkUnit[] = [];

  for (const unit of units) {
    const draft = createChunkDraft(transcript, [unit], options);
    if (draft.estimatedTranscriptTokens <= options.maxChunkTranscriptTokens) {
      budgetedUnits.push(unit);
      continue;
    }

    const wordUnits = createWordLevelChunkUnits(transcript, unit);
    if (wordUnits.length > 1) {
      budgetedUnits.push(...wordUnits);
      continue;
    }

    const textUnits = createBudgetedTextLevelChunkUnits(transcript, unit, options);
    if (textUnits.length > 1) {
      budgetedUnits.push(...textUnits);
      continue;
    }

    options.warnings.push(
      `${warningLabel} could not split an over-budget transcript unit into smaller word-level or text-level chunks.`,
    );
    return [];
  }

  return budgetedUnits.sort((first, second) => first.start - second.start || first.end - second.end);
}

function createBudgetedTextLevelChunkUnits(
  transcript: TranscriptDocument,
  unit: TranscriptChunkUnit,
  options: Pick<
    PlanTranscriptChunksOptions,
    | "maxChunkTranscriptTokens"
    | "estimatedSystemPromptTokens"
    | "estimatedSchemaAndPromptTokens"
    | "estimateTranscriptTokens"
    | "estimateTranscriptTokensForChunk"
  >,
): readonly TranscriptChunkUnit[] {
  let targetTokens = Math.max(
    MIN_TEXT_UNIT_TARGET_TOKENS,
    Math.floor(options.maxChunkTranscriptTokens * TEXT_UNIT_INITIAL_TARGET_RATIO),
  );

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const textUnits = createTextLevelChunkUnits(transcript, unit, targetTokens);
    if (textUnits.length <= 1) {
      return [];
    }

    const allWithinBudget = textUnits.every(
      (textUnit) =>
        createChunkDraft(transcript, [textUnit], options).estimatedTranscriptTokens <=
        options.maxChunkTranscriptTokens,
    );
    if (allWithinBudget) {
      return textUnits;
    }

    const nextTargetTokens = Math.max(MIN_TEXT_UNIT_TARGET_TOKENS, Math.floor(targetTokens / 2));
    if (nextTargetTokens === targetTokens) {
      break;
    }

    targetTokens = nextTargetTokens;
  }

  return [];
}

function createTextLevelChunkUnits(
  transcript: TranscriptDocument,
  unit: TranscriptChunkUnit,
  targetTokens: number,
): readonly TranscriptChunkUnit[] {
  if (unit.wordIds.length > 0 || unit.segmentIds.length !== 1) {
    return [];
  }

  const segmentId = unit.segmentIds[0];
  const segment = transcript.segments.find((item) => item.id === segmentId);
  if (!segment) {
    return [];
  }

  const tokens = splitTextTokens(segment.text);
  if (tokens.length <= 1) {
    return [];
  }

  const units: TranscriptChunkUnit[] = [];
  let startTokenIndex = 0;
  let currentText = "";

  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
    const token = tokens[tokenIndex] ?? "";
    const candidateText = currentText ? `${currentText} ${token}` : token;
    if (currentText && estimateTranscriptPlanningTokens(candidateText) > targetTokens) {
      units.push(createTextUnitForTokenRange(segment, tokens.length, startTokenIndex, tokenIndex));
      startTokenIndex = tokenIndex;
      currentText = token;
      continue;
    }

    currentText = candidateText;
  }

  if (currentText) {
    units.push(createTextUnitForTokenRange(segment, tokens.length, startTokenIndex, tokens.length));
  }

  return units.length > 1 ? units : [];
}

function createTextUnitForTokenRange(
  segment: TranscriptSegment,
  tokenCount: number,
  startTokenIndex: number,
  endTokenIndex: number,
): TranscriptChunkUnit {
  const duration = Math.max(0, segment.end - segment.start);
  const startRatio = tokenCount > 0 ? startTokenIndex / tokenCount : 0;
  const endRatio = tokenCount > 0 ? endTokenIndex / tokenCount : 1;
  const start = roundTime(segment.start + duration * startRatio);
  const end = endTokenIndex >= tokenCount ? roundTime(segment.end) : roundTime(segment.start + duration * endRatio);

  return {
    segmentIds: [segment.id],
    wordIds: [],
    start,
    end: Math.max(end, start),
  };
}

function createWordLevelChunkUnits(
  transcript: TranscriptDocument,
  unit: TranscriptChunkUnit,
): readonly TranscriptChunkUnit[] {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const segmentIdsByWordId = new Map<string, string[]>();
  for (const segment of transcript.segments) {
    for (const wordId of segment.wordIds) {
      const segmentIds = segmentIdsByWordId.get(wordId) ?? [];
      segmentIds.push(segment.id);
      segmentIdsByWordId.set(wordId, segmentIds);
    }
  }

  return unit.wordIds
    .map((wordId) => wordsById.get(wordId))
    .filter((word): word is TranscriptWord => Boolean(word))
    .sort((first, second) => first.start - second.start || first.end - second.end)
    .map((word) => ({
      segmentIds: resolveWordLevelUnitSegmentIds(word, unit, segmentIdsByWordId),
      wordIds: [word.id],
      start: roundTime(word.start),
      end: roundTime(word.end),
    }));
}

function resolveWordLevelUnitSegmentIds(
  word: TranscriptWord,
  unit: TranscriptChunkUnit,
  segmentIdsByWordId: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const unitSegmentIds = new Set(unit.segmentIds);
  const segmentIds: string[] = [];
  if (word.segmentId && unitSegmentIds.has(word.segmentId)) {
    segmentIds.push(word.segmentId);
  }

  for (const segmentId of segmentIdsByWordId.get(word.id) ?? []) {
    if (unitSegmentIds.has(segmentId) && !segmentIds.includes(segmentId)) {
      segmentIds.push(segmentId);
    }
  }

  return segmentIds;
}

function findNextChunkStartIndex(
  units: readonly TranscriptChunkUnit[],
  startIndex: number,
  endIndex: number,
  chunkEnd: number,
  overlapSeconds: number,
) {
  if (overlapSeconds <= 0 || endIndex <= startIndex + 1) {
    return endIndex;
  }

  const overlapStart = chunkEnd - overlapSeconds;
  const overlapIndex = units.findIndex((unit, index) => index >= startIndex && index < endIndex && unit.end > overlapStart);
  if (overlapIndex < 0) {
    return endIndex;
  }

  return Math.min(Math.max(overlapIndex, startIndex + 1), endIndex);
}

function buildChunkTranscriptText(
  segments: readonly TranscriptSegment[],
  words: readonly TranscriptWord[],
  selectedSegmentIds: ReadonlySet<string>,
) {
  const segmentText = segments.map((segment) => segment.text).join(" ").trim();
  const unsegmentedText = words
    .filter((word) => !word.segmentId || !selectedSegmentIds.has(word.segmentId))
    .map((word) => word.text)
    .join(" ")
    .trim();

  return [segmentText, unsegmentedText].filter(Boolean).join(" ").trim();
}

function buildChunkSegmentText(
  segment: TranscriptSegment,
  selectedWords: readonly TranscriptWord[],
  allSegmentWords: readonly TranscriptWord[],
  chunk: Pick<TranscriptChunkPlan, "start" | "end">,
) {
  const coversSegmentTime = chunk.start <= roundTime(segment.start) && chunk.end >= roundTime(segment.end);
  if (selectedWords.length === 0) {
    if (allSegmentWords.length === 0 && !coversSegmentTime) {
      return sliceSegmentTextByTime(segment, chunk.start, chunk.end) || segment.text;
    }

    return segment.text;
  }

  const coversAllKnownWords = allSegmentWords.length > 0 && selectedWords.length === allSegmentWords.length;
  if (coversAllKnownWords && coversSegmentTime) {
    return segment.text;
  }

  return selectedWords.map((word) => word.text).join(" ").trim() || segment.text;
}

function sliceSegmentTextByTime(segment: TranscriptSegment, start: number, end: number) {
  const tokens = splitTextTokens(segment.text);
  if (tokens.length <= 1) {
    return segment.text;
  }

  const duration = Math.max(0, segment.end - segment.start);
  if (duration <= 0) {
    return segment.text;
  }

  const startRatio = clamp((start - segment.start) / duration, 0, 1);
  const endRatio = clamp((end - segment.start) / duration, 0, 1);
  const startIndex = Math.min(tokens.length - 1, Math.max(0, Math.floor(startRatio * tokens.length)));
  const endIndex = Math.min(tokens.length, Math.max(startIndex + 1, Math.ceil(endRatio * tokens.length)));
  return tokens.slice(startIndex, endIndex).join(" ").trim();
}

function splitTextTokens(text: string) {
  return text.trim().match(/\S+/g) ?? [];
}

function segmentWordsForTokenEstimate(
  segment: TranscriptSegment,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  wordsBySegmentId: ReadonlyMap<string, readonly TranscriptWord[]>,
) {
  const referencedWords = segment.wordIds
    .map((wordId) => wordsById.get(wordId))
    .filter((word): word is TranscriptWord => Boolean(word));
  return referencedWords.length > 0 ? referencedWords : wordsBySegmentId.get(segment.id) ?? [];
}

function estimateSerializedSegmentTokens(
  segment: TranscriptSegment,
  text: string,
  words: readonly TranscriptWord[],
  model?: string,
) {
  return estimateTranscriptPlanningTokens(
    JSON.stringify({
      segmentId: segment.id,
      start: roundTime(segment.start),
      end: roundTime(segment.end),
      speakerId: segment.speakerId,
      text,
      words: words.map((word) => serializedWordForTokenEstimate(word, segment.speakerId)),
    }),
    model,
  );
}

function estimateSerializedWordTokens(word: TranscriptWord, fallbackSpeakerId?: string, model?: string) {
  return estimateTranscriptPlanningTokens(JSON.stringify(serializedWordForTokenEstimate(word, fallbackSpeakerId)), model);
}

function serializedWordForTokenEstimate(word: TranscriptWord, fallbackSpeakerId?: string) {
  return {
    wordId: word.id,
    start: roundTime(word.start),
    end: roundTime(word.end),
    text: word.text,
    speakerId: word.speakerId ?? fallbackSpeakerId,
  };
}

function referencedSegmentWords(segment: TranscriptSegment, wordsById: ReadonlyMap<string, TranscriptWord>) {
  return segment.wordIds.map((wordId) => wordsById.get(wordId)).filter((word): word is TranscriptWord => Boolean(word));
}

function segmentWordsForPlanning(segment: TranscriptSegment, words: readonly TranscriptWord[]) {
  return words.map((word) => wordForPlanning(word, segment.speakerId));
}

function wordForPlanning(word: TranscriptWord, fallbackSpeakerId?: string) {
  return {
    wordId: word.id,
    start: roundTime(word.start),
    end: roundTime(word.end),
    text: word.text,
    speakerId: word.speakerId ?? fallbackSpeakerId,
  };
}

function groupWordsBySegmentId(words: readonly TranscriptWord[]) {
  const wordsBySegmentId = new Map<string, TranscriptWord[]>();
  for (const word of words) {
    if (!word.segmentId) {
      continue;
    }

    const segmentWords = wordsBySegmentId.get(word.segmentId) ?? [];
    segmentWords.push(word);
    wordsBySegmentId.set(word.segmentId, segmentWords);
  }

  return wordsBySegmentId;
}

function resolveSafetyMarginTokens(
  contextWindowTokens: number,
  chunking: TranscriptChunkingOptions | undefined,
) {
  const explicitMargin = positiveInteger(chunking?.safetyMarginTokens);
  if (explicitMargin !== null) {
    return Math.min(explicitMargin, Math.max(0, contextWindowTokens - MIN_AVAILABLE_INPUT_TOKENS));
  }

  const ratio = normalizeNonNegativeNumber(chunking?.safetyMarginRatio, DEFAULT_SAFETY_MARGIN_RATIO);
  const margin = Math.max(256, Math.ceil(contextWindowTokens * ratio));
  return Math.min(margin, Math.max(0, contextWindowTokens - MIN_AVAILABLE_INPUT_TOKENS));
}

function includesAny(value: string, needles: readonly string[]) {
  return needles.some((needle) => value.includes(needle));
}

function normalizeNonNegativeNumber(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function positiveIntegerOrFallback(value: number | undefined, fallback: number) {
  return positiveInteger(value) ?? fallback;
}

function positiveInteger(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.ceil(value) : null;
}

function unique(values: readonly string[]) {
  return [...new Set(values)];
}

function roundTime(value: number) {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
