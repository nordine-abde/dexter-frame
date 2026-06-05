import {
  addClip,
  addMediaAsset,
  addTimelineTrack,
  addTranscriptSelection,
  addTranscript,
  clearTranscriptSelections,
  computeTimelineDuration,
  createProject,
  findActiveClips,
  generateCaptionTrackFromTranscript,
  moveClip,
  removeCaptionTrack,
  removeClip,
  removeTimelineTrack,
  removeTranscriptSelection,
  removeTranscript,
  replaceTranscriptSelections,
  replaceTranscript,
  selectClips,
  setClipCrop,
  setClipMuted,
  setClipTransform,
  setClipVolume,
  splitClip,
  trimClip,
  updateProjectMetadata,
} from "./operations";
import type {
  AddClipInput,
  AddMediaAssetInput,
  AddTimelineTrackInput,
  AddTranscriptSelectionInput,
  AddTranscriptInput,
  CaptionTrack,
  CaptionTrackId,
  ClearTranscriptSelectionsInput,
  ClipCrop,
  ClipTransform,
  CreateProjectInput,
  EditorEvent,
  EditorListener,
  EditorOperationName,
  EditorProject,
  EditorSnapshot,
  GenerateCaptionTrackFromTranscriptInput,
  MediaAsset,
  MoveClipInput,
  ProjectOperationResult,
  ReplaceTranscriptInput,
  ReplaceTranscriptSelectionsInput,
  Seconds,
  SelectClipsInput,
  SplitClipInput,
  TimelineClip,
  TimelineClipId,
  TimelineTrack,
  TranscriptSelectionId,
  TranscriptSelectionRange,
  TrimClipInput,
  Unsubscribe,
  UpdateProjectMetadataInput,
} from "./types";
import type { TranscriptDocument, TranscriptDocumentId } from "../transcription/types";

export class EditorEngine {
  private project: EditorProject;
  private playheadTime = 0;
  private revision = 0;
  private readonly listeners = new Set<EditorListener>();

  constructor(project: EditorProject = createProject()) {
    this.project = project;
  }

  static create(input?: CreateProjectInput): EditorEngine {
    return new EditorEngine(createProject(input));
  }

  getSnapshot(): EditorSnapshot {
    const activeClipIds = findActiveClips(this.project, this.playheadTime).map((active) => active.clip.id);

    return {
      project: this.project,
      revision: this.revision,
      duration: computeTimelineDuration(this.project),
      playheadTime: this.playheadTime,
      selectedClipIds: this.project.timeline.selectedClipIds,
      activeClipIds,
    };
  }

  getProject(): EditorProject {
    return this.project;
  }

  subscribe(listener: EditorListener): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  replaceProject(project: EditorProject): void {
    this.project = project;
    this.playheadTime = Math.min(this.playheadTime, computeTimelineDuration(project));
    this.emitSnapshotChanged("project:loaded");
  }

  updateProjectMetadata(input: UpdateProjectMetadataInput): Readonly<Record<string, unknown>> | undefined {
    return this.commit("project:metadata:update", updateProjectMetadata(this.project, input));
  }

  addMediaAsset(input: AddMediaAssetInput): MediaAsset {
    return this.commit("media:add", addMediaAsset(this.project, input));
  }

  addTranscript(input: AddTranscriptInput): TranscriptDocument {
    return this.commit("transcript:add", addTranscript(this.project, input));
  }

  replaceTranscript(input: ReplaceTranscriptInput): TranscriptDocument {
    return this.commit("transcript:replace", replaceTranscript(this.project, input));
  }

  removeTranscript(transcriptId: TranscriptDocumentId): TranscriptDocument {
    return this.commit("transcript:remove", removeTranscript(this.project, transcriptId));
  }

  addTranscriptSelection(input: AddTranscriptSelectionInput): TranscriptSelectionRange {
    return this.commit("transcript-selection:add", addTranscriptSelection(this.project, input));
  }

  removeTranscriptSelection(selectionId: TranscriptSelectionId): TranscriptSelectionRange {
    return this.commit("transcript-selection:remove", removeTranscriptSelection(this.project, selectionId));
  }

  clearTranscriptSelections(input: ClearTranscriptSelectionsInput = {}): readonly TranscriptSelectionRange[] {
    return this.commit("transcript-selection:clear", clearTranscriptSelections(this.project, input));
  }

  replaceTranscriptSelections(input: ReplaceTranscriptSelectionsInput): readonly TranscriptSelectionRange[] {
    return this.commit("transcript-selection:replace", replaceTranscriptSelections(this.project, input));
  }

  generateCaptionTrackFromTranscript(input: GenerateCaptionTrackFromTranscriptInput): CaptionTrack {
    return this.commit("caption-track:replace", generateCaptionTrackFromTranscript(this.project, input));
  }

  removeCaptionTrack(captionTrackId: CaptionTrackId): CaptionTrack {
    return this.commit("caption-track:remove", removeCaptionTrack(this.project, captionTrackId));
  }

  addTrack(input: AddTimelineTrackInput): TimelineTrack {
    return this.commit("track:add", addTimelineTrack(this.project, input));
  }

  removeTrack(trackId: TimelineTrack["id"]): TimelineTrack {
    return this.commit("track:remove", removeTimelineTrack(this.project, trackId));
  }

  addClip(input: AddClipInput): TimelineClip {
    return this.commit("clip:add", addClip(this.project, input));
  }

  selectClips(input: SelectClipsInput): void {
    const nextProject = selectClips(this.project, input);
    if (nextProject === this.project) {
      return;
    }

    this.project = nextProject;
    this.emitSnapshotChanged("selection:set");
  }

  selectClip(clipId: TimelineClipId | undefined): void {
    if (clipId === undefined) {
      this.selectClips({ mode: "clear" });
      return;
    }

    this.selectClips({ clipIds: clipId, mode: "replace" });
  }

  moveClip(clipId: TimelineClipId, input: MoveClipInput): TimelineClip {
    return this.commit("clip:move", moveClip(this.project, clipId, input));
  }

  removeClip(clipId: TimelineClipId): TimelineClip {
    return this.commit("clip:remove", removeClip(this.project, clipId));
  }

  trimClip(clipId: TimelineClipId, input: TrimClipInput): TimelineClip {
    return this.commit("clip:trim", trimClip(this.project, clipId, input));
  }

  splitClip(input: SplitClipInput): readonly [TimelineClip, TimelineClip] {
    return this.commit("clip:split", splitClip(this.project, input));
  }

  setClipTransform(clipId: TimelineClipId, transform: Partial<ClipTransform>): TimelineClip {
    return this.commit("clip:transform", setClipTransform(this.project, clipId, transform));
  }

  setClipCrop(clipId: TimelineClipId, crop: Partial<ClipCrop>): TimelineClip {
    return this.commit("clip:crop", setClipCrop(this.project, clipId, crop));
  }

  setClipVolume(clipId: TimelineClipId, volume: number): TimelineClip {
    return this.commit("clip:volume", setClipVolume(this.project, clipId, volume));
  }

  setClipMuted(clipId: TimelineClipId, muted: boolean): TimelineClip {
    return this.commit("clip:mute", setClipMuted(this.project, clipId, muted));
  }

  setPlayheadTime(time: Seconds): void {
    if (!Number.isFinite(time)) {
      throw new TypeError("Playhead time must be a finite number.");
    }

    const nextTime = Math.max(0, Math.min(time, computeTimelineDuration(this.project)));
    if (nextTime === this.playheadTime) {
      return;
    }

    const previousTime = this.playheadTime;
    this.playheadTime = nextTime;
    this.emit({
      type: "playhead:changed",
      revision: this.revision,
      time: nextTime,
      previousTime,
      activeClipIds: findActiveClips(this.project, nextTime).map((active) => active.clip.id),
    });
  }

  computeDuration(): Seconds {
    return computeTimelineDuration(this.project);
  }

  findActiveClips(time: Seconds = this.playheadTime) {
    return findActiveClips(this.project, time);
  }

  private commit<TValue>(operation: EditorOperationName, result: ProjectOperationResult<TValue>): TValue {
    this.project = result.project;
    this.emitSnapshotChanged(operation);
    return result.value;
  }

  private emitSnapshotChanged(operation: EditorOperationName): void {
    this.revision += 1;
    this.emit({
      type: "snapshot:changed",
      operation,
      revision: this.revision,
      snapshot: this.getSnapshot(),
    });
  }

  private emit(event: EditorEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error) {
        setTimeout(() => {
          throw error;
        }, 0);
      }
    }
  }
}
