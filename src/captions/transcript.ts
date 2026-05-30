import type { CaptionCue } from "../engine/types";
import type { TranscriptDocument, TranscriptSegment, TranscriptWord } from "../transcription/types";
import { createCaptionStableId } from "./ids";
import {
  serializeCaptionCuesToSrt,
  serializeCaptionCuesToWebVtt,
  type CaptionSerializationOptions,
} from "./serialization";

const CAPTION_MAX_DURATION_SECONDS = 4.5;
const CAPTION_MAX_CHARACTERS = 72;
const CAPTION_MAX_WORDS = 12;
const CAPTION_FALLBACK_MAX_DURATION_SECONDS = 4;
const CAPTION_PAUSE_BREAK_SECONDS = 0.65;
const CAPTION_SOFT_MIN_DURATION_SECONDS = 1.1;
const CAPTION_SOFT_MIN_WORDS = 3;
const CAPTION_TIME_EPSILON_SECONDS = 0.001;

export function createSourceCaptionCuesFromTranscript(transcript: TranscriptDocument): readonly CaptionCue[] {
  const wordCues = createWordTimedCaptionCues(transcript);
  if (wordCues.length > 0) {
    return wordCues;
  }

  return createFallbackCaptionCuesFromSegments(transcript);
}

function createWordTimedCaptionCues(transcript: TranscriptDocument): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];
  const segments = [...transcript.segments].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const words = [...transcript.words]
    .filter((word) => word.text.trim() && word.end > word.start)
    .sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const wordsById = new Map(words.map((word) => [word.id, word]));
  const consumedWordIds = new Set<string>();

  for (const segment of segments) {
    const segmentWords = resolveCaptionWordsForSegment(segment, words, wordsById, consumedWordIds);
    for (const word of segmentWords) {
      consumedWordIds.add(word.id);
    }

    cues.push(...createCaptionCuesForWords(transcript, segment, segmentWords));
  }

  return sortCaptionCues(cues);
}

function createFallbackCaptionCuesFromSegments(transcript: TranscriptDocument): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];
  const segments = [...transcript.segments].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));

  for (const segment of segments) {
    const text = normalizeCaptionText(segment.text);
    const start = Math.max(0, segment.start);
    const end = Math.max(start, segment.end);
    if (!text || end <= start) {
      continue;
    }

    for (const chunk of createEstimatedCaptionChunks(text, start, end)) {
      cues.push({
        id: createCaptionStableId("caption_cue", [transcript.id, segment.id, chunk.start, chunk.end, chunk.text]),
        start: chunk.start,
        end: chunk.end,
        text: chunk.text,
        hidden: false,
        source: {
          transcriptId: transcript.id,
          transcriptSegmentId: segment.id,
          sourceAssetId: transcript.sourceAssetId,
          sourceStart: chunk.start,
          sourceEnd: chunk.end,
        },
      });
    }
  }

  return sortCaptionCues(cues);
}

function resolveCaptionWordsForSegment(
  segment: TranscriptSegment,
  words: readonly TranscriptWord[],
  wordsById: ReadonlyMap<string, TranscriptWord>,
  consumedWordIds: ReadonlySet<string>,
): readonly TranscriptWord[] {
  const explicitWords = segment.wordIds
    .map((wordId) => wordsById.get(wordId))
    .filter((word): word is TranscriptWord => word !== undefined && !consumedWordIds.has(word.id));

  if (explicitWords.length > 0) {
    return explicitWords.sort(sortTranscriptWords);
  }

  const segmentIdWords = words.filter((word) => word.segmentId === segment.id && !consumedWordIds.has(word.id));
  if (segmentIdWords.length > 0) {
    return segmentIdWords.sort(sortTranscriptWords);
  }

  return words
    .filter((word) => {
      if (consumedWordIds.has(word.id)) {
        return false;
      }

      return word.end > segment.start + CAPTION_TIME_EPSILON_SECONDS && word.start < segment.end - CAPTION_TIME_EPSILON_SECONDS;
    })
    .sort(sortTranscriptWords);
}

function createCaptionCuesForWords(
  transcript: TranscriptDocument,
  segment: TranscriptSegment,
  words: readonly TranscriptWord[],
): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];
  let currentWords: TranscriptWord[] = [];

  for (const word of words) {
    if (currentWords.length > 0 && shouldBreakBeforeWord(currentWords, word)) {
      pushWordCue(cues, transcript, segment, currentWords);
      currentWords = [];
    }

    currentWords.push(word);

    if (shouldBreakAfterWords(currentWords)) {
      pushWordCue(cues, transcript, segment, currentWords);
      currentWords = [];
    }
  }

  pushWordCue(cues, transcript, segment, currentWords);
  return mergeTrailingShortCaptionCues(cues);
}

function pushWordCue(
  cues: CaptionCue[],
  transcript: TranscriptDocument,
  segment: TranscriptSegment,
  words: readonly TranscriptWord[],
): void {
  if (words.length === 0) {
    return;
  }

  const firstWord = words[0];
  const lastWord = words[words.length - 1];
  if (!firstWord || !lastWord) {
    return;
  }

  const text = joinCaptionWords(words);
  const start = roundCaptionTime(Math.max(0, firstWord.start));
  const end = roundCaptionTime(Math.max(start, lastWord.end));
  if (!text || end <= start) {
    return;
  }

  cues.push({
    id: createCaptionStableId("caption_cue", [transcript.id, segment.id, firstWord.id, lastWord.id, start, end, text]),
    start,
    end,
    text,
    hidden: false,
    source: {
      transcriptId: transcript.id,
      transcriptSegmentId: segment.id,
      transcriptWordIds: words.map((word) => word.id),
      sourceAssetId: transcript.sourceAssetId,
      sourceStart: start,
      sourceEnd: end,
    },
  });
}

function shouldBreakBeforeWord(currentWords: readonly TranscriptWord[], nextWord: TranscriptWord): boolean {
  const firstWord = currentWords[0];
  const lastWord = currentWords[currentWords.length - 1];
  if (!firstWord || !lastWord) {
    return false;
  }

  if (nextWord.start - lastWord.end >= CAPTION_PAUSE_BREAK_SECONDS) {
    return true;
  }

  if (nextWord.end - firstWord.start > CAPTION_MAX_DURATION_SECONDS) {
    return true;
  }

  if (currentWords.length >= CAPTION_MAX_WORDS) {
    return true;
  }

  const nextText = joinCaptionWords([...currentWords, nextWord]);
  return nextText.length > CAPTION_MAX_CHARACTERS;
}

function shouldBreakAfterWords(words: readonly TranscriptWord[]): boolean {
  const firstWord = words[0];
  const lastWord = words[words.length - 1];
  if (!firstWord || !lastWord) {
    return false;
  }

  const duration = lastWord.end - firstWord.start;
  const text = joinCaptionWords(words);
  if (words.length >= CAPTION_MAX_WORDS || duration >= CAPTION_MAX_DURATION_SECONDS || text.length >= CAPTION_MAX_CHARACTERS) {
    return true;
  }

  return hasStrongCaptionPunctuation(lastWord.text) && (words.length >= CAPTION_SOFT_MIN_WORDS || duration >= CAPTION_SOFT_MIN_DURATION_SECONDS);
}

function mergeTrailingShortCaptionCues(cues: readonly CaptionCue[]): readonly CaptionCue[] {
  const mergedCues: CaptionCue[] = [];

  for (const cue of cues) {
    const previousCue = mergedCues[mergedCues.length - 1];
    if (previousCue && shouldMergeShortCaptionCue(previousCue, cue)) {
      mergedCues[mergedCues.length - 1] = mergeCaptionCues(previousCue, cue);
      continue;
    }

    mergedCues.push(cue);
  }

  return mergedCues;
}

function shouldMergeShortCaptionCue(previousCue: CaptionCue, cue: CaptionCue): boolean {
  if (previousCue.source?.transcriptSegmentId !== cue.source?.transcriptSegmentId) {
    return false;
  }
  if (hasStrongCaptionPunctuation(previousCue.text)) {
    return false;
  }
  if (cue.start - previousCue.end >= CAPTION_PAUSE_BREAK_SECONDS) {
    return false;
  }

  const cueWordCount = cue.source?.transcriptWordIds?.length ?? cue.text.split(/\s+/).filter(Boolean).length;
  if (cueWordCount > 2) {
    return false;
  }

  const mergedText = normalizeCaptionText(`${previousCue.text} ${cue.text}`);
  const mergedWordCount =
    (previousCue.source?.transcriptWordIds?.length ?? previousCue.text.split(/\s+/).filter(Boolean).length) + cueWordCount;

  return (
    cue.end - previousCue.start <= CAPTION_MAX_DURATION_SECONDS &&
    mergedText.length <= CAPTION_MAX_CHARACTERS &&
    mergedWordCount <= CAPTION_MAX_WORDS
  );
}

function mergeCaptionCues(previousCue: CaptionCue, cue: CaptionCue): CaptionCue {
  const previousSource = previousCue.source;
  const cueSource = cue.source;
  const transcriptWordIds = [
    ...(previousSource?.transcriptWordIds ?? []),
    ...(cueSource?.transcriptWordIds ?? []),
  ];
  const text = normalizeCaptionText(`${previousCue.text} ${cue.text}`);

  return {
    ...previousCue,
    id: createCaptionStableId("caption_cue", [previousCue.id, cue.id, "merged", text]),
    end: cue.end,
    text,
    ...(previousSource === undefined
      ? {}
      : {
          source: {
            ...previousSource,
            ...(transcriptWordIds.length === 0 ? {} : { transcriptWordIds }),
            sourceEnd: cueSource?.sourceEnd ?? cue.end,
          },
        }),
  };
}

function createEstimatedCaptionChunks(
  text: string,
  segmentStart: number,
  segmentEnd: number,
): readonly { readonly start: number; readonly end: number; readonly text: string }[] {
  const words = text.split(/\s+/).map((word) => word.trim()).filter(Boolean);
  if (words.length === 0) {
    return [];
  }

  const duration = segmentEnd - segmentStart;
  const minimumGroupCount = Math.max(1, Math.ceil(duration / CAPTION_FALLBACK_MAX_DURATION_SECONDS));
  const targetWordsPerGroup = Math.max(1, Math.ceil(words.length / minimumGroupCount));
  const groups: string[][] = [];
  let currentWords: string[] = [];

  for (const word of words) {
    const candidate = [...currentWords, word];
    const candidateText = normalizeCaptionText(candidate.join(" "));
    const shouldStartNewGroup =
      currentWords.length > 0 &&
      ((groups.length < minimumGroupCount - 1 && currentWords.length >= targetWordsPerGroup) ||
        currentWords.length >= CAPTION_MAX_WORDS ||
        candidateText.length > CAPTION_MAX_CHARACTERS ||
        hasStrongCaptionPunctuation(currentWords[currentWords.length - 1] ?? ""));

    if (shouldStartNewGroup) {
      groups.push(currentWords);
      currentWords = [];
    }

    currentWords.push(word);
  }

  if (currentWords.length > 0) {
    groups.push(currentWords);
  }

  const groupDuration = duration / groups.length;

  return groups.map((group, index) => {
    const isLast = index === groups.length - 1;
    const start = roundCaptionTime(segmentStart + groupDuration * index);
    const end = roundCaptionTime(isLast ? segmentEnd : Math.min(segmentEnd, segmentStart + groupDuration * (index + 1)));

    return {
      start,
      end: Math.max(start, end),
      text: normalizeCaptionText(group.join(" ")),
    };
  }).filter((chunk) => chunk.text && chunk.end > chunk.start);
}

function joinCaptionWords(words: readonly TranscriptWord[]): string {
  return normalizeCaptionText(words.map((word) => word.text).join(" "));
}

function normalizeCaptionText(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?%])/g, "$1")
    .replace(/([([{])\s+/g, "$1")
    .replace(/\s+([)\]}])/g, "$1")
    .trim();
}

function hasStrongCaptionPunctuation(text: string): boolean {
  return /[.!?]$/.test(text.trim());
}

function sortTranscriptWords(a: TranscriptWord, b: TranscriptWord): number {
  return a.start - b.start || a.end - b.end || a.id.localeCompare(b.id);
}

function sortCaptionCues(cues: readonly CaptionCue[]): readonly CaptionCue[] {
  return [...cues].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
}

function roundCaptionTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function serializeTranscriptDocumentToWebVtt(
  transcript: TranscriptDocument,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToWebVtt(createSourceCaptionCuesFromTranscript(transcript), options);
}

export function serializeTranscriptDocumentToSrt(
  transcript: TranscriptDocument,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToSrt(createSourceCaptionCuesFromTranscript(transcript), options);
}
