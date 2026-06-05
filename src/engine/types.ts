import type { TranscriptDocument, TranscriptDocumentId, TranscriptSegmentId, TranscriptWordId } from "../transcription";

export type Seconds = number;
export type ProjectId = string;
export type MediaAssetId = string;
export type TimelineId = string;
export type TimelineTrackId = string;
export type TimelineClipId = string;
export type TranscriptSelectionId = string;
export type CaptionTrackId = string;
export type CaptionCueId = string;

export type MediaKind = "video" | "audio" | "image";
export type TrackKind = "video" | "audio";

export interface TimelineSettings {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly sampleRate: number;
}

export interface MediaAsset {
  readonly id: MediaAssetId;
  readonly kind: MediaKind;
  readonly name: string;
  readonly src: string;
  readonly duration?: Seconds;
  readonly intrinsicWidth?: number;
  readonly intrinsicHeight?: number;
  readonly frameRate?: number;
  readonly sampleRate?: number;
  readonly posterSrc?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ClipTransform {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotation: number;
  readonly opacity: number;
}

export interface ClipCrop {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface ClipAudio {
  readonly volume: number;
  readonly muted: boolean;
}

export interface TimelineClip {
  readonly id: TimelineClipId;
  readonly assetId: MediaAssetId;
  readonly trackId: TimelineTrackId;
  readonly name?: string;
  readonly start: Seconds;
  readonly duration: Seconds;
  readonly sourceStart: Seconds;
  readonly transform: ClipTransform;
  readonly crop: ClipCrop;
  readonly audio: ClipAudio;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TimelineTrack {
  readonly id: TimelineTrackId;
  readonly kind: TrackKind;
  readonly name: string;
  readonly clips: readonly TimelineClip[];
  readonly muted: boolean;
  readonly locked: boolean;
  readonly hidden: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface Timeline {
  readonly id: TimelineId;
  readonly settings: TimelineSettings;
  readonly tracks: readonly TimelineTrack[];
  readonly selectedClipIds: readonly TimelineClipId[];
}

export interface TranscriptSelectionRange {
  readonly id: TranscriptSelectionId;
  readonly transcriptId: TranscriptDocumentId;
  readonly sourceAssetId: MediaAssetId;
  readonly start: Seconds;
  readonly end: Seconds;
  readonly label?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CaptionTrackSourceReference {
  readonly transcriptId: TranscriptDocumentId;
  readonly sourceAssetId: MediaAssetId;
  readonly generatedAt: string;
}

export interface CaptionCueSourceReference {
  readonly transcriptId: TranscriptDocumentId;
  readonly transcriptSegmentId: TranscriptSegmentId;
  readonly transcriptWordIds?: readonly TranscriptWordId[];
  readonly sourceAssetId: MediaAssetId;
  readonly sourceStart: Seconds;
  readonly sourceEnd: Seconds;
  readonly timelineClipId?: TimelineClipId;
}

export interface CaptionCue {
  readonly id: CaptionCueId;
  readonly start: Seconds;
  readonly end: Seconds;
  readonly text: string;
  readonly hidden: boolean;
  readonly source?: CaptionCueSourceReference;
  readonly stylePresetId?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface CaptionTrack {
  readonly id: CaptionTrackId;
  readonly name: string;
  readonly language?: string;
  readonly cues: readonly CaptionCue[];
  readonly editable: boolean;
  readonly hidden: boolean;
  readonly source?: CaptionTrackSourceReference;
  readonly stylePresetId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface EditorProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly mediaAssets: Readonly<Record<MediaAssetId, MediaAsset>>;
  readonly mediaAssetOrder: readonly MediaAssetId[];
  readonly transcripts: Readonly<Record<TranscriptDocumentId, TranscriptDocument>>;
  readonly transcriptOrder: readonly TranscriptDocumentId[];
  readonly transcriptSelections?: Readonly<Record<TranscriptSelectionId, TranscriptSelectionRange>>;
  readonly transcriptSelectionOrder?: readonly TranscriptSelectionId[];
  readonly captionTracks: Readonly<Record<CaptionTrackId, CaptionTrack>>;
  readonly captionTrackOrder: readonly CaptionTrackId[];
  readonly timeline: Timeline;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}

export interface CreateProjectInput {
  readonly id?: ProjectId;
  readonly name?: string;
  readonly settings?: Partial<TimelineSettings>;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface UpdateProjectMetadataInput {
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AddMediaAssetInput {
  readonly id?: MediaAssetId;
  readonly kind: MediaKind;
  readonly name: string;
  readonly src: string;
  readonly duration?: Seconds;
  readonly intrinsicWidth?: number;
  readonly intrinsicHeight?: number;
  readonly frameRate?: number;
  readonly sampleRate?: number;
  readonly posterSrc?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AddTimelineTrackInput {
  readonly id?: TimelineTrackId;
  readonly kind: TrackKind;
  readonly name?: string;
  readonly index?: number;
  readonly muted?: boolean;
  readonly locked?: boolean;
  readonly hidden?: boolean;
}

export interface AddClipInput {
  readonly id?: TimelineClipId;
  readonly assetId: MediaAssetId;
  readonly trackId?: TimelineTrackId;
  readonly name?: string;
  readonly start: Seconds;
  readonly duration?: Seconds;
  readonly sourceStart?: Seconds;
  readonly transform?: Partial<ClipTransform>;
  readonly crop?: Partial<ClipCrop>;
  readonly audio?: Partial<ClipAudio>;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AddTranscriptInput {
  readonly transcript: TranscriptDocument;
}

export interface ReplaceTranscriptInput {
  readonly transcript: TranscriptDocument;
  readonly existingTranscriptId?: TranscriptDocumentId;
}

export interface AddTranscriptSelectionInput {
  readonly id?: TranscriptSelectionId;
  readonly transcriptId: TranscriptDocumentId;
  readonly sourceAssetId: MediaAssetId;
  readonly start: Seconds;
  readonly end: Seconds;
  readonly label?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ReplaceTranscriptSelectionsInput {
  readonly transcriptId: TranscriptDocumentId;
  readonly sourceAssetId: MediaAssetId;
  readonly ranges: readonly {
    readonly id?: TranscriptSelectionId;
    readonly start: Seconds;
    readonly end: Seconds;
    readonly label?: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }[];
}

export interface ClearTranscriptSelectionsInput {
  readonly transcriptId?: TranscriptDocumentId;
  readonly sourceAssetId?: MediaAssetId;
}

export interface GenerateCaptionTrackFromTranscriptInput {
  readonly transcriptId: TranscriptDocumentId;
  readonly id?: CaptionTrackId;
  readonly existingCaptionTrackId?: CaptionTrackId;
  readonly cues?: readonly CaptionCue[];
  readonly name?: string;
  readonly language?: string;
  readonly hidden?: boolean;
  readonly stylePresetId?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export type ClipSelectionMode = "replace" | "add" | "remove" | "toggle" | "clear";

export interface SelectClipsInput {
  readonly clipIds?: TimelineClipId | readonly TimelineClipId[];
  readonly mode?: ClipSelectionMode;
}

export interface MoveClipInput {
  readonly start?: Seconds;
  readonly delta?: Seconds;
  readonly trackId?: TimelineTrackId;
  readonly clampToZero?: boolean;
}

export interface TrimClipInput {
  readonly start?: Seconds;
  readonly end?: Seconds;
  readonly duration?: Seconds;
  readonly sourceStart?: Seconds;
  readonly minDuration?: Seconds;
}

export interface SplitClipInput {
  readonly clipId: TimelineClipId;
  readonly time: Seconds;
  readonly newClipId?: TimelineClipId;
  readonly minDuration?: Seconds;
}

export interface ProjectOperationResult<TValue> {
  readonly project: EditorProject;
  readonly value: TValue;
}

export interface ActiveTimelineClip {
  readonly track: TimelineTrack;
  readonly clip: TimelineClip;
  readonly trackIndex: number;
  readonly localTime: Seconds;
  readonly sourceTime: Seconds;
}

export interface EditorSnapshot {
  readonly project: EditorProject;
  readonly revision: number;
  readonly duration: Seconds;
  readonly playheadTime: Seconds;
  readonly selectedClipIds: readonly TimelineClipId[];
  readonly activeClipIds: readonly TimelineClipId[];
}

export type EditorOperationName =
  | "project:loaded"
  | "project:metadata:update"
  | "media:add"
  | "transcript:add"
  | "transcript:remove"
  | "transcript:replace"
  | "transcript-selection:add"
  | "transcript-selection:remove"
  | "transcript-selection:clear"
  | "transcript-selection:replace"
  | "caption-track:replace"
  | "caption-track:remove"
  | "track:add"
  | "track:remove"
  | "clip:add"
  | "clip:remove"
  | "clip:move"
  | "clip:trim"
  | "clip:split"
  | "clip:transform"
  | "clip:crop"
  | "clip:volume"
  | "clip:mute"
  | "selection:set";

export interface SnapshotChangedEvent {
  readonly type: "snapshot:changed";
  readonly operation: EditorOperationName;
  readonly revision: number;
  readonly snapshot: EditorSnapshot;
}

export interface PlayheadChangedEvent {
  readonly type: "playhead:changed";
  readonly revision: number;
  readonly time: Seconds;
  readonly previousTime: Seconds;
  readonly activeClipIds: readonly TimelineClipId[];
}

export type EditorEvent = SnapshotChangedEvent | PlayheadChangedEvent;
export type EditorListener = (event: EditorEvent) => void;
export type Unsubscribe = () => void;
