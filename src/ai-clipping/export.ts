import {
  DEFAULT_AUDIO,
  DEFAULT_CROP,
  DEFAULT_TRANSFORM,
  createEngineId,
  type EditorProject,
  type MediaAsset,
  type MediaAssetId,
  type TimelineClip,
  type TimelineTrack,
  type TrackKind,
} from "../engine";
import type { AiClipResolvedCandidate, AiClipResolvedRange } from "./types";

export type AiClipExportSource = MediaAsset | MediaAssetId;

export interface BuildAiClipExportProjectInput {
  readonly project: EditorProject;
  readonly source: AiClipExportSource;
  readonly transcriptId: string;
  readonly candidate: AiClipResolvedCandidate;
  readonly generatedAt?: string;
}

export interface AiClipExportProjectResult {
  readonly project: EditorProject;
  readonly filenameStem: string;
  readonly sourceAsset: MediaAsset;
  readonly clipIds: readonly string[];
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
  readonly generatedAt: string;
}

export function buildAiClipExportProject(input: BuildAiClipExportProjectInput): AiClipExportProjectResult {
  const sourceAsset = resolveSourceAsset(input.project, input.source);
  const trackKind = getTrackKindForAiClipExport(sourceAsset);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const trackId = trackKind === "video" ? "ai_clip_export_v1" : "ai_clip_export_a1";

  let timelineStart = 0;
  const clips: TimelineClip[] = [];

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
      crop: DEFAULT_CROP,
      audio: DEFAULT_AUDIO,
      metadata: buildAiClipExportClipMetadata({
        candidate: input.candidate,
        range: normalizedRange,
        rangeIndex: index,
        sourceAssetId: sourceAsset.id,
        transcriptId: input.transcriptId,
        generatedAt,
      }),
      createdAt: generatedAt,
      updatedAt: generatedAt,
    };

    clips.push(clip);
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
    captionTracks: {},
    captionTrackOrder: [],
    timeline: {
      ...input.project.timeline,
      id: createEngineId("ai_clip_export_timeline"),
      settings: input.project.timeline.settings,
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
    generatedAt: input.generatedAt,
  }) as AiClipExportClipMetadata;
}

function stripUndefined<TValue extends Readonly<Record<string, unknown>>>(value: TValue): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(value).filter(([, entryValue]) => entryValue !== undefined));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
