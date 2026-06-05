import type {
  ActiveTimelineClip,
  AddClipInput,
  AddMediaAssetInput,
  AddTimelineTrackInput,
  AddTranscriptSelectionInput,
  AddTranscriptInput,
  CaptionCue,
  CaptionTrack,
  CaptionTrackId,
  ClearTranscriptSelectionsInput,
  ClipAudio,
  ClipCrop,
  ClipTransform,
  CreateProjectInput,
  EditorProject,
  GenerateCaptionTrackFromTranscriptInput,
  MediaAsset,
  MediaAssetId,
  MoveClipInput,
  ProjectOperationResult,
  ReplaceTranscriptInput,
  ReplaceTranscriptSelectionsInput,
  SelectClipsInput,
  Seconds,
  SplitClipInput,
  Timeline,
  TimelineClip,
  TimelineClipId,
  TimelineSettings,
  TimelineTrack,
  TimelineTrackId,
  TranscriptSelectionId,
  TranscriptSelectionRange,
  TrackKind,
  TrimClipInput,
  UpdateProjectMetadataInput,
} from "./types";
import { createCaptionStableId } from "../captions/ids";
import { createSourceCaptionCuesFromTranscript } from "../captions/transcript";
import { normalizeTranscriptDocument } from "../transcription/normalization";
import type { TranscriptDocument, TranscriptDocumentId, TranscriptWord } from "../transcription/types";

export type EngineErrorCode =
  | "asset_not_found"
  | "caption_track_not_found"
  | "clip_overlap"
  | "clip_not_found"
  | "duplicate_id"
  | "invalid_input"
  | "locked_track"
  | "transcript_selection_not_found"
  | "transcript_not_found"
  | "track_kind_mismatch"
  | "track_not_found";

export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = "EngineError";
    this.code = code;
  }
}

export const DEFAULT_TIMELINE_SETTINGS: TimelineSettings = {
  width: 1920,
  height: 1080,
  fps: 30,
  sampleRate: 48000,
};

export const DEFAULT_TRANSFORM: ClipTransform = {
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
};

export const DEFAULT_CROP: ClipCrop = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export const DEFAULT_AUDIO: ClipAudio = {
  volume: 1,
  muted: false,
};

export const DEFAULT_IMAGE_DURATION_SECONDS = 5;
export const MIN_CLIP_DURATION_SECONDS = 0.001;
export const MAX_CLIP_VOLUME = 4;

const TIME_EPSILON_SECONDS = 1e-9;

let generatedIdCounter = 0;

export function createEngineId(prefix: string): string {
  const cryptoObject = globalThis.crypto;

  if (cryptoObject && typeof cryptoObject.randomUUID === "function") {
    return `${prefix}_${cryptoObject.randomUUID()}`;
  }

  generatedIdCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${generatedIdCounter.toString(36)}`;
}

export function createProject(input: CreateProjectInput = {}): EditorProject {
  const now = nowIso();
  const settings = normalizeTimelineSettings(input.settings);

  return {
    id: input.id ?? createEngineId("project"),
    name: normalizeName(input.name, "Untitled Project"),
    ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    mediaAssets: {},
    mediaAssetOrder: [],
    transcripts: {},
    transcriptOrder: [],
    transcriptSelections: {},
    transcriptSelectionOrder: [],
    captionTracks: {},
    captionTrackOrder: [],
    timeline: {
      id: createEngineId("timeline"),
      settings,
      tracks: [],
      selectedClipIds: [],
    },
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

export function updateProjectMetadata(
  project: EditorProject,
  input: UpdateProjectMetadataInput,
): ProjectOperationResult<Readonly<Record<string, unknown>> | undefined> {
  return {
    project: touchProject(project, { metadata: input.metadata }),
    value: input.metadata,
  };
}

export function addMediaAsset(
  project: EditorProject,
  input: AddMediaAssetInput,
): ProjectOperationResult<MediaAsset> {
  const id = input.id ?? createEngineId("asset");

  if (project.mediaAssets[id]) {
    throw new EngineError("duplicate_id", `Media asset '${id}' already exists.`);
  }

  const now = nowIso();
  const asset: MediaAsset = {
    id,
    kind: input.kind,
    name: normalizeName(input.name, "Untitled media"),
    src: normalizeRequiredString(input.src, "Media asset src is required."),
    createdAt: now,
    updatedAt: now,
  };

  if (input.duration !== undefined) {
    assignOptional(asset, "duration", assertNonNegative(input.duration, "Media duration"));
  }

  if (input.intrinsicWidth !== undefined) {
    assignOptional(asset, "intrinsicWidth", assertPositive(input.intrinsicWidth, "Intrinsic width"));
  }

  if (input.intrinsicHeight !== undefined) {
    assignOptional(asset, "intrinsicHeight", assertPositive(input.intrinsicHeight, "Intrinsic height"));
  }

  if (input.frameRate !== undefined) {
    assignOptional(asset, "frameRate", assertPositive(input.frameRate, "Frame rate"));
  }

  if (input.sampleRate !== undefined) {
    assignOptional(asset, "sampleRate", assertPositive(input.sampleRate, "Sample rate"));
  }

  if (input.posterSrc !== undefined) {
    assignOptional(asset, "posterSrc", normalizeRequiredString(input.posterSrc, "Poster src cannot be empty."));
  }

  if (input.metadata !== undefined) {
    assignOptional(asset, "metadata", input.metadata);
  }

  return {
    project: touchProject(project, {
      mediaAssets: {
        ...project.mediaAssets,
        [id]: asset,
      },
      mediaAssetOrder: [...project.mediaAssetOrder, id],
    }),
    value: asset,
  };
}

export function addTranscript(
  project: EditorProject,
  input: AddTranscriptInput,
): ProjectOperationResult<TranscriptDocument> {
  const transcript = normalizeTranscriptForProject(project, input.transcript);
  const transcripts = projectTranscripts(project);

  if (transcripts[transcript.id]) {
    throw new EngineError("duplicate_id", `Transcript '${transcript.id}' already exists.`);
  }

  const existingTranscriptId = findTranscriptIdForAsset(project, transcript.sourceAssetId);
  if (existingTranscriptId !== undefined) {
    throw new EngineError(
      "invalid_input",
      `Media asset '${transcript.sourceAssetId}' already has transcript '${existingTranscriptId}'.`,
    );
  }

  return {
    project: touchProject(project, {
      transcripts: {
        ...transcripts,
        [transcript.id]: transcript,
      },
      transcriptOrder: [...projectTranscriptOrder(project), transcript.id],
    }),
    value: transcript,
  };
}

export function replaceTranscript(
  project: EditorProject,
  input: ReplaceTranscriptInput,
): ProjectOperationResult<TranscriptDocument> {
  const transcript = normalizeTranscriptForProject(project, input.transcript);
  const transcripts = projectTranscripts(project);
  const existingTranscriptId =
    input.existingTranscriptId ?? (transcripts[transcript.id] ? transcript.id : findTranscriptIdForAsset(project, transcript.sourceAssetId));

  if (existingTranscriptId === undefined || transcripts[existingTranscriptId] === undefined) {
    throw new EngineError("transcript_not_found", `Transcript for media asset '${transcript.sourceAssetId}' was not found.`);
  }

  if (existingTranscriptId !== transcript.id && transcripts[transcript.id]) {
    throw new EngineError("duplicate_id", `Transcript '${transcript.id}' already exists.`);
  }

  const conflictingTranscriptId = findTranscriptIdForAsset(project, transcript.sourceAssetId, existingTranscriptId);
  if (conflictingTranscriptId !== undefined) {
    throw new EngineError(
      "invalid_input",
      `Media asset '${transcript.sourceAssetId}' already has transcript '${conflictingTranscriptId}'.`,
    );
  }

  const nextTranscripts = { ...transcripts };
  delete nextTranscripts[existingTranscriptId];
  nextTranscripts[transcript.id] = transcript;
  const nextTranscriptSelections = filterTranscriptSelections(project, {
    transcriptId: existingTranscriptId,
  });

  return {
    project: touchProject(project, {
      transcripts: nextTranscripts,
      transcriptOrder: projectTranscriptOrder(project).map((transcriptId) =>
        transcriptId === existingTranscriptId ? transcript.id : transcriptId,
      ),
      transcriptSelections: nextTranscriptSelections.selections,
      transcriptSelectionOrder: nextTranscriptSelections.order,
    }),
    value: transcript,
  };
}

export function removeTranscript(
  project: EditorProject,
  transcriptId: TranscriptDocumentId,
): ProjectOperationResult<TranscriptDocument> {
  const transcript = projectTranscripts(project)[transcriptId];
  if (!transcript) {
    throw new EngineError("transcript_not_found", `Transcript '${transcriptId}' was not found.`);
  }

  const transcripts = { ...projectTranscripts(project) };
  delete transcripts[transcriptId];
  const nextTranscriptSelections = filterTranscriptSelections(project, {
    transcriptId,
  });

  return {
    project: touchProject(project, {
      transcripts,
      transcriptOrder: projectTranscriptOrder(project).filter((orderedTranscriptId) => orderedTranscriptId !== transcriptId),
      transcriptSelections: nextTranscriptSelections.selections,
      transcriptSelectionOrder: nextTranscriptSelections.order,
    }),
    value: transcript,
  };
}

export function addTranscriptSelection(
  project: EditorProject,
  input: AddTranscriptSelectionInput,
): ProjectOperationResult<TranscriptSelectionRange> {
  const transcript = requireTranscript(project, input.transcriptId);
  const asset = requireAsset(project, input.sourceAssetId);

  if (transcript.sourceAssetId !== asset.id) {
    throw new EngineError(
      "invalid_input",
      `Transcript '${transcript.id}' belongs to media asset '${transcript.sourceAssetId}', not '${asset.id}'.`,
    );
  }

  const id = input.id ?? createEngineId("transcript_selection");
  const selections = projectTranscriptSelections(project);
  const range = normalizeSourceRange(input.start, input.end, asset.duration ?? transcript.sourceDuration);
  assertMinimum(range.end - range.start, MIN_CLIP_DURATION_SECONDS, "Transcript selection duration");

  const now = nowIso();
  const overlappingSelections = projectTranscriptSelectionOrder(project)
    .map((selectionId) => selections[selectionId])
    .filter((selection): selection is TranscriptSelectionRange =>
      Boolean(selection) &&
      selection.transcriptId === transcript.id &&
      selection.sourceAssetId === asset.id &&
      transcriptSelectionsOverlapOrTouch(selection, range),
    );
  const duplicateSelection = selections[id];

  if (duplicateSelection && !overlappingSelections.some((selection) => selection.id === duplicateSelection.id)) {
    throw new EngineError("duplicate_id", `Transcript selection '${id}' already exists.`);
  }

  if (overlappingSelections.length > 0) {
    const existingContainer = overlappingSelections.find(
      (selection) => range.start >= selection.start - TIME_EPSILON_SECONDS && range.end <= selection.end + TIME_EPSILON_SECONDS,
    );
    if (existingContainer) {
      return {
        project,
        value: existingContainer,
      };
    }

    const primarySelection =
      duplicateSelection && overlappingSelections.some((selection) => selection.id === duplicateSelection.id)
        ? duplicateSelection
        : overlappingSelections[0];
    const overlappingIds = new Set(overlappingSelections.map((selection) => selection.id));
    const mergedStart = Math.min(range.start, ...overlappingSelections.map((selection) => selection.start));
    const mergedEnd = Math.max(range.end, ...overlappingSelections.map((selection) => selection.end));
    const mergedSelection: TranscriptSelectionRange = {
      ...primarySelection,
      start: mergedStart,
      end: mergedEnd,
      updatedAt: now,
    };
    const mergedLabel =
      transcriptTextForSourceRange(transcript, mergedStart, mergedEnd) ??
      mergedTranscriptSelectionLabel([
        ...overlappingSelections,
        {
          start: range.start,
          end: range.end,
          label: input.label,
        },
      ]);
    if (mergedLabel) {
      assignOptional(mergedSelection, "label", mergedLabel);
    }

    const nextSelections = { ...selections };
    for (const selectionId of overlappingIds) {
      if (selectionId !== primarySelection.id) {
        delete nextSelections[selectionId];
      }
    }
    nextSelections[primarySelection.id] = mergedSelection;

    return {
      project: touchProject(project, {
        transcriptSelections: nextSelections,
        transcriptSelectionOrder: projectTranscriptSelectionOrder(project).filter(
          (selectionId) => !overlappingIds.has(selectionId) || selectionId === primarySelection.id,
        ),
      }),
      value: mergedSelection,
    };
  }

  const selection: TranscriptSelectionRange = {
    id,
    transcriptId: transcript.id,
    sourceAssetId: asset.id,
    start: range.start,
    end: range.end,
    createdAt: now,
    updatedAt: now,
  };
  const label = input.label?.trim();
  if (label) {
    assignOptional(selection, "label", label);
  }

  if (input.metadata !== undefined) {
    assignOptional(selection, "metadata", input.metadata);
  }

  return {
    project: touchProject(project, {
      transcriptSelections: {
        ...selections,
        [id]: selection,
      },
      transcriptSelectionOrder: [...projectTranscriptSelectionOrder(project), id],
    }),
    value: selection,
  };
}

export function removeTranscriptSelection(
  project: EditorProject,
  selectionId: TranscriptSelectionId,
): ProjectOperationResult<TranscriptSelectionRange> {
  const selection = projectTranscriptSelections(project)[selectionId];
  if (!selection) {
    throw new EngineError("transcript_selection_not_found", `Transcript selection '${selectionId}' was not found.`);
  }

  const selections = { ...projectTranscriptSelections(project) };
  delete selections[selectionId];

  return {
    project: touchProject(project, {
      transcriptSelections: selections,
      transcriptSelectionOrder: projectTranscriptSelectionOrder(project).filter((orderedId) => orderedId !== selectionId),
    }),
    value: selection,
  };
}

function transcriptSelectionsOverlapOrTouch(
  selection: Pick<TranscriptSelectionRange, "start" | "end">,
  range: { readonly start: Seconds; readonly end: Seconds },
) {
  return selection.start <= range.end + TIME_EPSILON_SECONDS && selection.end >= range.start - TIME_EPSILON_SECONDS;
}

function mergedTranscriptSelectionLabel(
  ranges: readonly { readonly start: Seconds; readonly end: Seconds; readonly label?: string }[],
) {
  const labels: string[] = [];

  for (const range of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const label = range.label?.trim();
    if (!label || labels.some((existingLabel) => existingLabel === label || existingLabel.includes(label))) {
      continue;
    }

    for (let index = labels.length - 1; index >= 0; index -= 1) {
      const existingLabel = labels[index];
      if (existingLabel && label.includes(existingLabel)) {
        labels.splice(index, 1);
      }
    }

    labels.push(label);
  }

  return labels.join(" ").slice(0, 160).trim() || undefined;
}

function transcriptTextForSourceRange(transcript: TranscriptDocument, start: Seconds, end: Seconds) {
  const wordText = transcript.words
    .filter((word) => word.start < end + TIME_EPSILON_SECONDS && word.end > start - TIME_EPSILON_SECONDS)
    .map((word) => word.text)
    .join(" ")
    .trim();
  if (wordText) {
    return wordText.slice(0, 160);
  }

  const segmentText = transcript.segments
    .filter((segment) => segment.start < end + TIME_EPSILON_SECONDS && segment.end > start - TIME_EPSILON_SECONDS)
    .map((segment) => segment.text)
    .join(" ")
    .trim();

  return segmentText ? segmentText.slice(0, 160) : undefined;
}

export function clearTranscriptSelections(
  project: EditorProject,
  input: ClearTranscriptSelectionsInput = {},
): ProjectOperationResult<readonly TranscriptSelectionRange[]> {
  const removed: TranscriptSelectionRange[] = [];
  const selections: Record<TranscriptSelectionId, TranscriptSelectionRange> = {};
  const order: TranscriptSelectionId[] = [];

  for (const selectionId of projectTranscriptSelectionOrder(project)) {
    const selection = projectTranscriptSelections(project)[selectionId];
    if (!selection) {
      continue;
    }

    const matchesTranscript = input.transcriptId === undefined || selection.transcriptId === input.transcriptId;
    const matchesAsset = input.sourceAssetId === undefined || selection.sourceAssetId === input.sourceAssetId;
    if (matchesTranscript && matchesAsset) {
      removed.push(selection);
      continue;
    }

    selections[selection.id] = selection;
    order.push(selection.id);
  }

  if (removed.length === 0) {
    return {
      project,
      value: removed,
    };
  }

  return {
    project: touchProject(project, {
      transcriptSelections: selections,
      transcriptSelectionOrder: order,
    }),
    value: removed,
  };
}

export function replaceTranscriptSelections(
  project: EditorProject,
  input: ReplaceTranscriptSelectionsInput,
): ProjectOperationResult<readonly TranscriptSelectionRange[]> {
  const transcript = requireTranscript(project, input.transcriptId);
  const asset = requireAsset(project, input.sourceAssetId);

  if (transcript.sourceAssetId !== asset.id) {
    throw new EngineError(
      "invalid_input",
      `Transcript '${transcript.id}' belongs to media asset '${transcript.sourceAssetId}', not '${asset.id}'.`,
    );
  }

  let nextProject = clearTranscriptSelections(project, {
    transcriptId: transcript.id,
    sourceAssetId: asset.id,
  }).project;
  const addedSelections: TranscriptSelectionRange[] = [];

  for (const range of [...input.ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const result = addTranscriptSelection(nextProject, {
      id: range.id,
      transcriptId: transcript.id,
      sourceAssetId: asset.id,
      start: range.start,
      end: range.end,
      label: range.label,
      metadata: range.metadata,
    });
    nextProject = result.project;
    if (!addedSelections.some((selection) => selection.id === result.value.id)) {
      addedSelections.push(result.value);
    }
  }

  return {
    project: nextProject,
    value: addedSelections,
  };
}

export function generateCaptionTrackFromTranscript(
  project: EditorProject,
  input: GenerateCaptionTrackFromTranscriptInput,
): ProjectOperationResult<CaptionTrack> {
  const transcript = requireTranscript(project, input.transcriptId);
  const asset = requireAsset(project, transcript.sourceAssetId);
  const captionTracks = projectCaptionTracks(project);
  const existingCaptionTrackId =
    input.existingCaptionTrackId ?? findGeneratedCaptionTrackIdForTranscript(project, transcript.id);

  if (input.existingCaptionTrackId !== undefined && captionTracks[input.existingCaptionTrackId] === undefined) {
    throw new EngineError("caption_track_not_found", `Caption track '${input.existingCaptionTrackId}' was not found.`);
  }

  const id = input.id ?? existingCaptionTrackId ?? createCaptionStableId("caption_track", [transcript.id, transcript.sourceAssetId]);
  const existingTrack = existingCaptionTrackId === undefined ? captionTracks[id] : captionTracks[existingCaptionTrackId];
  const duplicateTrack = captionTracks[id];

  if (duplicateTrack && duplicateTrack.id !== existingTrack?.id) {
    throw new EngineError("duplicate_id", `Caption track '${id}' already exists.`);
  }

  if (
    existingCaptionTrackId === undefined &&
    existingTrack !== undefined &&
    (existingTrack.editable || existingTrack.source?.transcriptId !== transcript.id)
  ) {
    throw new EngineError("duplicate_id", `Caption track '${id}' already exists.`);
  }

  const now = nowIso();
  const track: CaptionTrack = {
    id,
    name: normalizeName(input.name, existingTrack?.name ?? `${asset.name} Captions`),
    cues: input.cues ?? createTimelineCaptionCuesFromTranscript(project, transcript),
    editable: false,
    hidden: input.hidden ?? existingTrack?.hidden ?? false,
    source: {
      transcriptId: transcript.id,
      sourceAssetId: transcript.sourceAssetId,
      generatedAt: now,
    },
    createdAt: existingTrack?.createdAt ?? now,
    updatedAt: now,
  };
  const language = normalizeOptionalName(input.language ?? transcript.language ?? transcript.detectedLanguage ?? existingTrack?.language);
  if (language !== undefined) {
    assignOptional(track, "language", language);
  }

  const stylePresetId = normalizeOptionalName(input.stylePresetId ?? existingTrack?.stylePresetId);
  if (stylePresetId !== undefined) {
    assignOptional(track, "stylePresetId", stylePresetId);
  }

  if (input.metadata !== undefined) {
    assignOptional(track, "metadata", input.metadata);
  } else if (existingTrack?.metadata !== undefined) {
    assignOptional(track, "metadata", existingTrack.metadata);
  }

  const nextCaptionTracks = { ...captionTracks };
  if (existingCaptionTrackId !== undefined && existingCaptionTrackId !== id) {
    delete nextCaptionTracks[existingCaptionTrackId];
  }
  nextCaptionTracks[id] = track;

  const nextCaptionTrackOrder: CaptionTrackId[] = [];
  let insertedTrackId = false;
  for (const captionTrackId of projectCaptionTrackOrder(project)) {
    if (captionTrackId === id || captionTrackId === existingCaptionTrackId) {
      if (!insertedTrackId) {
        nextCaptionTrackOrder.push(id);
        insertedTrackId = true;
      }
      continue;
    }

    nextCaptionTrackOrder.push(captionTrackId);
  }
  if (!insertedTrackId) {
    nextCaptionTrackOrder.push(id);
  }

  return {
    project: touchProject(project, {
      captionTracks: nextCaptionTracks,
      captionTrackOrder: nextCaptionTrackOrder,
    }),
    value: track,
  };
}

export function removeCaptionTrack(project: EditorProject, captionTrackId: CaptionTrackId): ProjectOperationResult<CaptionTrack> {
  const captionTrack = projectCaptionTracks(project)[captionTrackId];
  if (!captionTrack) {
    throw new EngineError("caption_track_not_found", `Caption track '${captionTrackId}' was not found.`);
  }

  const captionTracks = { ...projectCaptionTracks(project) };
  delete captionTracks[captionTrackId];

  return {
    project: touchProject(project, {
      captionTracks,
      captionTrackOrder: projectCaptionTrackOrder(project).filter((orderedId) => orderedId !== captionTrackId),
    }),
    value: captionTrack,
  };
}

export function addTimelineTrack(
  project: EditorProject,
  input: AddTimelineTrackInput,
): ProjectOperationResult<TimelineTrack> {
  const id = input.id ?? createEngineId("track");

  if (findTrack(project.timeline, id)) {
    throw new EngineError("duplicate_id", `Timeline track '${id}' already exists.`);
  }

  const now = nowIso();
  const track: TimelineTrack = {
    id,
    kind: input.kind,
    name: normalizeName(input.name, defaultTrackName(project.timeline, input.kind)),
    clips: [],
    muted: input.muted ?? false,
    locked: input.locked ?? false,
    hidden: input.hidden ?? false,
    createdAt: now,
    updatedAt: now,
  };

  const tracks = [...project.timeline.tracks];
  const index = input.index === undefined ? tracks.length : clampInteger(input.index, 0, tracks.length);
  tracks.splice(index, 0, track);

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: track,
  };
}

export function removeTimelineTrack(project: EditorProject, trackId: TimelineTrackId): ProjectOperationResult<TimelineTrack> {
  const track = requireTrack(project.timeline, trackId);
  const removedClipIds = new Set(track.clips.map((clip) => clip.id));

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks: project.timeline.tracks.filter((timelineTrack) => timelineTrack.id !== track.id),
      selectedClipIds: project.timeline.selectedClipIds.filter((clipId) => !removedClipIds.has(clipId)),
    }),
    value: track,
  };
}

export function addClip(project: EditorProject, input: AddClipInput): ProjectOperationResult<TimelineClip> {
  const asset = requireAsset(project, input.assetId);
  const expectedTrackKind = trackKindForAsset(asset.kind);
  const now = nowIso();
  let tracks: readonly TimelineTrack[] = [...project.timeline.tracks];
  let targetTrack = input.trackId ? requireTrack(project.timeline, input.trackId) : findFirstEditableTrack(project.timeline, expectedTrackKind);

  if (targetTrack && targetTrack.kind !== expectedTrackKind) {
    throw new EngineError(
      "track_kind_mismatch",
      `Cannot place ${asset.kind} asset '${asset.id}' on ${targetTrack.kind} track '${targetTrack.id}'.`,
    );
  }

  if (!targetTrack) {
    targetTrack = {
      id: createEngineId("track"),
      kind: expectedTrackKind,
      name: defaultTrackName(project.timeline, expectedTrackKind),
      clips: [],
      muted: false,
      locked: false,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    };
    tracks = [...tracks, targetTrack];
  }

  assertTrackEditable(targetTrack);

  const id = input.id ?? createEngineId("clip");
  if (findClip(project.timeline, id)) {
    throw new EngineError("duplicate_id", `Timeline clip '${id}' already exists.`);
  }

  const sourceStart = assertNonNegative(input.sourceStart ?? 0, "Source start");
  const start = assertNonNegative(input.start, "Clip start");
  const duration = normalizeClipDuration(asset, sourceStart, input.duration);
  const clip: TimelineClip = {
    id,
    assetId: asset.id,
    trackId: targetTrack.id,
    start,
    duration,
    sourceStart,
    transform: normalizeTransform({ ...DEFAULT_TRANSFORM, ...input.transform }),
    crop: normalizeCrop({ ...DEFAULT_CROP, ...input.crop }),
    audio: normalizeAudio({ ...DEFAULT_AUDIO, ...input.audio }),
    createdAt: now,
    updatedAt: now,
  };
  const clipName = input.name?.trim();
  if (clipName) {
    assignOptional(clip, "name", clipName);
  }

  if (input.metadata !== undefined) {
    assignOptional(clip, "metadata", input.metadata);
  }

  assertClipFitsAsset(asset, clip);
  assertClipDoesNotOverlap(targetTrack, clip);

  tracks = replaceTrack(tracks, targetTrack.id, {
    ...targetTrack,
    clips: sortClips([...targetTrack.clips, clip]),
    updatedAt: now,
  });

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: clip,
  };
}

export function selectClips(project: EditorProject, input: SelectClipsInput): EditorProject {
  const mode = input.mode ?? "replace";
  const incomingIds = normalizeClipIds(input.clipIds);

  if (mode !== "clear") {
    for (const clipId of incomingIds) {
      requireClip(project.timeline, clipId);
    }
  }

  let selectedClipIds: readonly TimelineClipId[];
  const current = project.timeline.selectedClipIds;

  if (mode === "clear") {
    selectedClipIds = [];
  } else if (mode === "replace") {
    selectedClipIds = unique(incomingIds);
  } else {
    const selected = new Set(current);
    for (const clipId of incomingIds) {
      if (mode === "add") {
        selected.add(clipId);
      } else if (mode === "remove") {
        selected.delete(clipId);
      } else if (selected.has(clipId)) {
        selected.delete(clipId);
      } else {
        selected.add(clipId);
      }
    }
    selectedClipIds = [...selected];
  }

  if (sameIds(current, selectedClipIds)) {
    return project;
  }

  return withTimeline(project, {
    ...project.timeline,
    selectedClipIds,
  });
}

export function moveClip(
  project: EditorProject,
  clipId: TimelineClipId,
  input: MoveClipInput,
): ProjectOperationResult<TimelineClip> {
  if (input.start !== undefined && input.delta !== undefined) {
    throw new EngineError("invalid_input", "Move clip with either start or delta, not both.");
  }

  const located = requireLocatedClip(project.timeline, clipId);
  assertTrackEditable(located.track);

  let targetTrack = located.track;
  if (input.trackId !== undefined && input.trackId !== located.track.id) {
    targetTrack = requireTrack(project.timeline, input.trackId);
    assertTrackEditable(targetTrack);
    const asset = requireAsset(project, located.clip.assetId);
    const expectedKind = trackKindForAsset(asset.kind);
    if (targetTrack.kind !== expectedKind) {
      throw new EngineError(
        "track_kind_mismatch",
        `Cannot move clip '${clipId}' to ${targetTrack.kind} track '${targetTrack.id}'.`,
      );
    }
  }

  const rawStart = input.start ?? located.clip.start + (input.delta ?? 0);
  const start = input.clampToZero === false ? assertNonNegative(rawStart, "Clip start") : Math.max(0, assertFiniteNumber(rawStart, "Clip start"));
  const now = nowIso();
  const movedClip: TimelineClip = {
    ...located.clip,
    trackId: targetTrack.id,
    start,
    updatedAt: now,
  };

  assertClipDoesNotOverlap(targetTrack, movedClip, clipId);

  let tracks: readonly TimelineTrack[];
  if (targetTrack.id === located.track.id) {
    tracks = project.timeline.tracks.map((track) =>
      track.id === located.track.id
        ? {
            ...track,
            clips: sortClips(track.clips.map((clip) => (clip.id === clipId ? movedClip : clip))),
            updatedAt: now,
          }
        : track,
    );
  } else {
    tracks = project.timeline.tracks.map((track) => {
      if (track.id === located.track.id) {
        return {
          ...track,
          clips: track.clips.filter((clip) => clip.id !== clipId),
          updatedAt: now,
        };
      }

      if (track.id === targetTrack.id) {
        return {
          ...track,
          clips: sortClips([...track.clips, movedClip]),
          updatedAt: now,
        };
      }

      return track;
    });
  }

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: movedClip,
  };
}

export function removeClip(project: EditorProject, clipId: TimelineClipId): ProjectOperationResult<TimelineClip> {
  const located = requireLocatedClip(project.timeline, clipId);
  assertTrackEditable(located.track);

  const now = nowIso();
  const tracks = project.timeline.tracks.map((track) =>
    track.id === located.track.id
      ? {
          ...track,
          clips: track.clips.filter((clip) => clip.id !== clipId),
          updatedAt: now,
        }
      : track,
  );

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
      selectedClipIds: project.timeline.selectedClipIds.filter((selectedClipId) => selectedClipId !== clipId),
    }),
    value: located.clip,
  };
}

export function trimClip(
  project: EditorProject,
  clipId: TimelineClipId,
  input: TrimClipInput,
): ProjectOperationResult<TimelineClip> {
  if (input.end !== undefined && input.duration !== undefined) {
    throw new EngineError("invalid_input", "Trim clip with either end or duration, not both.");
  }

  const located = requireLocatedClip(project.timeline, clipId);
  assertTrackEditable(located.track);

  const asset = requireAsset(project, located.clip.assetId);
  const minDuration = input.minDuration ?? MIN_CLIP_DURATION_SECONDS;
  const previousStart = located.clip.start;
  const previousSourceStart = located.clip.sourceStart;
  const newStart = input.start === undefined ? previousStart : assertNonNegative(input.start, "Clip start");
  const startDelta = newStart - previousStart;
  const sourceStart =
    input.sourceStart === undefined
      ? assertNonNegative(previousSourceStart + startDelta, "Source start")
      : assertNonNegative(input.sourceStart, "Source start");
  const end = input.end ?? located.clip.start + located.clip.duration;
  const duration =
    input.duration === undefined
      ? assertMinimum(end - newStart, minDuration, "Clip duration")
      : assertMinimum(input.duration, minDuration, "Clip duration");
  const now = nowIso();
  const trimmedClip: TimelineClip = {
    ...located.clip,
    start: newStart,
    duration,
    sourceStart,
    updatedAt: now,
  };

  assertClipFitsAsset(asset, trimmedClip);
  assertClipDoesNotOverlap(located.track, trimmedClip, clipId);

  const tracks = project.timeline.tracks.map((track) =>
    track.id === located.track.id
      ? {
          ...track,
          clips: sortClips(track.clips.map((clip) => (clip.id === clipId ? trimmedClip : clip))),
          updatedAt: now,
        }
      : track,
  );

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: trimmedClip,
  };
}

export function splitClip(project: EditorProject, input: SplitClipInput): ProjectOperationResult<readonly [TimelineClip, TimelineClip]> {
  const located = requireLocatedClip(project.timeline, input.clipId);
  assertTrackEditable(located.track);

  const minDuration = input.minDuration ?? MIN_CLIP_DURATION_SECONDS;
  const splitTime = assertFiniteNumber(input.time, "Split time");
  const offset = splitTime - located.clip.start;
  const remainingDuration = located.clip.duration - offset;

  assertMinimum(offset, minDuration, "Left split duration");
  assertMinimum(remainingDuration, minDuration, "Right split duration");

  const now = nowIso();
  const rightClipId = input.newClipId ?? createEngineId("clip");
  if (findClip(project.timeline, rightClipId)) {
    throw new EngineError("duplicate_id", `Timeline clip '${rightClipId}' already exists.`);
  }

  const leftClip: TimelineClip = {
    ...located.clip,
    duration: offset,
    updatedAt: now,
  };
  const rightClip: TimelineClip = {
    ...located.clip,
    id: rightClipId,
    start: splitTime,
    duration: remainingDuration,
    sourceStart: located.clip.sourceStart + offset,
    createdAt: now,
    updatedAt: now,
  };

  const asset = requireAsset(project, located.clip.assetId);
  assertClipFitsAsset(asset, leftClip);
  assertClipFitsAsset(asset, rightClip);

  const tracks = project.timeline.tracks.map((track) =>
    track.id === located.track.id
      ? {
          ...track,
          clips: sortClips(track.clips.flatMap((clip) => (clip.id === input.clipId ? [leftClip, rightClip] : [clip]))),
          updatedAt: now,
        }
      : track,
  );

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: [leftClip, rightClip],
  };
}

export function setClipTransform(
  project: EditorProject,
  clipId: TimelineClipId,
  transform: Partial<ClipTransform>,
): ProjectOperationResult<TimelineClip> {
  return updateClip(project, clipId, (clip) => ({
    ...clip,
    transform: normalizeTransform({ ...clip.transform, ...transform }),
  }));
}

export function setClipCrop(
  project: EditorProject,
  clipId: TimelineClipId,
  crop: Partial<ClipCrop>,
): ProjectOperationResult<TimelineClip> {
  return updateClip(project, clipId, (clip) => ({
    ...clip,
    crop: normalizeCrop({ ...clip.crop, ...crop }),
  }));
}

export function setClipVolume(
  project: EditorProject,
  clipId: TimelineClipId,
  volume: number,
): ProjectOperationResult<TimelineClip> {
  return updateClip(project, clipId, (clip) => ({
    ...clip,
    audio: {
      ...clip.audio,
      volume: clamp(assertFiniteNumber(volume, "Clip volume"), 0, MAX_CLIP_VOLUME),
    },
  }));
}

export function setClipMuted(
  project: EditorProject,
  clipId: TimelineClipId,
  muted: boolean,
): ProjectOperationResult<TimelineClip> {
  return updateClip(project, clipId, (clip) => ({
    ...clip,
    audio: {
      ...clip.audio,
      muted,
    },
  }));
}

export function computeTimelineDuration(input: EditorProject | Timeline): Seconds {
  const timeline = timelineFrom(input);
  let duration = 0;

  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      duration = Math.max(duration, clip.start + clip.duration);
    }
  }

  return duration;
}

export function findActiveClips(input: EditorProject | Timeline, time: Seconds): readonly ActiveTimelineClip[] {
  const timeline = timelineFrom(input);
  const playbackTime = assertNonNegative(time, "Playback time");
  const activeClips: ActiveTimelineClip[] = [];

  timeline.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) {
      const clipEnd = clip.start + clip.duration;
      if (playbackTime >= clip.start && playbackTime < clipEnd) {
        const localTime = playbackTime - clip.start;
        activeClips.push({
          track,
          clip,
          trackIndex,
          localTime,
          sourceTime: clip.sourceStart + localTime,
        });
      }
    }
  });

  return activeClips;
}

export function getMediaAsset(project: EditorProject, assetId: MediaAssetId): MediaAsset | undefined {
  return project.mediaAssets[assetId];
}

export function getTranscript(project: EditorProject, transcriptId: TranscriptDocumentId): TranscriptDocument | undefined {
  return projectTranscripts(project)[transcriptId];
}

export function getTranscriptsForAsset(project: EditorProject, assetId: MediaAssetId): readonly TranscriptDocument[] {
  const transcripts = projectTranscripts(project);

  return projectTranscriptOrder(project)
    .map((transcriptId) => transcripts[transcriptId])
    .filter((transcript): transcript is TranscriptDocument => transcript !== undefined && transcript.sourceAssetId === assetId);
}

export function getCaptionTrack(project: EditorProject, captionTrackId: CaptionTrackId): CaptionTrack | undefined {
  return projectCaptionTracks(project)[captionTrackId];
}

export function getCaptionTracks(project: EditorProject): readonly CaptionTrack[] {
  const captionTracks = projectCaptionTracks(project);

  return projectCaptionTrackOrder(project)
    .map((captionTrackId) => captionTracks[captionTrackId])
    .filter((captionTrack): captionTrack is CaptionTrack => captionTrack !== undefined);
}

export function getTimelineClip(timeline: Timeline, clipId: TimelineClipId): TimelineClip | undefined {
  return findClip(timeline, clipId)?.clip;
}

export function getTimelineTrack(timeline: Timeline, trackId: TimelineTrackId): TimelineTrack | undefined {
  return findTrack(timeline, trackId);
}

function normalizeTranscriptForProject(project: EditorProject, transcript: TranscriptDocument): TranscriptDocument {
  const normalized = normalizeTranscriptDocument(transcript);
  const asset = requireAsset(project, normalized.sourceAssetId);

  if (asset.kind === "image") {
    throw new EngineError("invalid_input", `Cannot attach transcript '${normalized.id}' to image asset '${asset.id}'.`);
  }

  return normalized;
}

function findTranscriptIdForAsset(
  project: EditorProject,
  assetId: MediaAssetId,
  excludedTranscriptId?: TranscriptDocumentId,
): TranscriptDocumentId | undefined {
  const transcripts = projectTranscripts(project);

  return projectTranscriptOrder(project).find((transcriptId) => {
    const transcript = transcripts[transcriptId];
    return transcriptId !== excludedTranscriptId && transcript?.sourceAssetId === assetId;
  });
}

function projectTranscripts(project: EditorProject): Readonly<Record<TranscriptDocumentId, TranscriptDocument>> {
  return project.transcripts ?? {};
}

function projectTranscriptOrder(project: EditorProject): readonly TranscriptDocumentId[] {
  const transcripts = projectTranscripts(project);
  const seen = new Set<TranscriptDocumentId>();
  const transcriptOrder: TranscriptDocumentId[] = [];

  for (const transcriptId of project.transcriptOrder ?? Object.keys(transcripts)) {
    if (!seen.has(transcriptId) && transcripts[transcriptId] !== undefined) {
      seen.add(transcriptId);
      transcriptOrder.push(transcriptId);
    }
  }

  for (const transcriptId of Object.keys(transcripts)) {
    if (!seen.has(transcriptId)) {
      transcriptOrder.push(transcriptId);
    }
  }

  return transcriptOrder;
}

function projectTranscriptSelections(project: EditorProject): Readonly<Record<TranscriptSelectionId, TranscriptSelectionRange>> {
  return project.transcriptSelections ?? {};
}

function projectTranscriptSelectionOrder(project: EditorProject): readonly TranscriptSelectionId[] {
  const selections = projectTranscriptSelections(project);
  const seen = new Set<TranscriptSelectionId>();
  const selectionOrder: TranscriptSelectionId[] = [];

  for (const selectionId of project.transcriptSelectionOrder ?? Object.keys(selections)) {
    if (!seen.has(selectionId) && selections[selectionId] !== undefined) {
      seen.add(selectionId);
      selectionOrder.push(selectionId);
    }
  }

  for (const selectionId of Object.keys(selections)) {
    if (!seen.has(selectionId)) {
      selectionOrder.push(selectionId);
    }
  }

  return selectionOrder;
}

function projectCaptionTracks(project: EditorProject): Readonly<Record<CaptionTrackId, CaptionTrack>> {
  return project.captionTracks ?? {};
}

function projectCaptionTrackOrder(project: EditorProject): readonly CaptionTrackId[] {
  const captionTracks = projectCaptionTracks(project);
  const seen = new Set<CaptionTrackId>();
  const captionTrackOrder: CaptionTrackId[] = [];

  for (const captionTrackId of project.captionTrackOrder ?? Object.keys(captionTracks)) {
    if (!seen.has(captionTrackId) && captionTracks[captionTrackId] !== undefined) {
      seen.add(captionTrackId);
      captionTrackOrder.push(captionTrackId);
    }
  }

  for (const captionTrackId of Object.keys(captionTracks)) {
    if (!seen.has(captionTrackId)) {
      captionTrackOrder.push(captionTrackId);
    }
  }

  return captionTrackOrder;
}

function findGeneratedCaptionTrackIdForTranscript(
  project: EditorProject,
  transcriptId: TranscriptDocumentId,
): CaptionTrackId | undefined {
  const captionTracks = projectCaptionTracks(project);

  return projectCaptionTrackOrder(project).find(
    (captionTrackId) =>
      captionTracks[captionTrackId]?.editable === false && captionTracks[captionTrackId]?.source?.transcriptId === transcriptId,
  );
}

export function createTimelineCaptionCuesFromTranscript(project: EditorProject, transcript: TranscriptDocument): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];
  const sourceCues = createSourceCaptionCuesFromTranscript(transcript);
  const wordsById = new Map(transcript.words.map((word) => [word.id, word]));

  for (const sourceCue of sourceCues) {
    const text = sourceCue.text.trim();
    const source = sourceCue.source;
    if (!text) {
      continue;
    }
    if (!source) {
      continue;
    }

    for (const track of project.timeline.tracks) {
      for (const clip of track.clips) {
        if (clip.assetId !== transcript.sourceAssetId) {
          continue;
        }

        const clipSourceStart = clip.sourceStart;
        const clipSourceEnd = clip.sourceStart + clip.duration;
        const cueSourceStart = source.sourceStart;
        const cueSourceEnd = source.sourceEnd;
        const sourceStart = roundTimelineSeconds(Math.max(cueSourceStart, clipSourceStart));
        const sourceEnd = roundTimelineSeconds(Math.min(cueSourceEnd, clipSourceEnd));
        if (sourceEnd <= sourceStart + TIME_EPSILON_SECONDS) {
          continue;
        }

        const start = roundTimelineSeconds(clip.start + sourceStart - clip.sourceStart);
        const end = roundTimelineSeconds(clip.start + sourceEnd - clip.sourceStart);
        if (end <= start + TIME_EPSILON_SECONDS) {
          continue;
        }

        const captionText = timelineCaptionTextForSourceCue(sourceCue, wordsById, sourceStart, sourceEnd);
        if (!captionText.text) {
          continue;
        }

        cues.push({
          id: createCaptionStableId("caption_cue", [transcript.id, sourceCue.id, clip.id, sourceStart, sourceEnd, captionText.text]),
          start,
          end,
          text: captionText.text,
          hidden: false,
          source: {
            transcriptId: transcript.id,
            transcriptSegmentId: source.transcriptSegmentId,
            ...(captionText.wordIds.length === 0 ? {} : { transcriptWordIds: captionText.wordIds }),
            sourceAssetId: transcript.sourceAssetId,
            sourceStart,
            sourceEnd,
            timelineClipId: clip.id,
          },
        });
      }
    }
  }

  return sortCaptionCues(cues);
}

function timelineCaptionTextForSourceCue(
  sourceCue: CaptionCue,
  wordsById: ReadonlyMap<string, TranscriptWord>,
  sourceStart: Seconds,
  sourceEnd: Seconds,
): { readonly text: string; readonly wordIds: readonly string[] } {
  const sourceWordIds = sourceCue.source?.transcriptWordIds ?? [];
  const words = sourceWordIds
    .map((wordId) => wordsById.get(wordId))
    .filter((word): word is TranscriptWord =>
      word !== undefined &&
      word.text.trim() !== "" &&
      word.end > sourceStart + TIME_EPSILON_SECONDS &&
      word.start < sourceEnd - TIME_EPSILON_SECONDS,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));

  if (words.length === 0) {
    return {
      text: normalizeCaptionText(sourceCue.text),
      wordIds: [],
    };
  }

  return {
    text: normalizeCaptionText(words.map((word) => word.text).join(" ")),
    wordIds: words.map((word) => word.id),
  };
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

function sortCaptionCues(cues: readonly CaptionCue[]): readonly CaptionCue[] {
  return [...cues].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
}

function filterTranscriptSelections(
  project: EditorProject,
  input: ClearTranscriptSelectionsInput,
): {
  readonly selections: Readonly<Record<TranscriptSelectionId, TranscriptSelectionRange>>;
  readonly order: readonly TranscriptSelectionId[];
} {
  const selections: Record<TranscriptSelectionId, TranscriptSelectionRange> = {};
  const order: TranscriptSelectionId[] = [];

  for (const selectionId of projectTranscriptSelectionOrder(project)) {
    const selection = projectTranscriptSelections(project)[selectionId];
    if (!selection) {
      continue;
    }

    const matchesTranscript = input.transcriptId === undefined || selection.transcriptId === input.transcriptId;
    const matchesAsset = input.sourceAssetId === undefined || selection.sourceAssetId === input.sourceAssetId;
    if (matchesTranscript && matchesAsset) {
      continue;
    }

    selections[selection.id] = selection;
    order.push(selection.id);
  }

  return { selections, order };
}

function updateClip(
  project: EditorProject,
  clipId: TimelineClipId,
  updater: (clip: TimelineClip) => TimelineClip,
): ProjectOperationResult<TimelineClip> {
  const located = requireLocatedClip(project.timeline, clipId);
  assertTrackEditable(located.track);

  const now = nowIso();
  const updatedClip = {
    ...updater(located.clip),
    updatedAt: now,
  };
  const tracks = project.timeline.tracks.map((track) =>
    track.id === located.track.id
      ? {
          ...track,
          clips: sortClips(track.clips.map((clip) => (clip.id === clipId ? updatedClip : clip))),
          updatedAt: now,
        }
      : track,
  );

  return {
    project: withTimeline(project, {
      ...project.timeline,
      tracks,
    }),
    value: updatedClip,
  };
}

function touchProject(project: EditorProject, patch: Partial<EditorProject>): EditorProject {
  return {
    ...project,
    ...patch,
    updatedAt: nowIso(),
    version: project.version + 1,
  };
}

function withTimeline(project: EditorProject, timeline: Timeline): EditorProject {
  return touchProject(project, { timeline });
}

function timelineFrom(input: EditorProject | Timeline): Timeline {
  return "timeline" in input ? input.timeline : input;
}

function requireAsset(project: EditorProject, assetId: MediaAssetId): MediaAsset {
  const asset = project.mediaAssets[assetId];
  if (!asset) {
    throw new EngineError("asset_not_found", `Media asset '${assetId}' was not found.`);
  }

  return asset;
}

function requireTranscript(project: EditorProject, transcriptId: TranscriptDocumentId): TranscriptDocument {
  const transcript = projectTranscripts(project)[transcriptId];
  if (!transcript) {
    throw new EngineError("transcript_not_found", `Transcript '${transcriptId}' was not found.`);
  }

  return transcript;
}

function requireTrack(timeline: Timeline, trackId: TimelineTrackId): TimelineTrack {
  const track = findTrack(timeline, trackId);
  if (!track) {
    throw new EngineError("track_not_found", `Timeline track '${trackId}' was not found.`);
  }

  return track;
}

function requireClip(timeline: Timeline, clipId: TimelineClipId): TimelineClip {
  const located = findClip(timeline, clipId);
  if (!located) {
    throw new EngineError("clip_not_found", `Timeline clip '${clipId}' was not found.`);
  }

  return located.clip;
}

function requireLocatedClip(timeline: Timeline, clipId: TimelineClipId): LocatedClip {
  const located = findClip(timeline, clipId);
  if (!located) {
    throw new EngineError("clip_not_found", `Timeline clip '${clipId}' was not found.`);
  }

  return located;
}

interface LocatedClip {
  readonly track: TimelineTrack;
  readonly clip: TimelineClip;
  readonly trackIndex: number;
  readonly clipIndex: number;
}

function findClip(timeline: Timeline, clipId: TimelineClipId): LocatedClip | undefined {
  for (let trackIndex = 0; trackIndex < timeline.tracks.length; trackIndex += 1) {
    const track = timeline.tracks[trackIndex];
    const clipIndex = track.clips.findIndex((clip) => clip.id === clipId);
    if (clipIndex !== -1) {
      return {
        track,
        clip: track.clips[clipIndex],
        trackIndex,
        clipIndex,
      };
    }
  }

  return undefined;
}

function findTrack(timeline: Timeline, trackId: TimelineTrackId): TimelineTrack | undefined {
  return timeline.tracks.find((track) => track.id === trackId);
}

function findFirstEditableTrack(timeline: Timeline, kind: TrackKind): TimelineTrack | undefined {
  return timeline.tracks.find((track) => track.kind === kind && !track.locked);
}

function replaceTrack(tracks: readonly TimelineTrack[], trackId: TimelineTrackId, replacement: TimelineTrack): readonly TimelineTrack[] {
  return tracks.map((track) => (track.id === trackId ? replacement : track));
}

function assertTrackEditable(track: TimelineTrack): void {
  if (track.locked) {
    throw new EngineError("locked_track", `Timeline track '${track.id}' is locked.`);
  }
}

function trackKindForAsset(kind: MediaAsset["kind"]): TrackKind {
  return kind === "audio" ? "audio" : "video";
}

function normalizeClipDuration(asset: MediaAsset, sourceStart: Seconds, duration: Seconds | undefined): Seconds {
  if (duration !== undefined) {
    return assertMinimum(duration, MIN_CLIP_DURATION_SECONDS, "Clip duration");
  }

  if (asset.kind === "image") {
    return DEFAULT_IMAGE_DURATION_SECONDS;
  }

  if (asset.duration === undefined) {
    throw new EngineError("invalid_input", `Clip duration is required for media asset '${asset.id}' without known duration.`);
  }

  return assertMinimum(asset.duration - sourceStart, MIN_CLIP_DURATION_SECONDS, "Clip duration");
}

function normalizeSourceRange(start: Seconds, end: Seconds, sourceDuration: Seconds | undefined): { readonly start: Seconds; readonly end: Seconds } {
  const normalizedStart = assertNonNegative(start, "Transcript selection start");
  const normalizedEnd = assertNonNegative(end, "Transcript selection end");
  const rangeStart = Math.min(normalizedStart, normalizedEnd);
  const rangeEnd = Math.max(normalizedStart, normalizedEnd);

  if (sourceDuration === undefined) {
    return {
      start: rangeStart,
      end: rangeEnd,
    };
  }

  const safeDuration = assertNonNegative(sourceDuration, "Source duration");
  return {
    start: clamp(rangeStart, 0, safeDuration),
    end: clamp(rangeEnd, 0, safeDuration),
  };
}

function assertClipFitsAsset(asset: MediaAsset, clip: TimelineClip): void {
  if (clip.sourceStart < 0) {
    throw new EngineError("invalid_input", "Clip source start cannot be negative.");
  }

  if (clip.duration < MIN_CLIP_DURATION_SECONDS) {
    throw new EngineError("invalid_input", `Clip duration must be at least ${MIN_CLIP_DURATION_SECONDS} seconds.`);
  }

  if (asset.kind === "image" || asset.duration === undefined) {
    return;
  }

  const sourceEnd = clip.sourceStart + clip.duration;
  if (sourceEnd > asset.duration + TIME_EPSILON_SECONDS) {
    throw new EngineError(
      "invalid_input",
      `Clip '${clip.id}' exceeds media asset '${asset.id}' duration (${asset.duration}s).`,
    );
  }
}

function assertClipDoesNotOverlap(
  track: TimelineTrack,
  candidate: TimelineClip,
  excludedClipId?: TimelineClipId,
): void {
  const overlappingClip = track.clips.find(
    (clip) => clip.id !== excludedClipId && clipsOverlap(clip, candidate),
  );

  if (!overlappingClip) {
    return;
  }

  throw new EngineError(
    "clip_overlap",
    `Clip '${candidate.id}' overlaps clip '${overlappingClip.id}' on timeline track '${track.id}'.`,
  );
}

function clipsOverlap(a: TimelineClip, b: TimelineClip): boolean {
  const aEnd = a.start + a.duration;
  const bEnd = b.start + b.duration;

  return a.start < bEnd - TIME_EPSILON_SECONDS && aEnd > b.start + TIME_EPSILON_SECONDS;
}

function normalizeTimelineSettings(settings: Partial<TimelineSettings> | undefined): TimelineSettings {
  const merged = {
    ...DEFAULT_TIMELINE_SETTINGS,
    ...settings,
  };

  return {
    width: assertPositive(merged.width, "Timeline width"),
    height: assertPositive(merged.height, "Timeline height"),
    fps: assertPositive(merged.fps, "Timeline fps"),
    sampleRate: assertPositive(merged.sampleRate, "Timeline sample rate"),
  };
}

function normalizeTransform(transform: ClipTransform): ClipTransform {
  const scaleX = assertFiniteNumber(transform.scaleX, "Transform scaleX");
  const scaleY = assertFiniteNumber(transform.scaleY, "Transform scaleY");

  if (scaleX === 0 || scaleY === 0) {
    throw new EngineError("invalid_input", "Transform scale cannot be zero.");
  }

  return {
    x: assertFiniteNumber(transform.x, "Transform x"),
    y: assertFiniteNumber(transform.y, "Transform y"),
    scaleX,
    scaleY,
    rotation: assertFiniteNumber(transform.rotation, "Transform rotation"),
    opacity: clamp(assertFiniteNumber(transform.opacity, "Transform opacity"), 0, 1),
  };
}

function normalizeCrop(crop: ClipCrop): ClipCrop {
  const normalized = {
    top: clamp(assertFiniteNumber(crop.top, "Crop top"), 0, 1),
    right: clamp(assertFiniteNumber(crop.right, "Crop right"), 0, 1),
    bottom: clamp(assertFiniteNumber(crop.bottom, "Crop bottom"), 0, 1),
    left: clamp(assertFiniteNumber(crop.left, "Crop left"), 0, 1),
  };

  if (normalized.left + normalized.right >= 1 || normalized.top + normalized.bottom >= 1) {
    throw new EngineError("invalid_input", "Crop cannot remove the full clip width or height.");
  }

  return normalized;
}

function normalizeAudio(audio: ClipAudio): ClipAudio {
  return {
    volume: clamp(assertFiniteNumber(audio.volume, "Clip volume"), 0, MAX_CLIP_VOLUME),
    muted: audio.muted,
  };
}

function normalizeClipIds(input: TimelineClipId | readonly TimelineClipId[] | undefined): readonly TimelineClipId[] {
  if (input === undefined) {
    return [];
  }

  return typeof input === "string" ? [input] : input;
}

function unique(ids: readonly TimelineClipId[]): readonly TimelineClipId[] {
  return [...new Set(ids)];
}

function sameIds(a: readonly TimelineClipId[], b: readonly TimelineClipId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function sortClips(clips: readonly TimelineClip[]): readonly TimelineClip[] {
  return [...clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

function defaultTrackName(timeline: Timeline, kind: TrackKind): string {
  const count = timeline.tracks.filter((track) => track.kind === kind).length + 1;
  return kind === "video" ? `Video ${count}` : `Audio ${count}`;
}

function normalizeName(value: string | undefined, fallback: string): string {
  const normalized = value?.trim();
  return normalized ? normalized : fallback;
}

function normalizeOptionalName(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function normalizeRequiredString(value: string, message: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new EngineError("invalid_input", message);
  }

  return normalized;
}

function assertPositive(value: number, label: string): number {
  const finite = assertFiniteNumber(value, label);
  if (finite <= 0) {
    throw new EngineError("invalid_input", `${label} must be greater than zero.`);
  }

  return finite;
}

function assertNonNegative(value: number, label: string): number {
  const finite = assertFiniteNumber(value, label);
  if (finite < 0) {
    throw new EngineError("invalid_input", `${label} cannot be negative.`);
  }

  return finite;
}

function assertMinimum(value: number, minimum: number, label: string): number {
  const finite = assertFiniteNumber(value, label);
  if (finite < minimum) {
    throw new EngineError("invalid_input", `${label} must be at least ${minimum}.`);
  }

  return finite;
}

function assertFiniteNumber(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new EngineError("invalid_input", `${label} must be a finite number.`);
  }

  return value;
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.trunc(clamp(assertFiniteNumber(value, "Index"), min, max));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTimelineSeconds(value: Seconds): Seconds {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function nowIso(): string {
  return new Date().toISOString();
}

function assignOptional<TObject extends object, TKey extends keyof TObject>(
  object: TObject,
  key: TKey,
  value: TObject[TKey],
): void {
  Object.assign(object, { [key]: value });
}
