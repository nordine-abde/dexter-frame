import {
  createTranscriptSegmentId,
  createTranscriptSourceChunkId,
  createTranscriptStableId,
  createTranscriptWordId,
  normalizeTranscriptDocument,
  normalizeTranscriptText,
  normalizeTranscriptTimeRange,
  normalizeTranscriptWordText,
} from "./normalization";
import type { TranscriptDocument, TranscriptSegment, TranscriptWord } from "./types";

export type TranscriptImportFormat = "json" | "srt" | "vtt";

export interface TranscriptImportTarget {
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly mediaHash?: string;
  readonly sourceFileSize?: number;
  readonly sourceFileType?: string;
}

export interface TranscriptImportFileOptions {
  readonly format?: TranscriptImportFormat;
  readonly language?: string;
}

export interface TranscriptImportInput extends TranscriptImportFileOptions {
  readonly content: string;
  readonly target: TranscriptImportTarget;
  readonly fileName?: string;
  readonly fileType?: string;
}

interface ImportedSegmentDraft {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface ImportedWordDraft {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export async function parseTranscriptImportFile(
  file: File,
  target: TranscriptImportTarget,
  options: TranscriptImportFileOptions = {},
): Promise<TranscriptDocument> {
  return parseTranscriptImport({
    content: await file.text(),
    target: {
      ...target,
      sourceFileSize: target.sourceFileSize ?? file.size,
      sourceFileType: target.sourceFileType ?? file.type,
    },
    fileName: file.name,
    fileType: file.type,
    ...options,
  });
}

export function parseTranscriptImport(input: TranscriptImportInput): TranscriptDocument {
  const format = input.format ?? detectTranscriptImportFormat(input.content, input.fileName, input.fileType);

  if (format === "json") {
    return parseJsonTranscriptImport(input);
  }

  const cues = format === "vtt" ? parseWebVttCues(input.content) : parseSrtCues(input.content);
  return buildImportedTranscriptDocument({
    target: input.target,
    format,
    fileName: input.fileName,
    fileType: input.fileType,
    language: input.language,
    segmentDrafts: cues,
  });
}

export function detectTranscriptImportFormat(
  content: string,
  fileName?: string,
  fileType?: string,
): TranscriptImportFormat {
  const normalizedFileName = fileName?.toLocaleLowerCase("en-US") ?? "";
  const normalizedFileType = fileType?.toLocaleLowerCase("en-US") ?? "";
  const trimmed = content.trimStart();

  if (
    normalizedFileName.endsWith(".json") ||
    normalizedFileType.includes("json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[")
  ) {
    return "json";
  }

  if (normalizedFileName.endsWith(".vtt") || normalizedFileType.includes("vtt") || trimmed.startsWith("WEBVTT")) {
    return "vtt";
  }

  return "srt";
}

function parseJsonTranscriptImport(input: TranscriptImportInput): TranscriptDocument {
  const parsed = JSON.parse(input.content) as unknown;

  if (Array.isArray(parsed)) {
    return buildImportedTranscriptDocument({
      target: input.target,
      format: "json",
      fileName: input.fileName,
      fileType: input.fileType,
      language: input.language,
      segmentDrafts: parseJsonSegmentDrafts(parsed),
    });
  }

  if (!isRecord(parsed)) {
    throw new Error("Imported JSON transcript must be an object or an array of segments.");
  }

  const segments = Array.isArray(parsed.segments) ? parseJsonSegmentDrafts(parsed.segments) : [];
  const words = Array.isArray(parsed.words) ? parseJsonWordDrafts(parsed.words) : [];
  const text = typeof parsed.text === "string" ? parsed.text : undefined;

  return buildImportedTranscriptDocument({
    target: input.target,
    format: "json",
    fileName: input.fileName,
    fileType: input.fileType,
    language: input.language,
    segmentDrafts: segments.length > 0 ? segments : createFallbackJsonSegments(text, input.target.sourceDuration),
    wordDrafts: words,
    sourceProviderId: typeof parsed.providerId === "string" ? parsed.providerId : undefined,
    sourceModelId: typeof parsed.modelId === "string" ? parsed.modelId : undefined,
  });
}

function buildImportedTranscriptDocument(input: {
  readonly target: TranscriptImportTarget;
  readonly format: TranscriptImportFormat;
  readonly fileName?: string;
  readonly fileType?: string;
  readonly language?: string;
  readonly segmentDrafts: readonly ImportedSegmentDraft[];
  readonly wordDrafts?: readonly ImportedWordDraft[];
  readonly sourceProviderId?: string;
  readonly sourceModelId?: string;
}): TranscriptDocument {
  const normalizedSegmentDrafts = input.segmentDrafts
    .map((segment) => {
      const range = normalizeTranscriptTimeRange(segment.start, segment.end, {
        sourceDuration: input.target.sourceDuration,
      });
      const text = normalizeTranscriptText(stripCueMarkup(segment.text));

      return {
        start: range.start,
        end: range.end,
        text,
      };
    })
    .filter((segment) => segment.text);
  const text = normalizeTranscriptText(normalizedSegmentDrafts.map((segment) => segment.text).join(" "));
  const documentId = createTranscriptStableId("transcript", [
    input.target.sourceAssetId,
    input.target.sourceAssetName,
    input.target.sourceDuration,
    input.format,
    input.fileName,
    text,
  ]);
  const segmentWordIds = normalizedSegmentDrafts.map(() => [] as string[]);
  const normalizedWordDrafts = input.wordDrafts?.length
    ? normalizeImportedWordDrafts(input.wordDrafts, input.target.sourceDuration)
    : normalizedSegmentDrafts.flatMap((segment) => createApproximateWordDrafts(segment));
  const segments = normalizedSegmentDrafts.map((segment, index) => ({
    id: createTranscriptSegmentId(documentId, index, segment.start, segment.end, segment.text),
    start: segment.start,
    end: segment.end,
    text: segment.text,
    wordIds: segmentWordIds[index] ?? [],
  } satisfies TranscriptSegment));
  const words = normalizedWordDrafts.map((word, index) => {
    const segmentIndex = findSegmentIndexForWord(word, segments);
    const id = createTranscriptWordId(documentId, index, word.start, word.end, word.text);
    const segmentId = segmentIndex === undefined ? undefined : segments[segmentIndex]?.id;

    if (segmentIndex !== undefined) {
      segmentWordIds[segmentIndex]?.push(id);
    }

    return {
      id,
      ...(segmentId === undefined ? {} : { segmentId }),
      start: word.start,
      end: word.end,
      text: word.text,
      normalizedText: normalizeTranscriptWordText(word.text),
    } satisfies TranscriptWord;
  });

  return normalizeTranscriptDocument({
    id: documentId,
    sourceAssetId: input.target.sourceAssetId,
    sourceAssetName: input.target.sourceAssetName,
    sourceDuration: input.target.sourceDuration,
    providerId: "imported",
    modelId: `imported-${input.format}`,
    ...(input.language === undefined ? {} : { language: input.language }),
    createdAt: new Date().toISOString(),
    status: "completed",
    text,
    segments,
    words,
    speakers: [],
    warnings: [],
    sourceChunks: [
      {
        id: createTranscriptSourceChunkId(documentId, 0, 0, input.target.sourceDuration),
        sourceStart: 0,
        sourceEnd: input.target.sourceDuration,
      },
    ],
    metadata: {
      mediaHash: input.target.mediaHash,
      originalSourceAssetId: input.target.sourceAssetId,
      originalSourceAssetName: input.target.sourceAssetName,
      originalSourceDuration: input.target.sourceDuration,
      sourceFileSize: input.target.sourceFileSize,
      sourceFileType: input.target.sourceFileType,
      transcriptionProviderId: "imported",
      transcriptionModelId: `imported-${input.format}`,
      importedFileName: input.fileName,
      importedFileType: input.fileType,
      importedAt: new Date().toISOString(),
      ...(input.sourceProviderId === undefined ? {} : { importedSourceProviderId: input.sourceProviderId }),
      ...(input.sourceModelId === undefined ? {} : { importedSourceModelId: input.sourceModelId }),
    },
  });
}

function parseWebVttCues(content: string): readonly ImportedSegmentDraft[] {
  return parseCueBlocks(content)
    .filter((block) => !block[0]?.trimStart().startsWith("NOTE"))
    .flatMap(parseCueBlock);
}

function parseSrtCues(content: string): readonly ImportedSegmentDraft[] {
  return parseCueBlocks(content).flatMap(parseCueBlock);
}

function parseCueBlocks(content: string): readonly string[][] {
  return content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length > 0 && block[0] !== "WEBVTT");
}

function parseCueBlock(lines: readonly string[]): readonly ImportedSegmentDraft[] {
  const timingLineIndex = lines.findIndex((line) => line.includes("-->"));
  if (timingLineIndex < 0) {
    return [];
  }

  const timing = parseCueTimingLine(lines[timingLineIndex] ?? "");
  if (!timing) {
    return [];
  }

  const text = lines.slice(timingLineIndex + 1).join(" ");
  return [{ ...timing, text }];
}

function parseCueTimingLine(line: string): Pick<ImportedSegmentDraft, "start" | "end"> | null {
  const match = line.match(/^\s*(\S+)\s*-->\s*(\S+)/);
  if (!match) {
    return null;
  }

  return {
    start: parseCueTimestamp(match[1] ?? ""),
    end: parseCueTimestamp(match[2] ?? ""),
  };
}

function parseCueTimestamp(timestamp: string): number {
  const normalized = timestamp.replace(",", ".");
  const [timePart = "", fractionPart = "0"] = normalized.split(".");
  const parts = timePart.split(":").map((part) => Number.parseInt(part, 10));

  if (parts.some((part) => Number.isNaN(part)) || parts.length < 2 || parts.length > 3) {
    throw new Error(`Invalid subtitle timestamp '${timestamp}'.`);
  }

  const [hours, minutes, seconds] = parts.length === 3 ? parts : [0, parts[0] ?? 0, parts[1] ?? 0];
  const milliseconds = Number.parseInt(fractionPart.padEnd(3, "0").slice(0, 3), 10);

  return (hours ?? 0) * 3600 + (minutes ?? 0) * 60 + (seconds ?? 0) + (Number.isNaN(milliseconds) ? 0 : milliseconds / 1000);
}

function parseJsonSegmentDrafts(value: readonly unknown[]): readonly ImportedSegmentDraft[] {
  return value.flatMap((entry) => {
    if (!isRecord(entry)) {
      return [];
    }

    const start = readNumber(entry.start);
    const end = readNumber(entry.end);
    const text = typeof entry.text === "string" ? entry.text : "";

    return start === undefined || end === undefined || !text ? [] : [{ start, end, text }];
  });
}

function parseJsonWordDrafts(value: readonly unknown[]): readonly ImportedWordDraft[] {
  return value.flatMap((entry) => {
    if (!isRecord(entry)) {
      return [];
    }

    const start = readNumber(entry.start);
    const end = readNumber(entry.end);
    const text = typeof entry.text === "string" ? entry.text : "";

    return start === undefined || end === undefined || !text ? [] : [{ start, end, text }];
  });
}

function createFallbackJsonSegments(text: string | undefined, sourceDuration: number): readonly ImportedSegmentDraft[] {
  if (!text) {
    return [];
  }

  return [{ start: 0, end: sourceDuration, text }];
}

function normalizeImportedWordDrafts(
  words: readonly ImportedWordDraft[],
  sourceDuration: number,
): readonly ImportedWordDraft[] {
  return words
    .map((word) => {
      const range = normalizeTranscriptTimeRange(word.start, word.end, { sourceDuration });
      const text = normalizeTranscriptText(stripCueMarkup(word.text));

      return {
        start: range.start,
        end: range.end,
        text,
      };
    })
    .filter((word) => word.text);
}

function createApproximateWordDrafts(segment: ImportedSegmentDraft): readonly ImportedWordDraft[] {
  const tokens = splitWords(segment.text);
  if (tokens.length === 0) {
    return [];
  }

  const duration = Math.max(0, segment.end - segment.start);
  const step = duration / tokens.length;

  return tokens.map((text, index) => ({
    start: segment.start + step * index,
    end: index === tokens.length - 1 ? segment.end : segment.start + step * (index + 1),
    text,
  }));
}

function findSegmentIndexForWord(
  word: ImportedWordDraft,
  segments: readonly TranscriptSegment[],
): number | undefined {
  let bestIndex: number | undefined;
  let bestOverlap = 0;

  for (const [index, segment] of segments.entries()) {
    const overlap = Math.max(0, Math.min(word.end, segment.end) - Math.max(word.start, segment.start));
    if (overlap > bestOverlap) {
      bestIndex = index;
      bestOverlap = overlap;
    }
  }

  return bestIndex;
}

function stripCueMarkup(text: string): string {
  return decodeBasicHtmlEntities(text.replace(/<[^>]*>/g, " "));
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function splitWords(text: string): readonly string[] {
  return text.match(/\S+/g) ?? [];
}

function readNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
