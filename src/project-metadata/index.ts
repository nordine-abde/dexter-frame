import type { AiClipValidatedProposal } from '../ai-clipping/types';
import type { AiEditValidatedProposal } from '../ai-editing/types';
import type { ProjectWorkspaceType } from '../engine/project-factory';
import type { EditorProject } from '../engine/types';

export const PROJECT_METADATA_SCHEMA_VERSION = 1 as const;
export const PROJECT_METADATA_SCHEMA_VERSION_KEY = 'projectMetadataVersion';
export const WORKSPACE_TYPE_METADATA_KEY = 'workspaceType';
export const WORKSPACE_PRESET_METADATA_KEY = 'workspacePreset';
export const AI_EDIT_METADATA_VERSION = 1 as const;
export const AI_EDIT_METADATA_PROPOSALS_KEY = 'aiEditProposals';
export const AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY = 'activeAiEditProposalId';
export const AI_CLIP_METADATA_VERSION = 1 as const;
export const AI_CLIP_METADATA_PROPOSALS_KEY = 'aiClipProposals';
export const AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY = 'activeAiClipProposalId';
export const FAST_MODE_RUNS_METADATA_KEY = 'fastModeRuns';
export const FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY = 'activeFastModeRunId';

export type ProjectMetadata = Readonly<Record<string, unknown>>;

export interface SavedAiClipProposalRecord {
  readonly id: string;
  readonly version: typeof AI_CLIP_METADATA_VERSION;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly prompt: string;
  readonly providerId?: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode: boolean;
  readonly createdAt: string;
  readonly proposal: AiClipValidatedProposal;
}

export interface SavedAiEditProposalRecord {
  readonly id: string;
  readonly version: typeof AI_EDIT_METADATA_VERSION;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly prompt: string;
  readonly providerId: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode: boolean;
  readonly createdAt: string;
  readonly proposal: AiEditValidatedProposal;
}

export function withProjectMetadataPatch(
  metadata: ProjectMetadata | undefined,
  patch: Readonly<Record<string, unknown>>,
  deleteKeys: readonly string[] = [],
): Record<string, unknown> {
  const nextMetadata: Record<string, unknown> = {
    ...(metadata ?? {}),
    [PROJECT_METADATA_SCHEMA_VERSION_KEY]: PROJECT_METADATA_SCHEMA_VERSION,
    ...patch,
  };

  for (const key of deleteKeys) {
    delete nextMetadata[key];
  }

  return nextMetadata;
}

export function withProjectMetadata(
  project: EditorProject,
  metadata: ProjectMetadata,
  updatedAt?: string,
): EditorProject {
  return {
    ...project,
    metadata,
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

export function withProjectWorkspaceMetadata(
  metadata: ProjectMetadata | undefined,
  workspaceType: ProjectWorkspaceType,
  workspacePreset = projectWorkspacePresetForType(workspaceType),
): Record<string, unknown> {
  return withProjectMetadataPatch(metadata, {
    [WORKSPACE_TYPE_METADATA_KEY]: workspaceType,
    [WORKSPACE_PRESET_METADATA_KEY]: workspacePreset,
  });
}

export function projectWorkspacePresetForType(workspaceType: ProjectWorkspaceType): string {
  switch (workspaceType) {
    case 'ai editing':
      return 'transcription-ai-editing';
    case 'captions':
      return 'transcription-captions';
    case 'clipping':
      return 'clips';
    case 'fast ai clip maker':
      return 'fast-ai-clip-maker';
    case 'fast ai editor':
      return 'fast-ai-editor';
    case 'editing':
    default:
      return 'editor';
  }
}

export function projectWorkspaceTypeFromMetadata(metadata: ProjectMetadata | undefined): ProjectWorkspaceType | undefined {
  const workspaceType = metadata?.[WORKSPACE_TYPE_METADATA_KEY];
  if (isProjectWorkspaceType(workspaceType)) {
    return workspaceType;
  }

  switch (metadata?.[WORKSPACE_PRESET_METADATA_KEY]) {
    case 'fast-ai-clip-maker':
      return 'fast ai clip maker';
    case 'fast-ai-editor':
      return 'fast ai editor';
    default:
      return undefined;
  }
}

export function projectWorkspacePresetFromMetadata(metadata: ProjectMetadata | undefined): string {
  const workspaceType = projectWorkspaceTypeFromMetadata(metadata);
  if (workspaceType) {
    return projectWorkspacePresetForType(workspaceType);
  }

  const workspacePreset = metadata?.[WORKSPACE_PRESET_METADATA_KEY];
  return typeof workspacePreset === 'string' ? workspacePreset : 'editor';
}

export function isStandardProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return value === 'editing' || value === 'ai editing' || value === 'captions' || value === 'clipping';
}

export function isProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return (
    value === 'editing' ||
    value === 'ai editing' ||
    value === 'captions' ||
    value === 'clipping' ||
    value === 'fast ai clip maker' ||
    value === 'fast ai editor'
  );
}

export function withSavedAiEditProposalRecords(
  metadata: ProjectMetadata | undefined,
  records: readonly SavedAiEditProposalRecord[],
  activeProposalId: string | null,
): Record<string, unknown> {
  return withProjectMetadataPatch(
    metadata,
    {
      [AI_EDIT_METADATA_PROPOSALS_KEY]: records,
      ...(activeProposalId === null ? {} : { [AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY]: activeProposalId }),
    },
    activeProposalId === null ? [AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY] : [],
  );
}

export function withSavedAiClipProposalRecords(
  metadata: ProjectMetadata | undefined,
  records: readonly SavedAiClipProposalRecord[],
  activeProposalId: string | null,
): Record<string, unknown> {
  return withProjectMetadataPatch(
    metadata,
    {
      [AI_CLIP_METADATA_PROPOSALS_KEY]: records,
      ...(activeProposalId === null ? {} : { [AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY]: activeProposalId }),
    },
    activeProposalId === null ? [AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY] : [],
  );
}

export function savedAiEditProposalsForProject(sourceProject: EditorProject): readonly SavedAiEditProposalRecord[] {
  const value = sourceProject.metadata?.[AI_EDIT_METADATA_PROPOSALS_KEY];
  return Array.isArray(value) ? value.filter(isSavedAiEditProposalRecord) : [];
}

export function activeSavedAiEditProposalId(sourceProject: EditorProject) {
  const value = sourceProject.metadata?.[AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY];
  return typeof value === 'string' ? value : null;
}

export function savedAiClipProposalsForProject(sourceProject: EditorProject): readonly SavedAiClipProposalRecord[] {
  const value = sourceProject.metadata?.[AI_CLIP_METADATA_PROPOSALS_KEY];
  return Array.isArray(value) ? value.filter(isSavedAiClipProposalRecord) : [];
}

export function activeSavedAiClipProposalId(sourceProject: EditorProject) {
  const value = sourceProject.metadata?.[AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY];
  return typeof value === 'string' ? value : null;
}

export function stripFastModeProjectMetadata(metadata: ProjectMetadata | undefined): Record<string, unknown> {
  return withProjectMetadataPatch(metadata, {}, [
    FAST_MODE_RUNS_METADATA_KEY,
    FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY,
  ]);
}

function isSavedAiEditProposalRecord(value: unknown): value is SavedAiEditProposalRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Partial<SavedAiEditProposalRecord>;
  return (
    record.version === AI_EDIT_METADATA_VERSION &&
    typeof record.id === 'string' &&
    typeof record.transcriptId === 'string' &&
    typeof record.sourceAssetId === 'string' &&
    typeof record.createdAt === 'string' &&
    isAiEditValidatedProposal(record.proposal)
  );
}

function isSavedAiClipProposalRecord(value: unknown): value is SavedAiClipProposalRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Partial<SavedAiClipProposalRecord>;
  return (
    record.version === AI_CLIP_METADATA_VERSION &&
    typeof record.id === 'string' &&
    typeof record.transcriptId === 'string' &&
    typeof record.sourceAssetId === 'string' &&
    typeof record.createdAt === 'string' &&
    isAiClipValidatedProposal(record.proposal)
  );
}

function isAiEditValidatedProposal(value: unknown): value is AiEditValidatedProposal {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'proposal' in value &&
      Array.isArray((value as { ranges?: unknown }).ranges) &&
      Array.isArray((value as { warnings?: unknown }).warnings),
  );
}

function isAiClipValidatedProposal(value: unknown): value is AiClipValidatedProposal {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'proposal' in value &&
      Array.isArray((value as { clips?: unknown }).clips) &&
      Array.isArray((value as { warnings?: unknown }).warnings),
  );
}
