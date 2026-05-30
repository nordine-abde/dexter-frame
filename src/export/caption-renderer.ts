import type { CaptionTrack, EditorProject } from '../engine/types';

interface CanvasCaptionRenderInput {
  readonly context: CanvasRenderingContext2D;
  readonly project: EditorProject;
  readonly time: number;
  readonly width: number;
  readonly height: number;
}

interface ActiveCaptionCue {
  readonly text: string;
}

interface CaptionCanvasStyle {
  readonly fontSize: number;
  readonly font: string;
  readonly lineHeight: number;
  readonly paddingTop: number;
  readonly paddingRight: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
  readonly gap: number;
  readonly radius: number;
  readonly safeMarginTop: number;
  readonly safeMarginBottom: number;
  readonly maxBoxWidth: number;
  readonly minFontSize: number;
}

interface CaptionLayout {
  readonly lines: readonly string[];
  readonly boxWidth: number;
  readonly boxHeight: number;
}

const CAPTION_FONT_FAMILY = 'Arial, Helvetica, sans-serif';

export function drawCaptionBurnIn(input: CanvasCaptionRenderInput): void {
  const activeCues = activeCaptionCues(input.project, input.time);
  if (activeCues.length === 0) {
    return;
  }

  const { context, width, height } = input;
  const layout = layoutCaptions(context, activeCues, width, height);
  if (layout.layouts.length === 0) {
    return;
  }

  context.save();
  try {
    const { style, layouts } = layout;
    context.font = style.font;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.lineJoin = 'round';

    let bottom = height - style.safeMarginBottom;
    for (let index = layouts.length - 1; index >= 0; index -= 1) {
      const cueLayout = layouts[index];
      const top = bottom - cueLayout.boxHeight;
      drawCaptionBox(context, cueLayout, style, width, top);
      bottom = top - style.gap;
    }
  } finally {
    context.restore();
  }
}

function activeCaptionCues(project: EditorProject, time: number): readonly ActiveCaptionCue[] {
  const cues: ActiveCaptionCue[] = [];

  for (const track of orderedCaptionTracks(project)) {
    if (track.hidden) {
      continue;
    }

    for (const cue of track.cues) {
      if (cue.hidden || cue.start > time || cue.end <= time || cue.end <= cue.start || !cue.text.trim()) {
        continue;
      }

      cues.push({
        text: cue.text,
      });
    }
  }

  return cues;
}

function orderedCaptionTracks(project: EditorProject): readonly CaptionTrack[] {
  const tracksById = project.captionTracks ?? {};
  const orderedIds = project.captionTrackOrder ?? Object.keys(tracksById);
  const seen = new Set<string>();
  const tracks: CaptionTrack[] = [];

  for (const trackId of orderedIds) {
    const track = tracksById[trackId];
    if (!track || seen.has(track.id)) {
      continue;
    }

    seen.add(track.id);
    tracks.push(track);
  }

  for (const track of Object.values(tracksById)) {
    if (track && !seen.has(track.id)) {
      seen.add(track.id);
      tracks.push(track);
    }
  }

  return tracks;
}

function layoutCaptions(
  context: CanvasRenderingContext2D,
  activeCues: readonly ActiveCaptionCue[],
  canvasWidth: number,
  canvasHeight: number,
): { readonly style: CaptionCanvasStyle; readonly layouts: readonly CaptionLayout[] } {
  let style = createCaptionStyle(canvasWidth, canvasHeight);
  let layouts = layoutCaptionCues(context, activeCues, style);
  const availableHeight = Math.max(1, canvasHeight - style.safeMarginTop - style.safeMarginBottom);
  let totalHeight = captionStackHeight(layouts, style);

  while (totalHeight > availableHeight && style.fontSize > style.minFontSize) {
    const nextFontSize = Math.max(style.minFontSize, Math.floor(style.fontSize * Math.max(0.75, availableHeight / totalHeight)));
    if (nextFontSize >= style.fontSize) {
      break;
    }

    style = createCaptionStyle(canvasWidth, canvasHeight, nextFontSize);
    layouts = layoutCaptionCues(context, activeCues, style);
    totalHeight = captionStackHeight(layouts, style);
  }

  return { style, layouts };
}

function createCaptionStyle(canvasWidth: number, canvasHeight: number, fontSizeOverride?: number): CaptionCanvasStyle {
  const baseFontSize = Math.round(clamp(canvasHeight * 0.04, 18, 72));
  const fontSize = fontSizeOverride ?? baseFontSize;
  const safeMarginX = Math.max(16, canvasWidth * 0.1);
  const safeMarginY = Math.max(16, canvasHeight * 0.1);
  const maxBoxWidth = Math.max(1, canvasWidth - safeMarginX * 2);

  return {
    fontSize,
    font: `800 ${fontSize}px ${CAPTION_FONT_FAMILY}`,
    lineHeight: fontSize * 1.22,
    paddingTop: fontSize * 0.12,
    paddingRight: fontSize * 0.38,
    paddingBottom: fontSize * 0.18,
    paddingLeft: fontSize * 0.38,
    gap: fontSize * 0.35,
    radius: Math.max(3, fontSize * 0.12),
    safeMarginTop: safeMarginY,
    safeMarginBottom: safeMarginY,
    maxBoxWidth,
    minFontSize: Math.max(12, Math.round(canvasHeight * 0.022)),
  };
}

function layoutCaptionCues(
  context: CanvasRenderingContext2D,
  activeCues: readonly ActiveCaptionCue[],
  style: CaptionCanvasStyle,
): readonly CaptionLayout[] {
  context.save();
  try {
    context.font = style.font;
    const maxTextWidth = Math.max(1, style.maxBoxWidth - style.paddingLeft - style.paddingRight);

    return activeCues
      .map((cue) => {
        const lines = wrapCaptionText(context, cue.text, maxTextWidth);
        const textWidth = Math.max(1, ...lines.map((line) => context.measureText(line).width));
        return {
          lines,
          boxWidth: Math.min(style.maxBoxWidth, Math.ceil(textWidth + style.paddingLeft + style.paddingRight)),
          boxHeight: Math.ceil(lines.length * style.lineHeight + style.paddingTop + style.paddingBottom),
        };
      })
      .filter((layout) => layout.lines.length > 0);
  } finally {
    context.restore();
  }
}

function wrapCaptionText(context: CanvasRenderingContext2D, text: string, maxWidth: number): readonly string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .flatMap((line) => wrapCaptionLine(context, line, maxWidth));
}

function wrapCaptionLine(context: CanvasRenderingContext2D, line: string, maxWidth: number): readonly string[] {
  const normalizedLine = line.replace(/[ \t\f\v]+/g, ' ').trim();
  if (!normalizedLine) {
    return [''];
  }

  const wrapped: string[] = [];
  let currentLine = '';

  for (const word of normalizedLine.split(' ')) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) {
      currentLine = candidate;
      continue;
    }

    if (currentLine) {
      wrapped.push(currentLine);
    }

    if (context.measureText(word).width <= maxWidth) {
      currentLine = word;
      continue;
    }

    const chunks = breakLongWord(context, word, maxWidth);
    wrapped.push(...chunks.slice(0, -1));
    currentLine = chunks[chunks.length - 1] ?? '';
  }

  if (currentLine) {
    wrapped.push(currentLine);
  }

  return wrapped.length > 0 ? wrapped : [''];
}

function breakLongWord(context: CanvasRenderingContext2D, word: string, maxWidth: number): readonly string[] {
  const chunks: string[] = [];
  let chunk = '';

  for (const character of Array.from(word)) {
    const candidate = `${chunk}${character}`;
    if (chunk && context.measureText(candidate).width > maxWidth) {
      chunks.push(chunk);
      chunk = character;
      continue;
    }

    chunk = candidate;
  }

  if (chunk) {
    chunks.push(chunk);
  }

  return chunks.length > 0 ? chunks : [word];
}

function captionStackHeight(layouts: readonly CaptionLayout[], style: CaptionCanvasStyle): number {
  if (layouts.length === 0) {
    return 0;
  }

  return layouts.reduce((total, layout) => total + layout.boxHeight, 0) + (layouts.length - 1) * style.gap;
}

function drawCaptionBox(
  context: CanvasRenderingContext2D,
  layout: CaptionLayout,
  style: CaptionCanvasStyle,
  canvasWidth: number,
  top: number,
) {
  const left = (canvasWidth - layout.boxWidth) / 2;

  context.save();
  context.fillStyle = 'rgba(0, 0, 0, 0.72)';
  drawRoundedRect(context, left, top, layout.boxWidth, layout.boxHeight, style.radius);
  context.fill();
  context.restore();

  context.save();
  context.font = style.font;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.shadowColor = 'rgba(0, 0, 0, 0.95)';
  context.shadowBlur = Math.max(2, style.fontSize * 0.12);
  context.shadowOffsetY = Math.max(1, style.fontSize * 0.04);
  context.lineWidth = Math.max(2, style.fontSize * 0.08);
  context.strokeStyle = 'rgba(0, 0, 0, 0.9)';
  context.fillStyle = '#fff';

  const centerX = canvasWidth / 2;
  const textTop = top + style.paddingTop;
  layout.lines.forEach((line, lineIndex) => {
    const y = textTop + lineIndex * style.lineHeight;
    context.strokeText(line, centerX, y);
    context.fillText(line, centerX, y);
  });
  context.restore();
}

function drawRoundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + safeRadius, y);
  context.lineTo(x + width - safeRadius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  context.lineTo(x + width, y + height - safeRadius);
  context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  context.lineTo(x + safeRadius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  context.lineTo(x, y + safeRadius);
  context.quadraticCurveTo(x, y, x + safeRadius, y);
  context.closePath();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
