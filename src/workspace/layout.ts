import type { ProjectWorkspaceType } from "../engine";

export type WorkspaceSectionId =
  | "media"
  | "preview"
  | "inspector"
  | "transcription"
  | "transcript"
  | "clips"
  | "fast-ai-clip-maker"
  | "timeline";
export type WorkspacePresetId = "editing" | "ai-editing" | "captions" | "clipping" | "fast-ai-clip-maker";

export interface WorkspaceSectionDefinition {
  readonly id: WorkspaceSectionId;
  readonly label: string;
}

export interface WorkspacePanelState {
  readonly id: WorkspaceSectionId;
  readonly visible: boolean;
  readonly size: number;
}

export interface WorkspacePresetDefinition {
  readonly id: WorkspacePresetId;
  readonly label: string;
}

export const WORKSPACE_SECTIONS: readonly WorkspaceSectionDefinition[] = [
  { id: "media", label: "Media" },
  { id: "preview", label: "Preview" },
  { id: "inspector", label: "Inspector" },
  { id: "transcription", label: "Transcription" },
  { id: "transcript", label: "Edit from Transcription" },
  { id: "clips", label: "Clips" },
  { id: "fast-ai-clip-maker", label: "Fast AI Clip Maker" },
  { id: "timeline", label: "Timeline" },
];

export const WORKSPACE_PRESETS: readonly WorkspacePresetDefinition[] = [
  { id: "editing", label: "Editing" },
  { id: "ai-editing", label: "AI Editing" },
  { id: "captions", label: "Captions" },
  { id: "clipping", label: "Clipping" },
  { id: "fast-ai-clip-maker", label: "Fast AI Clip Maker" },
];

const DEFAULT_SECTION_SIZES: Record<WorkspaceSectionId, number> = {
  media: 0.85,
  preview: 2,
  inspector: 1,
  transcription: 2,
  transcript: 2,
  clips: 2.2,
  "fast-ai-clip-maker": 2.4,
  timeline: 1.15,
};

const PRESET_VISIBLE_SECTIONS: Record<WorkspacePresetId, readonly WorkspaceSectionId[]> = {
  editing: ["media", "preview", "inspector", "timeline"],
  "ai-editing": ["media", "transcription", "transcript", "preview", "timeline"],
  captions: ["media", "transcription", "transcript", "preview", "timeline"],
  clipping: ["media", "transcription", "clips", "preview", "timeline"],
  "fast-ai-clip-maker": ["media", "transcription", "fast-ai-clip-maker", "preview", "timeline"],
};

export function createWorkspaceLayoutForPreset(presetId: WorkspacePresetId): WorkspacePanelState[] {
  const presetSections = PRESET_VISIBLE_SECTIONS[presetId];
  const visibleSections = new Set(presetSections);
  const orderedSections = [
    ...presetSections,
    ...WORKSPACE_SECTIONS.map((section) => section.id).filter((sectionId) => !visibleSections.has(sectionId)),
  ];

  return orderedSections.map((sectionId) => ({
    id: sectionId,
    visible: visibleSections.has(sectionId),
    size: DEFAULT_SECTION_SIZES[sectionId],
  }));
}

export function workspacePresetForProjectType(workspaceType: ProjectWorkspaceType): WorkspacePresetId {
  switch (workspaceType) {
    case "ai editing":
      return "ai-editing";
    case "captions":
      return "captions";
    case "clipping":
      return "clipping";
    case "fast ai clip maker":
      return "fast-ai-clip-maker";
    case "editing":
    default:
      return "editing";
  }
}

export function workspacePresetFromMetadata(metadata: Readonly<Record<string, unknown>> | undefined): WorkspacePresetId {
  const workspaceType = metadata?.workspaceType;
  if (isProjectWorkspaceType(workspaceType)) {
    return workspacePresetForProjectType(workspaceType);
  }

  switch (metadata?.workspacePreset) {
    case "transcription-ai-editing":
      return "ai-editing";
    case "transcription-captions":
      return "captions";
    case "clips":
      return "clipping";
    case "fast-ai-clip-maker":
      return "fast-ai-clip-maker";
    case "editor":
    default:
      return "editing";
  }
}

function isProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return value === "editing" || value === "ai editing" || value === "captions" || value === "clipping" || value === "fast ai clip maker";
}
