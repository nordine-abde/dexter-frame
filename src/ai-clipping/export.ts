import {
  DEFAULT_AUDIO,
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  createEngineId,
  type CaptionCue,
  type CaptionTrack,
  type ClipCrop,
  type EditorProject,
  type MediaAsset,
  type MediaAssetId,
  type TimelineClip,
  type TimelineSettings,
  type TimelineTrack,
  type TrackKind,
} from "../engine";
import { createCaptionStableId, createSourceCaptionCuesFromTranscript } from "../captions";
import {
  computeCenterCropForAspectRatio,
  parseFastModeAspectRatio,
  type FastModeAspectRatioInput,
} from "../fast-modes";
import type { TranscriptWord } from "../transcription";
import type { AiClipResolvedCandidate, AiClipResolvedRange } from "./types";

export type AiClipExportSource = MediaAsset | MediaAssetId;
export type AiClipExportCropMode = "none" | "center-crop";

export interface AiClipExportOutputOptions {
  readonly width?: number;
  readonly height?: number;
  readonly aspectRatio?: FastModeAspectRatioInput;
  readonly cropMode?: AiClipExportCropMode;
}

export interface AiClipExportCaptionOptions {
  readonly include?: boolean;
  readonly trackId?: string;
  readonly trackName?: string;
  readonly language?: string;
  readonly hidden?: boolean;
  readonly stylePresetId?: string;
}

export interface BuildAiClipExportProjectInput {
  readonly project: EditorProject;
  readonly source: AiClipExportSource;
  readonly transcriptId: string;
  readonly candidate: AiClipResolvedCandidate;
  readonly output?: AiClipExportOutputOptions;
  readonly captions?: AiClipExportCaptionOptions;
  readonly generatedAt?: string;
}

export interface AiClipExportProjectResult {
  readonly project: EditorProject;
  readonly filenameStem: string;
  readonly sourceAsset: MediaAsset;
  readonly clipIds: readonly string[];
  readonly captionTrackIds: readonly string[];
}

export interface AiClipExportClipMetadata extends Readonly<Record<string, unknown>> {
  readonly source: "ai-clip-export";
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly candidateId: string;
  readonly candidateTitle: string;
  readonly candidateSummary: string;
  readonly candidateReason: string;
  readonly platform?: string;
  readonly aspectRatio?: string;
  readonly candidateDurationSeconds?: number;
  readonly resolvedDuration: number;
  readonly rangeIndex: number;
  readonly rangeStart: number;
  readonly rangeEnd: number;
  readonly rangeLabel: string;
  readonly rangeReason?: string;
  readonly confidence?: number;
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  readonly cropMode?: AiClipExportCropMode;
  readonly generatedAt: string;
}

export function buildAiClipExportProject(input: BuildAiClipExportProjectInput): AiClipExportProjectResult {
  const sourceAsset = resolveSourceAsset(input.project, input.source);
  const trackKind = getTrackKindForAiClipExport(sourceAsset);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const output = resolveAiClipExportOutput(input.project.timeline.settings, input.output);
  const sourceCrop = resolveAiClipExportCrop(sourceAsset, trackKind, output);
  const trackId = trackKind === "video" ? "ai_clip_export_v1" : "ai_clip_export_a1";

  let timelineStart = 0;
  const clips: TimelineClip[] = [];
  const rangeClips: AiClipExportRangeClip[] = [];

  input.candidate.sourceRanges.forEach((range, index) => {
    const normalizedRange = normalizeRangeForAsset(range, sourceAsset);
    if (!normalizedRange) {
      return;
    }

    const duration = normalizedRange.end - normalizedRange.start;
    const clip: TimelineClip = {
      id: createEngineId("ai_clip_export_clip"),
      assetId: sourceAsset.id,
      trackId,
      name: buildRangeClipName(input.candidate, normalizedRange, index),
      start: timelineStart,
      duration,
      sourceStart: normalizedRange.start,
      transform: DEFAULT_TRANSFORM,
      crop: sourceCrop,
      audio: DEFAULT_AUDIO,
      metadata: buildAiClipExportClipMetadata({
        candidate: input.candidate,
        range: normalizedRange,
        rangeIndex: index,
        sourceAssetId: sourceAsset.id,
        transcriptId: input.transcriptId,
        output,
        generatedAt,
      }),
      createdAt: generatedAt,
      updatedAt: generatedAt,
    };

    clips.push(clip);
    rangeClips.push({
      clip,
      range: normalizedRange,
      rangeIndex: index,
    });
    timelineStart += duration;
  });

  if (clips.length === 0) {
    throw new Error(`AI clip candidate '${input.candidate.id}' does not contain any exportable source ranges.`);
  }

  const track: TimelineTrack = {
    id: trackId,
    kind: trackKind,
    name: trackKind === "video" ? "V1" : "A1",
    clips,
    muted: false,
    locked: false,
    hidden: false,
    createdAt: generatedAt,
    updatedAt: generatedAt,
  };
  const captionTrack = buildAiClipExportCaptionTrack({
    project: input.project,
    candidate: input.candidate,
    transcriptId: input.transcriptId,
    sourceAssetId: sourceAsset.id,
    rangeClips,
    options: input.captions,
    generatedAt,
  });
  const captionTracks = captionTrack === null ? {} : { [captionTrack.id]: captionTrack };
  const captionTrackOrder = captionTrack === null ? [] : [captionTrack.id];

  const exportProject: EditorProject = {
    ...input.project,
    id: createEngineId("ai_clip_export_project"),
    name: input.candidate.title.trim() || input.project.name,
    mediaAssets: {
      [sourceAsset.id]: sourceAsset,
    },
    mediaAssetOrder: [sourceAsset.id],
    transcripts: input.project.transcripts[input.transcriptId] ? { [input.transcriptId]: input.project.transcripts[input.transcriptId] } : {},
    transcriptOrder: input.project.transcripts[input.transcriptId] ? [input.transcriptId] : [],
    transcriptSelections: {},
    transcriptSelectionOrder: [],
    captionTracks,
    captionTrackOrder,
    timeline: {
      ...input.project.timeline,
      id: createEngineId("ai_clip_export_timeline"),
      settings: output.settings,
      tracks: [track],
      selectedClipIds: [],
    },
    createdAt: generatedAt,
    updatedAt: generatedAt,
  };

  return {
    project: exportProject,
    filenameStem: createAiClipExportFilenameStem(input.candidate),
    sourceAsset,
    clipIds: clips.map((clip) => clip.id),
    captionTrackIds: captionTrackOrder,
  };
}

export function createAiClipExportFilenameStem(candidate: Pick<AiClipResolvedCandidate, "id" | "title">): string {
  return sanitizeAiClipFilenameStem(candidate.title, `ai-clip-${candidate.id}`);
}

export function sanitizeAiClipFilenameStem(value: string, fallback = "ai-clip"): string {
  const sanitized = sanitizeFilenameStemPart(value);
  return sanitized || sanitizeFilenameStemPart(fallback) || "ai-clip";
}

function sanitizeFilenameStemPart(value: string): string {
  return value
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .replace(/[._-]{2,}/g, "-")
    .slice(0, 80)
    .replace(/^[._-]+|[._-]+$/g, "");
}

function resolveSourceAsset(project: EditorProject, source: AiClipExportSource): MediaAsset {
  if (typeof source !== "string") {
    return source;
  }

  const asset = project.mediaAssets[source];
  if (!asset) {
    throw new Error(`Media asset '${source}' was not found.`);
  }

  return asset;
}

function getTrackKindForAiClipExport(asset: MediaAsset): TrackKind {
  if (asset.kind === "video") {
    return "video";
  }

  if (asset.kind === "audio") {
    return "audio";
  }

  throw new Error(`AI clip export only supports video and audio assets. Received '${asset.kind}'.`);
}

interface ResolvedAiClipExportOutput {
  readonly settings: TimelineSettings;
  readonly cropMode: AiClipExportCropMode;
}

interface AiClipExportRangeClip {
  readonly clip: TimelineClip;
  readonly range: AiClipResolvedRange;
  readonly rangeIndex: number;
}

function resolveAiClipExportOutput(
  settings: TimelineSettings,
  output: AiClipExportOutputOptions | undefined,
): ResolvedAiClipExportOutput {
  if (output === undefined) {
    return {
      settings,
      cropMode: "none",
    };
  }

  const baseAspectRatio = settings.width / settings.height;
  const requestedAspectRatio = parseFastModeAspectRatio(output.aspectRatio);
  const width = positiveIntegerOrNull(output.width);
  const height = positiveIntegerOrNull(output.height);
  const aspectRatio = requestedAspectRatio ?? (width !== null && height !== null ? width / height : baseAspectRatio);
  const resolvedWidth =
    width ?? (height !== null ? Math.max(1, Math.round(height * aspectRatio)) : Math.max(1, Math.round(settings.height * aspectRatio)));
  const resolvedHeight = height ?? Math.max(1, Math.round(resolvedWidth / aspectRatio));

  return {
    settings: {
      ...settings,
      width: resolvedWidth,
      height: resolvedHeight,
    },
    cropMode: output.cropMode ?? "none",
  };
}

function resolveAiClipExportCrop(
  sourceAsset: MediaAsset,
  trackKind: TrackKind,
  output: ResolvedAiClipExportOutput,
): ClipCrop {
  if (trackKind !== "video" || output.cropMode !== "center-crop") {
    return DEFAULT_CROP;
  }

  return computeCenterCropForAspectRatio(
    {
      width: sourceAsset.intrinsicWidth,
      height: sourceAsset.intrinsicHeight,
    },
    output.settings.width / output.settings.height,
  );
}

function normalizeRangeForAsset(range: AiClipResolvedRange, asset: MediaAsset): AiClipResolvedRange | null {
  const assetEnd = asset.duration ?? range.end;
  const start = clamp(range.start, 0, Math.max(0, assetEnd));
  const end = clamp(range.end, start, Math.max(start, assetEnd));

  if (end <= start) {
    return null;
  }

  return {
    ...range,
    start,
    end,
  };
}

function buildRangeClipName(candidate: AiClipResolvedCandidate, range: AiClipResolvedRange, index: number): string {
  const rangeLabel = range.label.trim();
  return rangeLabel ? `${candidate.title} - ${rangeLabel}` : `${candidate.title} ${index + 1}`;
}

function buildAiClipExportClipMetadata(input: {
  readonly candidate: AiClipResolvedCandidate;
  readonly range: AiClipResolvedRange;
  readonly rangeIndex: number;
  readonly sourceAssetId: string;
  readonly transcriptId: string;
  readonly output: ResolvedAiClipExportOutput;
  readonly generatedAt: string;
}): AiClipExportClipMetadata {
  return stripUndefined({
    source: "ai-clip-export",
    transcriptId: input.transcriptId,
    sourceAssetId: input.sourceAssetId,
    candidateId: input.candidate.id,
    candidateTitle: input.candidate.title,
    candidateSummary: input.candidate.summary,
    candidateReason: input.candidate.reason,
    platform: input.candidate.platform,
    aspectRatio: input.candidate.aspectRatio,
    candidateDurationSeconds: input.candidate.durationSeconds,
    resolvedDuration: input.candidate.resolvedDuration,
    rangeIndex: input.rangeIndex,
    rangeStart: input.range.start,
    rangeEnd: input.range.end,
    rangeLabel: input.range.label,
    rangeReason: input.range.reason,
    confidence: input.range.confidence,
    outputWidth: input.output.settings.width,
    outputHeight: input.output.settings.height,
    cropMode: input.output.cropMode,
    generatedAt: input.generatedAt,
  }) as AiClipExportClipMetadata;
}

function buildAiClipExportCaptionTrack(input: {
  readonly project: EditorProject;
  readonly candidate: AiClipResolvedCandidate;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly rangeClips: readonly AiClipExportRangeClip[];
  readonly options?: AiClipExportCaptionOptions;
  readonly generatedAt: string;
}): CaptionTrack | null {
  if (input.options?.include !== true) {
    return null;
  }

  const transcript = input.project.transcripts[input.transcriptId];
  if (!transcript) {
    return null;
  }

  const sourceCues = createSourceCaptionCuesFromTranscript(transcript);
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));
  const cues = remapAiClipExportCaptionCues({
    candidate: input.candidate,
    sourceCues,
    wordsById,
    rangeClips: input.rangeClips,
  });
  const language = normalizeOptionalString(input.options?.language ?? transcript.language ?? transcript.detectedLanguage);
  const stylePresetId = normalizeOptionalString(input.options?.stylePresetId);

  return stripUndefined({
    id: input.options?.trackId ?? createCaptionStableId("ai_clip_caption_track", [input.transcriptId, input.candidate.id]),
    name: normalizeOptionalString(input.options?.trackName) ?? `${input.candidate.title} Captions`,
    language,
    cues,
    editable: false,
    hidden: input.options?.hidden ?? false,
    source: {
      transcriptId: transcript.id,
      sourceAssetId: input.sourceAssetId,
      generatedAt: input.generatedAt,
    },
    stylePresetId,
    createdAt: input.generatedAt,
    updatedAt: input.generatedAt,
    metadata: {
      source: "ai-clip-export-caption-track",
      candidateId: input.candidate.id,
      transcriptId: input.transcriptId,
      sourceAssetId: input.sourceAssetId,
      generatedAt: input.generatedAt,
    },
  }) as CaptionTrack;
}

function remapAiClipExportCaptionCues(input: {
  readonly candidate: AiClipResolvedCandidate;
  readonly sourceCues: readonly CaptionCue[];
  readonly wordsById: ReadonlyMap<string, TranscriptWord>;
  readonly rangeClips: readonly AiClipExportRangeClip[];
}): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];

  for (const rangeClip of input.rangeClips) {
    for (const sourceCue of input.sourceCues) {
      const cueSourceStart = sourceCue.source?.sourceStart ?? sourceCue.start;
      const cueSourceEnd = sourceCue.source?.sourceEnd ?? sourceCue.end;
      const overlapStart = Math.max(cueSourceStart, rangeClip.range.start);
      const overlapEnd = Math.min(cueSourceEnd, rangeClip.range.end);
      if (overlapEnd <= overlapStart) {
        continue;
      }

      const timelineStart = roundCaptionTime(rangeClip.clip.start + (overlapStart - rangeClip.range.start));
      const timelineEnd = roundCaptionTime(rangeClip.clip.start + (overlapEnd - rangeClip.range.start));
      if (timelineEnd <= timelineStart) {
        continue;
      }

      cues.push(createAiClipExportCaptionCue({
        candidate: input.candidate,
        sourceCue,
        wordsById: input.wordsById,
        rangeClip,
        overlapStart,
        overlapEnd,
        timelineStart,
        timelineEnd,
      }));
    }
  }

  return cues.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
}

function createAiClipExportCaptionCue(input: {
  readonly candidate: AiClipResolvedCandidate;
  readonly sourceCue: CaptionCue;
  readonly wordsById: ReadonlyMap<string, TranscriptWord>;
  readonly rangeClip: AiClipExportRangeClip;
  readonly overlapStart: number;
  readonly overlapEnd: number;
  readonly timelineStart: number;
  readonly timelineEnd: number;
}): CaptionCue {
  const sourceCue = input.sourceCue;

  return stripUndefined({
    id: createCaptionStableId("ai_clip_caption_cue", [
      input.candidate.id,
      input.rangeClip.rangeIndex,
      sourceCue.id,
      input.overlapStart,
      input.overlapEnd,
    ]),
    start: input.timelineStart,
    end: input.timelineEnd,
    text: captionTextForOverlap(sourceCue, input.wordsById, input.overlapStart, input.overlapEnd),
    hidden: false,
    source:
      sourceCue.source === undefined
        ? undefined
        : {
            ...sourceCue.source,
            sourceStart: input.overlapStart,
            sourceEnd: input.overlapEnd,
            timelineClipId: input.rangeClip.clip.id,
          },
    stylePresetId: sourceCue.stylePresetId,
    metadata: {
      ...(sourceCue.metadata ?? {}),
      source: "ai-clip-export-caption",
      candidateId: input.candidate.id,
      sourceCueId: sourceCue.id,
      rangeIndex: input.rangeClip.rangeIndex,
      sourceRangeStart: input.rangeClip.range.start,
      sourceRangeEnd: input.rangeClip.range.end,
      sourceOverlapStart: input.overlapStart,
      sourceOverlapEnd: input.overlapEnd,
    },
  }) as CaptionCue;
}

function captionTextForOverlap(
  cue: CaptionCue,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  overlapStart: number,
  overlapEnd: number,
): string {
  const wordIds = cue.source?.transcriptWordIds ?? [];
  if (wordIds.length === 0) {
    return cue.text;
  }

  const words = wordIds
    .map((wordId) => wordsById.get(wordId))
    .filter((word): word is TranscriptWord => Boolean(word && word.end > overlapStart && word.start < overlapEnd))
    .sort((left, right) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id));

  return words.length > 0 ? joinCaptionWords(words) : cue.text;
}

function joinCaptionWords(words: readonly TranscriptWord[]): string {
  return words
    .map((word) => word.text.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([¿¡])\s+/g, "$1")
    .trim();
}

function stripUndefined<TValue extends Readonly<Record<string, unknown>>>(value: TValue): TValue {
  return Object.fromEntries(Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)) as TValue;
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function positiveIntegerOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : null;
}

function roundCaptionTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
