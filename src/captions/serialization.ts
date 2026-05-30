import type { CaptionCue, CaptionTrack } from "../engine/types";

export type CaptionLineEnding = "\n" | "\r\n";

export interface CaptionSerializationOptions {
  readonly includeCueIds?: boolean;
  readonly includeHidden?: boolean;
  readonly lineEnding?: CaptionLineEnding;
}

export function serializeCaptionTrackToWebVtt(
  track: Pick<CaptionTrack, "cues">,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToWebVtt(track.cues, options);
}

export function serializeCaptionCuesToWebVtt(
  cues: readonly CaptionCue[],
  options: CaptionSerializationOptions = {},
): string {
  const lineEnding = options.lineEnding ?? "\n";
  const lines = ["WEBVTT", ""];

  for (const cue of serializableCues(cues, options)) {
    if (options.includeCueIds) {
      const cueId = normalizeCueIdentifier(cue.id);
      if (cueId) {
        lines.push(cueId);
      }
    }

    lines.push(`${formatWebVttTimestamp(cue.start)} --> ${formatWebVttTimestamp(cue.end)}`);
    lines.push(...normalizeCueText(cue.text, "webvtt"));
    lines.push("");
  }

  return lines.join(lineEnding);
}

export function serializeCaptionTrackToSrt(
  track: Pick<CaptionTrack, "cues">,
  options: CaptionSerializationOptions = {},
): string {
  return serializeCaptionCuesToSrt(track.cues, options);
}

export function serializeCaptionCuesToSrt(
  cues: readonly CaptionCue[],
  options: CaptionSerializationOptions = {},
): string {
  const lineEnding = options.lineEnding ?? "\n";
  const lines: string[] = [];

  serializableCues(cues, options).forEach((cue, index) => {
    lines.push(String(index + 1));
    lines.push(`${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}`);
    lines.push(...normalizeCueText(cue.text, "srt"));
    lines.push("");
  });

  return lines.join(lineEnding);
}

export function formatWebVttTimestamp(seconds: number): string {
  return formatCaptionTimestamp(seconds, ".");
}

export function formatSrtTimestamp(seconds: number): string {
  return formatCaptionTimestamp(seconds, ",");
}

function serializableCues(cues: readonly CaptionCue[], options: CaptionSerializationOptions): readonly CaptionCue[] {
  return [...cues]
    .filter((cue) => (options.includeHidden || !cue.hidden) && cue.end > cue.start && cue.text.trim())
    .sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
}

function normalizeCueText(text: string, format: "webvtt" | "srt"): string[] {
  const normalizedText = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((line) => (format === "webvtt" ? line.replace(/-->/g, "->") : line));

  return normalizedText.length > 0 ? normalizedText : [""];
}

function normalizeCueIdentifier(id: string): string {
  return id.replace(/\r?\n/g, " ").replace(/-->/g, "->").trim();
}

function formatCaptionTimestamp(seconds: number, millisecondSeparator: "." | ","): string {
  const totalMilliseconds = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const milliseconds = totalMilliseconds % 1000;
  const totalSeconds = Math.floor(totalMilliseconds / 1000);
  const wholeSeconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}${millisecondSeparator}${String(milliseconds).padStart(3, "0")}`;
}
