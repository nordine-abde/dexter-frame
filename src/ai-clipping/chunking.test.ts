import { describe, expect, it } from 'vitest';
import type { TranscriptDocument } from '../transcription';
import { planAiClipTranscriptChunks } from './chunking';

function transcriptWithSegments(count: number): TranscriptDocument {
  return {
    id: 'transcript-1',
    sourceAssetId: 'asset-1',
    sourceAssetName: 'Interview',
    sourceDuration: count * 10,
    providerId: 'imported',
    modelId: 'manual',
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'completed',
    text: Array.from({ length: count }, (_, index) => `Segment ${index + 1}`).join(' '),
    segments: Array.from({ length: count }, (_, index) => ({
      id: `segment-${index + 1}`,
      start: index * 10,
      end: index * 10 + 8,
      text: `Segment ${index + 1}`,
      wordIds: [],
    })),
    words: [],
    speakers: [],
    warnings: [],
    sourceChunks: [],
  };
}

describe('AI clipping chunk planning', () => {
  it('creates ordered chunks within the token budget without truncating coverage', () => {
    const warnings: string[] = [];
    const chunks = planAiClipTranscriptChunks(transcriptWithSegments(5), {
      maxChunkTranscriptTokens: 12,
      estimatedSystemPromptTokens: 3,
      estimatedSchemaAndPromptTokens: 5,
      overlapSeconds: 0,
      maxChunks: 10,
      warnings,
      estimateTranscriptTokensForChunk: (chunk) => chunk.segmentIds.length * 5,
    });

    expect(warnings).toEqual([]);
    expect(chunks).toHaveLength(3);
    expect(chunks.map((chunk) => chunk.segmentIds)).toEqual([
      ['segment-1', 'segment-2'],
      ['segment-3', 'segment-4'],
      ['segment-5'],
    ]);
    expect(chunks.every((chunk) => chunk.estimatedTranscriptTokens <= 12)).toBe(true);
    expect(chunks.map((chunk) => chunk.total)).toEqual([3, 3, 3]);
  });

  it('refuses to return a truncated plan when maxChunks is too small', () => {
    const warnings: string[] = [];
    const chunks = planAiClipTranscriptChunks(transcriptWithSegments(5), {
      maxChunkTranscriptTokens: 12,
      estimatedSystemPromptTokens: 3,
      estimatedSchemaAndPromptTokens: 5,
      overlapSeconds: 0,
      maxChunks: 2,
      warnings,
      estimateTranscriptTokensForChunk: (chunk) => chunk.segmentIds.length * 5,
    });

    expect(chunks).toEqual([]);
    expect(warnings.join(' ')).toContain('prevents full transcript coverage');
  });
});
