import type { TranscriptDocument, TranscriptSegment, TranscriptWord } from "../transcription";
import type {
  AiClipCandidate,
  AiClipProposal,
  AiClipResolvedCandidate,
  AiClipResolvedRange,
  AiClipSourceRange,
  AiClipTranscriptChunkPlan,
} from "./types";
import { AiClippingError } from "./types";

const RANGE_TIME_TOLERANCE_SECONDS = 2;
const TIME_EPSILON_SECONDS = 1e-6;
const MAX_LABEL_LENGTH = 96;
const MAX_REASON_LENGTH = 220;

export const DEFAULT_AI_CLIPPING_SYSTEM_PROMPT = [
  "You are Dexter Frame's AI clipping planner.",
  "Return only valid JSON that matches the requested schema.",
  "Your job is to propose multiple short-form clip candidates from one transcript.",
  "Rank the strongest candidates first.",
  "Each candidate must be independently usable and include one or more source ranges.",
  "Prefer concise, coherent clips with complete thoughts, strong hooks, clear payoff, or useful standalone insight.",
  "Use multiple source ranges inside one candidate only when those ranges belong to the same final clip.",
  "Do not merge or deduplicate ranges across different candidates; candidates may overlap when they represent different clip ideas.",
  "Use word ids when available. Use segment ids only when word ids are not enough.",
  "Timestamps are advisory only; transcript ids are the canonical clipping references.",
].join("\n");

export interface BuildAiClipUserContentOptions {
  readonly chunk?: AiClipTranscriptChunkPlan;
}

export function buildAiClipUserContent(
  transcript: TranscriptDocument,
  userPrompt: string,
  options: BuildAiClipUserContentOptions = {},
): string {
  return JSON.stringify(
    {
      task: "Create transcript-based short-form clip candidates.",
      outputSchema: {
        transcriptId: transcript.id,
        sourceAssetId: transcript.sourceAssetId,
        clips: [
          {
            id: "clip-1",
            title: "Short clip title",
            summary: "What this clip contains",
            reason: "Why this is a strong standalone clip",
            platform: "optional target platform such as YouTube Shorts, TikTok, Reels, or general",
            aspectRatio: "optional target aspect ratio such as 9:16, 1:1, or 16:9",
            durationSeconds: 45,
            sourceRanges: [
              {
                startWordId: "preferred when words are available",
                endWordId: "preferred when words are available",
                startSegmentId: "fallback",
                endSegmentId: "fallback",
                approximateStart: 0,
                approximateEnd: 0,
                reason: "Why this source range belongs in the candidate",
                confidence: 0.85,
              },
            ],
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
      transcript: serializeTranscriptForAiClip(transcript),
    },
    null,
    2,
  );
}

export function normalizeAiClipProposal(value: unknown, transcript: TranscriptDocument): AiClipProposal {
  if (!isRecord(value)) {
    throw new AiClippingError("invalid_response", "AI clipping response was not a JSON object.", value);
  }

  const transcriptId = readString(value.transcriptId) || transcript.id;
  const sourceAssetId = readString(value.sourceAssetId) || transcript.sourceAssetId;
  if (transcriptId !== transcript.id) {
    throw new AiClippingError("invalid_response", "AI clipping proposal references a different transcript.");
  }

  if (sourceAssetId !== transcript.sourceAssetId) {
    throw new AiClippingError("invalid_response", "AI clipping proposal references a different source asset.");
  }

  const rawClips = Array.isArray(value.clips) ? value.clips : Array.isArray(value.candidates) ? value.candidates : [];
  const clips = ensureUniqueClipIds(rawClips.map(normalizeClipCandidate).filter(isAiClipCandidate));
  if (clips.length === 0) {
    throw new AiClippingError("empty_proposal", "AI clipping did not return any usable clip candidates.");
  }

  return {
    transcriptId,
    sourceAssetId,
    clips,
    warnings: Array.isArray(value.warnings) ? value.warnings.map(readString).filter((warning) => warning.length > 0) : undefined,
  };
}

export function resolveAiClipProposalClips(
  transcript: TranscriptDocument,
  proposal: AiClipProposal,
): { readonly clips: readonly AiClipResolvedCandidate[]; readonly warnings: readonly string[] } {
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const segmentsById = new Map(transcript.segments.map((segment) => [segment.id, segment]));
  const warnings = [...(proposal.warnings ?? [])];
  const resolvedClips: AiClipResolvedCandidate[] = [];

  for (const candidate of proposal.clips) {
    const resolved = resolveClipCandidate(transcript, candidate, wordsById, segmentsById, warnings);
    if (!resolved) {
      continue;
    }

    resolvedClips.push(resolved);
  }

  if (resolvedClips.length === 0) {
    throw new AiClippingError("empty_proposal", "AI clipping candidates could not be resolved against this transcript.");
  }

  return {
    clips: resolvedClips,
    warnings,
  };
}

export function parseAiClipJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new AiClippingError("invalid_response", "AI clipping response was empty.");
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

    throw new AiClippingError("invalid_response", "AI clipping response was not valid JSON.", error);
  }
}

export function serializeTranscriptForAiClip(transcript: TranscriptDocument) {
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

function normalizeClipCandidate(value: unknown, index: number): AiClipCandidate | null {
  if (!isRecord(value)) {
    return null;
  }

  const rawRanges = Array.isArray(value.sourceRanges) ? value.sourceRanges : Array.isArray(value.ranges) ? value.ranges : [];
  const sourceRanges = rawRanges.map(normalizeSourceRange).filter(isAiClipSourceRange);
  if (sourceRanges.length === 0) {
    return null;
  }

  const candidate: AiClipCandidate = {
    id: readString(value.id) || `clip-${index + 1}`,
    title: readString(value.title) || `Clip ${index + 1}`,
    summary: readString(value.summary) || "Generated transcript-based clip candidate.",
    reason: readString(value.reason) || "Selected as a standalone clip candidate.",
    sourceRanges,
  };

  assignOptionalString(candidate, "platform", value.platform);
  assignOptionalString(candidate, "aspectRatio", value.aspectRatio);
  assignOptionalNumber(candidate, "durationSeconds", value.durationSeconds ?? value.duration);
  return candidate;
}

function normalizeSourceRange(value: unknown): AiClipSourceRange | null {
  if (!isRecord(value)) {
    return null;
  }

  const range: AiClipSourceRange = {};
  assignOptionalString(range, "startWordId", value.startWordId);
  assignOptionalString(range, "endWordId", value.endWordId);
  assignOptionalString(range, "startSegmentId", value.startSegmentId);
  assignOptionalString(range, "endSegmentId", value.endSegmentId);
  assignOptionalNumber(range, "approximateStart", value.approximateStart);
  assignOptionalNumber(range, "approximateEnd", value.approximateEnd);
  assignOptionalString(range, "reason", value.reason);
  assignOptionalNumber(range, "confidence", value.confidence);

  return hasRangeReference(range) || hasUsableApproximateRange(range) ? range : null;
}

function resolveClipCandidate(
  transcript: TranscriptDocument,
  candidate: AiClipCandidate,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  segmentsById: ReadonlyMap<string, TranscriptSegment>,
  warnings: string[],
): AiClipResolvedCandidate | null {
  const resolvedRanges: AiClipResolvedRange[] = [];

  for (const range of candidate.sourceRanges) {
    const resolved = resolveSourceRange(transcript, range, wordsById, segmentsById, warnings);
    if (!resolved) {
      continue;
    }

    resolvedRanges.push(resolved);
  }

  const sourceRanges = mergeResolvedRanges(resolvedRanges);
  if (sourceRanges.length === 0) {
    warnings.push(`Dropped AI clip '${candidate.id}' because none of its source ranges could be resolved.`);
    return null;
  }

  return {
    id: candidate.id,
    title: candidate.title,
    summary: candidate.summary,
    reason: candidate.reason,
    transcriptId: transcript.id,
    sourceAssetId: transcript.sourceAssetId,
    platform: candidate.platform,
    aspectRatio: candidate.aspectRatio,
    durationSeconds: candidate.durationSeconds,
    resolvedDuration: roundTime(sourceRanges.reduce((duration, range) => duration + range.end - range.start, 0)),
    sourceRanges,
    origin: candidate.origin,
  };
}

function resolveSourceRange(
  transcript: TranscriptDocument,
  range: AiClipSourceRange,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  segmentsById: ReadonlyMap<string, TranscriptSegment>,
  warnings: string[],
): AiClipResolvedRange | null {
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
  } else if (wordEnd) {
    start = wordEnd.start;
    end = wordEnd.end;
  } else if (segmentStart) {
    start = segmentStart.start;
    end = segmentStart.end;
    resolvedFromSegmentOnly = true;
  } else if (segmentEnd) {
    start = segmentEnd.start;
    end = segmentEnd.end;
    resolvedFromSegmentOnly = true;
  }

  if ((start === undefined || end === undefined) && hasUsableApproximateRange(range)) {
    start = range.approximateStart;
    end = range.approximateEnd;
    warnings.push("Used advisory timestamps for one AI clip range because transcript ids were missing or invalid.");
  }

  if (start === undefined || end === undefined) {
    warnings.push("Dropped one AI clip range because its transcript references could not be resolved.");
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
      warnings.push("One AI clip range had advisory timestamps that differed from transcript ids and was resolved from ids.");
    }
  }

  const clampedStart = clampTime(Math.min(start, end), transcript.sourceDuration);
  const clampedEnd = clampTime(Math.max(start, end), transcript.sourceDuration);
  if (clampedEnd - clampedStart <= TIME_EPSILON_SECONDS) {
    warnings.push("Dropped one AI clip range because it was empty after validation.");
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

function mergeResolvedRanges(ranges: readonly AiClipResolvedRange[]): readonly AiClipResolvedRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: AiClipResolvedRange[] = [];

  for (const range of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous || previous.end + TIME_EPSILON_SECONDS < range.start) {
      merged.push(range);
      continue;
    }

    const reason = mergeText(previous.reason, range.reason, MAX_REASON_LENGTH);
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
  const wordText = transcript.words
    .filter((word) => word.start < end + TIME_EPSILON_SECONDS && word.end > start - TIME_EPSILON_SECONDS)
    .map((word) => word.text)
    .join(" ")
    .trim();
  const segmentText = transcript.segments
    .filter((segment) => segment.start < end + TIME_EPSILON_SECONDS && segment.end > start - TIME_EPSILON_SECONDS)
    .map((segment) => segment.text)
    .join(" ")
    .trim();

  return (wordText || segmentText || `${roundTime(start)}-${roundTime(end)}`).slice(0, MAX_LABEL_LENGTH);
}

function ensureUniqueClipIds(clips: readonly AiClipCandidate[]): readonly AiClipCandidate[] {
  const seen = new Map<string, number>();

  return clips.map((clip, index) => {
    const baseId = clip.id || `clip-${index + 1}`;
    const count = seen.get(baseId) ?? 0;
    seen.set(baseId, count + 1);
    return count === 0 ? clip : { ...clip, id: `${baseId}-${count + 1}` };
  });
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

function hasRangeReference(range: AiClipSourceRange) {
  return Boolean(range.startWordId || range.endWordId || range.startSegmentId || range.endSegmentId);
}

function hasUsableApproximateRange(range: AiClipSourceRange): range is AiClipSourceRange & { approximateStart: number; approximateEnd: number } {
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

function isAiClipCandidate(value: AiClipCandidate | null): value is AiClipCandidate {
  return value !== null;
}

function isAiClipSourceRange(value: AiClipSourceRange | null): value is AiClipSourceRange {
  return value !== null;
}
