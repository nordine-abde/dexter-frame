import type { CaptionCue } from "../engine/types";
import type { TranscriptDocument } from "../transcription/types";
import { createCaptionStableId } from "./ids";
import {
  serializeCaptionCuesToSrt,
  serializeCaptionCuesToWebVtt,
  type CaptionSerializationOptions,
} from "./serialization";

export function createSourceCaptionCuesFromTranscript(transcript: TranscriptDocument): readonly CaptionCue[] {
  const cues: CaptionCue[] = [];
  const segments = [...transcript.segments].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));

  for (const segment of segments) {
    const text = segment.text.trim();
    const start = Math.max(0, segment.start);
    const end = Math.max(start, segment.end);
    if (!text || end <= start) {
      continue;
    }

    cues.push({
      id: createCaptionStableId("caption_cue", [transcript.id, segment.id, start, end]),
      start,
      end,
      text,
      hidden: false,
      source: {
        transcriptId: transcript.id,
        transcriptSegmentId: segment.id,
        sourceAssetId: transcript.sourceAssetId,
        sourceStart: start,
        sourceEnd: end,
      },
    });
  }

  return cues;
}

export function serializeTranscriptDocumentToWebVtt(
  transcript: TranscriptDocument,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToWebVtt(createSourceCaptionCuesFromTranscript(transcript), options);
}

export function serializeTranscriptDocumentToSrt(
  transcript: TranscriptDocument,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToSrt(createSourceCaptionCuesFromTranscript(transcript), options);
}
