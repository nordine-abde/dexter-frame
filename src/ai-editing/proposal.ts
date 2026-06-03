import type { TranscriptDocument, TranscriptSegment, TranscriptWord } from "../transcription";
import type { AiEditKeepRange, AiEditProposal, AiEditResolvedRange, AiEditTranscriptChunkPlan } from "./types";
import { AiEditingError } from "./types";

const RANGE_TIME_TOLERANCE_SECONDS = 2;
const TIME_EPSILON_SECONDS = 1e-6;
const MAX_LABEL_LENGTH = 96;

export const DEFAULT_AI_EDITING_SYSTEM_PROMPT = [
  "You are Dexter Frame's AI editing planner.",
  "Return only valid JSON that matches the requested schema.",
  "Your job is to propose transcript ranges to KEEP for a rough cut.",
  "Prefer the best take when repeated takes appear.",
  "Follow spoken edit commands such as cut here, remove this, keep this, let me say that again, or similar retake markers.",
  "Do not keep explicit edit command phrases unless they are part of the intended final video.",
  "Keep the result coherent and avoid tiny isolated fragments unless the user explicitly asks for them.",
  "Use word ids when available. Use segment ids only when word ids are not enough.",
  "Timestamps are advisory only; transcript ids are the canonical edit references.",
].join("\n");

export interface BuildAiEditUserContentOptions {
  readonly chunk?: AiEditTranscriptChunkPlan;
}

export function buildAiEditUserContent(
  transcript: TranscriptDocument,
  userPrompt: string,
  options: BuildAiEditUserContentOptions = {},
): string {
  return JSON.stringify(
    {
      task: "Create an editable transcript-based video rough cut.",
      outputSchema: {
        transcriptId: transcript.id,
        sourceAssetId: transcript.sourceAssetId,
        title: "Short proposal title",
        summary: "Brief explanation of the rough cut",
        keepRanges: [
          {
            startWordId: "preferred when words are available",
            endWordId: "preferred when words are available",
            startSegmentId: "fallback",
            endSegmentId: "fallback",
            approximateStart: 0,
            approximateEnd: 0,
            reason: "Why this range should stay",
            confidence: 0.85,
          },
        ],
        rejectedRanges: [
          {
            startWordId: "optional",
            endWordId: "optional",
            startSegmentId: "optional",
            endSegmentId: "optional",
            approximateStart: 0,
            approximateEnd: 0,
            reason: "Why this range should be removed",
          },
        ],
        warnings: ["Optional uncertainty notes"],
      },
      ...(options.chunk
        ? {
            chunk: {
              id: options.chunk.id,
              index: options.chunk.index,
              total: options.chunk.total,
              start: options.chunk.start,
              end: options.chunk.end,
              instruction:
                "Analyze only this transcript chunk. Segment ids, word ids, and timestamps are original transcript references. Adjacent chunks may overlap; do not invent ids.",
            },
          }
        : {}),
      userPrompt: userPrompt.trim(),
      transcript: serializeTranscriptForAiEdit(transcript),
    },
    null,
    2,
  );
}

export function normalizeAiEditProposal(value: unknown, transcript: TranscriptDocument): AiEditProposal {
  if (!isRecord(value)) {
    throw new AiEditingError("invalid_response", "AI edit response was not a JSON object.", value);
  }

  const transcriptId = readString(value.transcriptId) || transcript.id;
  const sourceAssetId = readString(value.sourceAssetId) || transcript.sourceAssetId;
  if (transcriptId !== transcript.id) {
    throw new AiEditingError("invalid_response", "AI edit proposal references a different transcript.");
  }

  if (sourceAssetId !== transcript.sourceAssetId) {
    throw new AiEditingError("invalid_response", "AI edit proposal references a different source asset.");
  }

  const keepRanges = Array.isArray(value.keepRanges) ? value.keepRanges.map(normalizeKeepRange).filter(isAiEditKeepRange) : [];
  if (keepRanges.length === 0) {
    throw new AiEditingError("empty_proposal", "AI edit did not return any usable keep ranges.");
  }

  return {
    transcriptId,
    sourceAssetId,
    title: readString(value.title) || "AI edit proposal",
    summary: readString(value.summary) || "Generated transcript-based rough cut.",
    keepRanges,
    rejectedRanges: Array.isArray(value.rejectedRanges) ? value.rejectedRanges.filter(isRecord).map((range) => ({ ...range })) : undefined,
    warnings: Array.isArray(value.warnings) ? value.warnings.map(readString).filter((warning) => warning.length > 0) : undefined,
  };
}

export function resolveAiEditProposalRanges(
  transcript: TranscriptDocument,
  proposal: AiEditProposal,
): { readonly ranges: readonly AiEditResolvedRange[]; readonly warnings: readonly string[] } {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const segmentsById = new Map(transcript.segments.map((segment) => [segment.id, segment]));
  const warnings = [...(proposal.warnings ?? [])];
  const resolvedRanges: AiEditResolvedRange[] = [];

  for (const range of proposal.keepRanges) {
    const resolved = resolveKeepRange(transcript, range, wordsById, segmentsById, warnings);
    if (!resolved) {
      continue;
    }

    resolvedRanges.push(resolved);
  }

  const mergedRanges = mergeResolvedRanges(resolvedRanges);
  if (mergedRanges.length === 0) {
    throw new AiEditingError("empty_proposal", "AI edit ranges could not be resolved against this transcript.");
  }

  return {
    ranges: mergedRanges,
    warnings,
  };
}

export function parseAiEditJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new AiEditingError("invalid_response", "AI edit response was empty.");
  }

  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonText = fencedMatch?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(jsonText);
  } catch (error) {
    const firstBrace = jsonText.indexOf("{");
    const lastBrace = jsonText.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(jsonText.slice(firstBrace, lastBrace + 1));
      } catch {
        // Fall through to the canonical parse error below.
      }
    }

    throw new AiEditingError("invalid_response", "AI edit response was not valid JSON.", error);
  }
}

export function serializeTranscriptForAiEdit(transcript: TranscriptDocument) {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const wordsBySegmentId = new Map<string, TranscriptWord[]>();
  const segmentIds = new Set(transcript.segments.map((segment) => segment.id));
  for (const word of transcript.words) {
    if (!word.segmentId) {
      continue;
    }

    const words = wordsBySegmentId.get(word.segmentId) ?? [];
    words.push(word);
    wordsBySegmentId.set(word.segmentId, words);
  }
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
      words: segmentWordsForAi(segment, wordsBySegmentId.get(segment.id) ?? referencedSegmentWords(segment, wordsById)),
    })),
    ...(unsegmentedWords.length > 0 ? { unsegmentedWords: unsegmentedWords.map((word) => wordForAi(word)) } : {}),
  };
}

function referencedSegmentWords(segment: TranscriptSegment, wordsById: ReadonlyMap<string, TranscriptWord>) {
  return segment.wordIds.map((wordId) => wordsById.get(wordId)).filter((word): word is TranscriptWord => Boolean(word));
}

function segmentWordsForAi(segment: TranscriptSegment, words: readonly TranscriptWord[]) {
  return words.map((word) => wordForAi(word, segment.speakerId));
}

function wordForAi(word: TranscriptWord, fallbackSpeakerId?: string) {
  return {
    wordId: word.id,
    start: roundTime(word.start),
    end: roundTime(word.end),
    text: word.text,
    speakerId: word.speakerId ?? fallbackSpeakerId,
  };
}

function normalizeKeepRange(value: unknown): AiEditKeepRange | null {
  if (!isRecord(value)) {
    return null;
  }

  const range: AiEditKeepRange = {};
  assignOptionalString(range, "startWordId", value.startWordId);
  assignOptionalString(range, "endWordId", value.endWordId);
  assignOptionalString(range, "startSegmentId", value.startSegmentId);
  assignOptionalString(range, "endSegmentId", value.endSegmentId);
  assignOptionalNumber(range, "approximateStart", value.approximateStart);
  assignOptionalNumber(range, "approximateEnd", value.approximateEnd);
  assignOptionalString(range, "reason", value.reason);
  assignOptionalNumber(range, "confidence", value.confidence);
  return range;
}

function resolveKeepRange(
  transcript: TranscriptDocument,
  range: AiEditKeepRange,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  segmentsById: ReadonlyMap<string, TranscriptSegment>,
  warnings: string[],
): AiEditResolvedRange | null {
  const wordStart = range.startWordId ? wordsById.get(range.startWordId) : undefined;
  const wordEnd = range.endWordId ? wordsById.get(range.endWordId) : undefined;
  const segmentStart = range.startSegmentId ? segmentsById.get(range.startSegmentId) : undefined;
  const segmentEnd = range.endSegmentId ? segmentsById.get(range.endSegmentId) : undefined;

  let start: number | undefined;
  let end: number | undefined;
  let resolvedFromSegmentOnly = false;

  if (wordStart && wordEnd) {
    start = Math.min(wordStart.start, wordEnd.start);
    end = Math.max(wordStart.end, wordEnd.end);
  } else if (segmentStart && segmentEnd) {
    start = Math.min(segmentStart.start, segmentEnd.start);
    end = Math.max(segmentStart.end, segmentEnd.end);
    resolvedFromSegmentOnly = true;
  } else if (wordStart) {
    start = wordStart.start;
    end = wordStart.end;
  } else if (segmentStart) {
    start = segmentStart.start;
    end = segmentStart.end;
    resolvedFromSegmentOnly = true;
  }

  if ((start === undefined || end === undefined) && hasUsableApproximateRange(range)) {
    start = range.approximateStart;
    end = range.approximateEnd;
    warnings.push("Used advisory timestamps for one AI range because transcript ids were missing or invalid.");
  }

  if (start === undefined || end === undefined) {
    warnings.push("Dropped one AI range because its transcript references could not be resolved.");
    return null;
  }

  if (resolvedFromSegmentOnly && hasUsableApproximateRange(range)) {
    const approximateStart = clampTime(Math.min(range.approximateStart, range.approximateEnd), transcript.sourceDuration);
    const approximateEnd = clampTime(Math.max(range.approximateStart, range.approximateEnd), transcript.sourceDuration);
    const referenceStart = Math.min(start, end);
    const referenceEnd = Math.max(start, end);
    if (
      approximateEnd - approximateStart > TIME_EPSILON_SECONDS &&
      approximateStart >= referenceStart - RANGE_TIME_TOLERANCE_SECONDS &&
      approximateEnd <= referenceEnd + RANGE_TIME_TOLERANCE_SECONDS
    ) {
      start = approximateStart;
      end = approximateEnd;
    }
  }

  if (hasUsableApproximateRange(range)) {
    const startDelta = Math.abs(start - range.approximateStart);
    const endDelta = Math.abs(end - range.approximateEnd);
    if (startDelta > RANGE_TIME_TOLERANCE_SECONDS || endDelta > RANGE_TIME_TOLERANCE_SECONDS) {
      warnings.push("One AI range had advisory timestamps that differed from transcript ids and was resolved from ids.");
    }
  }

  const clampedStart = clampTime(Math.min(start, end), transcript.sourceDuration);
  const clampedEnd = clampTime(Math.max(start, end), transcript.sourceDuration);
  if (clampedEnd - clampedStart <= TIME_EPSILON_SECONDS) {
    warnings.push("Dropped one AI range because it was empty after validation.");
    return null;
  }

  return {
    start: clampedStart,
    end: clampedEnd,
    label: labelForRange(transcript, clampedStart, clampedEnd),
    reason: range.reason,
    confidence: range.confidence,
  };
}

function mergeResolvedRanges(ranges: readonly AiEditResolvedRange[]): readonly AiEditResolvedRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: AiEditResolvedRange[] = [];

  for (const range of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous || previous.end + TIME_EPSILON_SECONDS < range.start) {
      merged.push(range);
      continue;
    }

    const reason = mergeText(previous.reason, range.reason, 180);
    const label = mergeText(previous.label, range.label, MAX_LABEL_LENGTH) ?? previous.label;
    merged[merged.length - 1] = {
      start: previous.start,
      end: Math.max(previous.end, range.end),
      label,
      reason,
      confidence: averageConfidence(previous.confidence, range.confidence),
    };
  }

  return merged;
}

function labelForRange(transcript: TranscriptDocument, start: number, end: number) {
  const text = transcript.words
    .filter((word) => word.start < end + TIME_EPSILON_SECONDS && word.end > start - TIME_EPSILON_SECONDS)
    .map((word) => word.text)
    .join(" ")
    .trim();

  return (text || `${roundTime(start)}-${roundTime(end)}`).slice(0, MAX_LABEL_LENGTH);
}

function mergeText(first: string | undefined, second: string | undefined, maxLength: number) {
  const values = [first, second].map((value) => value?.trim()).filter((value): value is string => Boolean(value));
  const unique = values.filter((value, index) => values.findIndex((item) => item === value || item.includes(value)) === index);
  return unique.join(" ").slice(0, maxLength).trim() || undefined;
}

function averageConfidence(first: number | undefined, second: number | undefined) {
  if (first === undefined) {
    return second;
  }

  if (second === undefined) {
    return first;
  }

  return (first + second) / 2;
}

function hasUsableApproximateRange(range: AiEditKeepRange): range is AiEditKeepRange & { approximateStart: number; approximateEnd: number } {
  const { approximateStart, approximateEnd } = range;
  return (
    typeof approximateStart === "number" &&
    typeof approximateEnd === "number" &&
    Number.isFinite(approximateStart) &&
    Number.isFinite(approximateEnd) &&
    approximateEnd > approximateStart
  );
}

function clampTime(time: number, duration: number) {
  return Math.min(Math.max(time, 0), Math.max(duration, 0));
}

function roundTime(value: number) {
  return Math.round(value * 1000) / 1000;
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function assignOptionalString<TObject extends object, TKey extends string>(
  target: TObject,
  key: TKey,
  value: unknown,
): asserts target is TObject & Record<TKey, string> {
  if (typeof value === "string" && value.trim()) {
    Object.assign(target, { [key]: value.trim() });
  }
}

function assignOptionalNumber<TObject extends object, TKey extends string>(
  target: TObject,
  key: TKey,
  value: unknown,
): asserts target is TObject & Record<TKey, number> {
  if (typeof value === "number" && Number.isFinite(value)) {
    Object.assign(target, { [key]: value });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAiEditKeepRange(value: AiEditKeepRange | null): value is AiEditKeepRange {
  return value !== null;
}
