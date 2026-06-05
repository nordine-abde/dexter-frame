import { describe, expect, it } from 'vitest';
import { createDefaultEditorProject } from '../engine';
import {
  AI_EDIT_METADATA_VERSION,
  activeSavedAiEditProposalId,
  projectWorkspacePresetFromMetadata,
  projectWorkspaceTypeFromMetadata,
  savedAiEditProposalsForProject,
  stripFastModeProjectMetadata,
  withProjectWorkspaceMetadata,
  withSavedAiEditProposalRecords,
  type SavedAiEditProposalRecord,
} from './index';

describe('project metadata', () => {
  it('normalizes workspace metadata and legacy presets from one owner', () => {
    expect(projectWorkspaceTypeFromMetadata({ workspacePreset: 'fast-ai-editor' })).toBe('fast ai editor');
    expect(projectWorkspacePresetFromMetadata({ workspaceType: 'clipping' })).toBe('clips');
    expect(withProjectWorkspaceMetadata({ owner: 'kept' }, 'fast ai clip maker')).toMatchObject({
      owner: 'kept',
      projectMetadataVersion: 1,
      workspaceType: 'fast ai clip maker',
      workspacePreset: 'fast-ai-clip-maker',
    });
  });

  it('writes and reads saved AI edit proposal records with an active id', () => {
    const record: SavedAiEditProposalRecord = {
      id: 'proposal-1',
      version: AI_EDIT_METADATA_VERSION,
      transcriptId: 'transcript-1',
      sourceAssetId: 'asset-1',
      sourceAssetName: 'Interview',
      prompt: 'Cut pauses',
      providerId: 'openai',
      model: 'gpt-test',
      baseUrl: 'https://example.test',
      temperature: 0.2,
      maxCompletionTokens: 1000,
      jsonMode: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      proposal: {
        proposal: {
          transcriptId: 'transcript-1',
          sourceAssetId: 'asset-1',
          title: 'Clean cut',
          summary: 'Keep the main answer.',
          keepRanges: [],
        },
        ranges: [],
        warnings: [],
        rawText: '{}',
      },
    };

    const project = createDefaultEditorProject({
      metadata: withSavedAiEditProposalRecords(undefined, [record], record.id),
    });

    expect(savedAiEditProposalsForProject(project)).toEqual([record]);
    expect(activeSavedAiEditProposalId(project)).toBe(record.id);
    expect(withSavedAiEditProposalRecords(project.metadata, [], null)).not.toHaveProperty('activeAiEditProposalId');
  });

  it('strips embedded fast-mode run state from standalone clip metadata', () => {
    expect(
      stripFastModeProjectMetadata({
        projectMetadataVersion: 1,
        fastModeRuns: [{ id: 'run-1' }],
        activeFastModeRunId: 'run-1',
        workspaceType: 'fast ai clip maker',
      }),
    ).toEqual({
      projectMetadataVersion: 1,
      workspaceType: 'fast ai clip maker',
    });
  });
});
