import { describe, expect, it } from 'vitest';
import { normalizeTranscriptDocument, normalizeTranscriptText, normalizeTranscriptTimeRange } from './normalization';
import type { TranscriptDocument } from './types';

describe('transcript normalization', () => {
  it('normalizes text and clamps transcript ranges to the source duration', () => {
    expect(normalizeTranscriptText('  Hello\n\nworld\t ')).toBe('Hello world');
    expect(normalizeTranscriptTimeRange(-1, 12.3456789, { sourceDuration: 10, precision: 3 })).toEqual({
      start: 0,
      end: 10,
    });
  });

  it('normalizes transcript documents deterministically', () => {
    const normalized = normalizeTranscriptDocument({
      id: ' transcript-1 ',
      sourceAssetId: ' asset-1 ',
      sourceAssetName: '  Camera   Audio ',
      sourceDuration: 5,
      providerId: 'imported',
      modelId: ' manual ',
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'completed',
      text: '  Hello   WORLD ',
      segments: [
        {
          id: ' segment-1 ',
          start: -2,
          end: 7,
          text: '  Hello   world ',
          confidence: 2,
          wordIds: [' word-1 '],
        },
      ],
      words: [
        {
          id: ' word-1 ',
          segmentId: ' segment-1 ',
          start: 0,
          end: 0.5,
          text: ' Hello ',
          normalizedText: '',
        },
      ],
      speakers: [],
      warnings: [],
      sourceChunks: [],
      metadata: {
        ' custom field ': '  kept ',
        mediaHash: '',
      },
    } satisfies TranscriptDocument);

    expect(normalized).toMatchObject({
      id: 'transcript-1',
      sourceAssetId: 'asset-1',
      sourceAssetName: 'Camera Audio',
      text: 'Hello WORLD',
    });
    expect(normalized.segments[0]).toMatchObject({
      id: 'segment-1',
      start: 0,
      end: 5,
      text: 'Hello world',
      confidence: 1,
      wordIds: ['word-1'],
    });
    expect(normalized.words[0]).toMatchObject({
      id: 'word-1',
      segmentId: 'segment-1',
      normalizedText: 'hello',
    });
    expect(normalized.metadata).toEqual({ 'custom field': '  kept ' });
  });
});
