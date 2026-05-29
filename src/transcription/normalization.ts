import {
  TranscriptionError,
  type TranscriptDocument,
  type TranscriptDocumentStatus,
  type TranscriptSegment,
  type TranscriptSourceChunk,
  type TranscriptSpeaker,
  type TranscriptWarning,
  type TranscriptWord,
  type TranscriptionProviderId,
} from "./types";

export interface NormalizeTranscriptTimeOptions {
  readonly sourceDuration?: number;
  readonly offsetSeconds?: number;
  readonly precision?: number;
}

export interface NormalizedTranscriptTimeRange {
  readonly start: number;
  readonly end: number;
}

export type TranscriptIdPart = string | number | boolean | null | undefined;

const DEFAULT_TIME_PRECISION = 6;

export function normalizeTranscriptDocument(document: TranscriptDocument): TranscriptDocument {
  const sourceDuration = normalizeSourceDuration(document.sourceDuration);
  const language = normalizeOptionalText(document.language);
  const detectedLanguage = normalizeOptionalText(document.detectedLanguage);

  return {
    id: normalizeIdentifier(document.id, "Transcript id"),
    sourceAssetId: normalizeIdentifier(document.sourceAssetId, "Transcript source asset id"),
    sourceAssetName: normalizeTranscriptText(document.sourceAssetName),
    sourceDuration,
    providerId: normalizeProviderId(document.providerId),
    modelId: normalizeIdentifier(document.modelId, "Transcript model id"),
    ...(language === undefined ? {} : { language }),
    ...(detectedLanguage === undefined ? {} : { detectedLanguage }),
    createdAt: normalizeIsoLikeString(document.createdAt, "Transcript createdAt"),
    status: normalizeStatus(document.status),
    text: normalizeTranscriptText(document.text),
    segments: document.segments.map((segment) => normalizeSegment(segment, sourceDuration)),
    words: document.words.map((word) => normalizeWord(word, sourceDuration)),
    speakers: document.speakers.map(normalizeSpeaker),
    warnings: document.warnings.map(normalizeWarning),
    sourceChunks: document.sourceChunks.map((chunk) => normalizeSourceChunk(chunk, sourceDuration)),
  };
}

export function normalizeTranscriptTime(value: number, options: NormalizeTranscriptTimeOptions = {}): number {
  const offset = options.offsetSeconds ?? 0;
  const shifted = assertFiniteNumber(value, "Transcript time") + assertFiniteNumber(offset, "Transcript time offset");
  const sourceDuration = options.sourceDuration === undefined ? undefined : normalizeSourceDuration(options.sourceDuration);
  const clamped = Math.max(0, sourceDuration === undefined ? shifted : Math.min(shifted, sourceDuration));

  return roundTime(clamped, options.precision ?? DEFAULT_TIME_PRECISION);
}

export function millisecondsToTranscriptSeconds(milliseconds: number, options: NormalizeTranscriptTimeOptions = {}): number {
  return normalizeTranscriptTime(assertFiniteNumber(milliseconds, "Transcript milliseconds") / 1000, options);
}

export function normalizeTranscriptTimeRange(
  start: number,
  end: number,
  options: NormalizeTranscriptTimeOptions = {},
): NormalizedTranscriptTimeRange {
  const normalizedStart = normalizeTranscriptTime(start, options);
  const normalizedEnd = normalizeTranscriptTime(end, options);

  return {
    start: normalizedStart,
    end: Math.max(normalizedStart, normalizedEnd),
  };
}

export function normalizeTranscriptText(value: string): string {
  return assertString(value, "Transcript text").normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function normalizeTranscriptWordText(value: string): string {
  return normalizeTranscriptText(value).toLocaleLowerCase("en-US");
}

export function normalizeTranscriptConfidence(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  return clamp(assertFiniteNumber(value, "Transcript confidence"), 0, 1);
}

export function createTranscriptStableId(prefix: string, parts: readonly TranscriptIdPart[]): string {
  const normalizedPrefix = normalizeIdPrefix(prefix);
  const payload = parts.map(formatIdPart).join("\u001f");

  return `${normalizedPrefix}_${fnv1a(payload)}`;
}

export function createTranscriptSegmentId(
  documentId: string,
  index: number,
  start: number,
  end: number,
  text: string,
): string {
  return createTranscriptStableId("segment", [documentId, index, start, end, text]);
}

export function createTranscriptWordId(
  documentId: string,
  index: number,
  start: number,
  end: number,
  text: string,
): string {
  return createTranscriptStableId("word", [documentId, index, start, end, text]);
}

export function createTranscriptSourceChunkId(
  documentId: string,
  index: number,
  sourceStart: number,
  sourceEnd: number,
  providerJobId?: string,
): string {
  return createTranscriptStableId("chunk", [documentId, index, sourceStart, sourceEnd, providerJobId]);
}

function normalizeSegment(segment: TranscriptSegment, sourceDuration: number): TranscriptSegment {
  const range = normalizeTranscriptTimeRange(segment.start, segment.end, { sourceDuration });
  const speakerId = normalizeOptionalIdentifier(segment.speakerId, "Transcript segment speaker id");
  const confidence = normalizeTranscriptConfidence(segment.confidence);

  return {
    id: normalizeIdentifier(segment.id, "Transcript segment id"),
    start: range.start,
    end: range.end,
    text: normalizeTranscriptText(segment.text),
    ...(speakerId === undefined ? {} : { speakerId }),
    ...(confidence === undefined ? {} : { confidence }),
    wordIds: segment.wordIds.map((wordId) => normalizeIdentifier(wordId, "Transcript segment word id")),
  };
}

function normalizeWord(word: TranscriptWord, sourceDuration: number): TranscriptWord {
  const range = normalizeTranscriptTimeRange(word.start, word.end, { sourceDuration });
  const segmentId = normalizeOptionalIdentifier(word.segmentId, "Transcript word segment id");
  const speakerId = normalizeOptionalIdentifier(word.speakerId, "Transcript word speaker id");
  const confidence = normalizeTranscriptConfidence(word.confidence);
  const text = normalizeTranscriptText(word.text);
  const normalizedText = normalizeTranscriptWordText(word.normalizedText || text);

  return {
    id: normalizeIdentifier(word.id, "Transcript word id"),
    ...(segmentId === undefined ? {} : { segmentId }),
    start: range.start,
    end: range.end,
    text,
    normalizedText,
    ...(speakerId === undefined ? {} : { speakerId }),
    ...(confidence === undefined ? {} : { confidence }),
  };
}

function normalizeSpeaker(speaker: TranscriptSpeaker): TranscriptSpeaker {
  return {
    id: normalizeIdentifier(speaker.id, "Transcript speaker id"),
    label: normalizeTranscriptText(speaker.label),
  };
}

function normalizeWarning(warning: TranscriptWarning): TranscriptWarning {
  return {
    code: normalizeIdentifier(warning.code, "Transcript warning code"),
    message: normalizeTranscriptText(warning.message),
  };
}

function normalizeSourceChunk(chunk: TranscriptSourceChunk, sourceDuration: number): TranscriptSourceChunk {
  const range = normalizeTranscriptTimeRange(chunk.sourceStart, chunk.sourceEnd, { sourceDuration });
  const providerJobId = normalizeOptionalIdentifier(chunk.providerJobId, "Transcript provider job id");

  return {
    id: normalizeIdentifier(chunk.id, "Transcript source chunk id"),
    sourceStart: range.start,
    sourceEnd: range.end,
    ...(providerJobId === undefined ? {} : { providerJobId }),
  };
}

function normalizeProviderId(providerId: TranscriptionProviderId): TranscriptionProviderId {
  if (providerId === "openai-whisper" || providerId === "assemblyai") {
    return providerId;
  }

  throw new TranscriptionError("normalization-failed", `Unsupported transcription provider '${String(providerId)}'.`);
}

function normalizeStatus(status: TranscriptDocumentStatus): TranscriptDocumentStatus {
  if (status === "completed" || status === "partial" || status === "failed") {
    return status;
  }

  throw new TranscriptionError("normalization-failed", `Unsupported transcript status '${String(status)}'.`);
}

function normalizeIdentifier(value: string, label: string): string {
  const normalized = normalizeTranscriptText(value);
  if (!normalized) {
    throw new TranscriptionError("normalization-failed", `${label} is required.`);
  }

  return normalized;
}

function normalizeOptionalIdentifier(value: string | undefined, label: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return normalizeIdentifier(value, label);
}

function normalizeOptionalText(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const normalized = normalizeTranscriptText(value);
  return normalized || undefined;
}

function normalizeIsoLikeString(value: string, label: string): string {
  return normalizeIdentifier(value, label);
}

function normalizeSourceDuration(value: number): number {
  const duration = assertFiniteNumber(value, "Transcript source duration");
  if (duration < 0) {
    throw new TranscriptionError("normalization-failed", "Transcript source duration cannot be negative.");
  }

  return roundTime(duration, DEFAULT_TIME_PRECISION);
}

function assertFiniteNumber(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new TranscriptionError("normalization-failed", `${label} must be a finite number.`);
  }

  return value;
}

function assertString(value: string, label: string): string {
  if (typeof value !== "string") {
    throw new TranscriptionError("normalization-failed", `${label} must be a string.`);
  }

  return value;
}

function normalizeIdPrefix(prefix: string): string {
  const normalized = normalizeTranscriptWordText(prefix).replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized || "transcript";
}

function formatIdPart(part: TranscriptIdPart): string {
  if (part === undefined || part === null) {
    return "";
  }

  if (typeof part === "number") {
    return Number.isFinite(part) ? roundTime(part, DEFAULT_TIME_PRECISION).toFixed(DEFAULT_TIME_PRECISION) : "";
  }

  return normalizeTranscriptText(String(part));
}

function roundTime(value: number, precision: number): number {
  const factor = 10 ** Math.max(0, Math.trunc(precision));
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(36);
}
