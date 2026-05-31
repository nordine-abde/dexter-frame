import { addTimelineTrack, createProject } from "./operations";
import type { CreateProjectInput, EditorProject } from "./types";

export const DEFAULT_VIDEO_OVERLAY_TRACK_ID = "track-video-2";
export const DEFAULT_VIDEO_PRIMARY_TRACK_ID = "track-video-1";
export const DEFAULT_AUDIO_PRIMARY_TRACK_ID = "track-audio-1";

export type ProjectWorkspaceType = "editing" | "ai editing" | "captions" | "clipping";

export interface CreateDefaultProjectInput extends CreateProjectInput {
  readonly workspaceType?: ProjectWorkspaceType;
  readonly workspacePreset?: string;
}

export function createDefaultEditorProject(input: CreateDefaultProjectInput = {}): EditorProject {
  const metadata =
    input.workspaceType === undefined
      ? input.metadata
      : {
          ...input.metadata,
          workspaceType: input.workspaceType,
          workspacePreset: input.workspacePreset ?? workspacePresetForType(input.workspaceType),
        };

  const projectInput: CreateProjectInput = {
    id: input.id,
    name: input.name,
    settings: {
      fps: 30,
      width: 1920,
      height: 1080,
      ...input.settings,
    },
    ...(metadata !== undefined ? { metadata } : {}),
  };

  let project = createProject(projectInput);

  project = addTimelineTrack(project, { id: DEFAULT_VIDEO_OVERLAY_TRACK_ID, kind: "video", name: "V2" }).project;
  project = addTimelineTrack(project, { id: DEFAULT_VIDEO_PRIMARY_TRACK_ID, kind: "video", name: "V1" }).project;
  project = addTimelineTrack(project, { id: DEFAULT_AUDIO_PRIMARY_TRACK_ID, kind: "audio", name: "A1" }).project;

  return project;
}

export function workspacePresetForType(workspaceType: ProjectWorkspaceType): string {
  switch (workspaceType) {
    case "ai editing":
      return "transcription-ai-editing";
    case "captions":
      return "transcription-captions";
    case "clipping":
      return "clips";
    case "editing":
    default:
      return "editor";
  }
}
