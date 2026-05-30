<script setup lang="ts">
import { computed, ref } from 'vue';
import { Hand, Magnet, MousePointer2, Scissors, ZoomIn } from '@lucide/vue';

import type { EditorAsset, EditorCaptionTrack, EditorClip, EditorTrack, TimelineSourceHighlight, ToolMode } from '../types/editor';
import { formatTimecode } from '../utils/timecode';

const props = defineProps<{
  tracks: EditorTrack[];
  captionTracks: EditorCaptionTrack[];
  assets: EditorAsset[];
  fps: number;
  currentFrame: number;
  totalFrames: number;
  selectedClipId: string | null;
  activeTool: ToolMode;
  zoom: number;
  sourceHighlights: TimelineSourceHighlight[];
}>();

const emit = defineEmits<{
  selectClip: [clipId: string];
  seek: [frame: number];
  moveClip: [payload: { clipId: string; startFrame: number; trackId?: string }];
  trimClip: [payload: { clipId: string; edge: 'start' | 'end'; frame: number }];
  split: [];
  toolChange: [tool: ToolMode];
  zoomChange: [zoom: number];
}>();

const rulerRef = ref<HTMLElement | null>(null);
const pixelsPerFrame = computed(() => 0.12 * props.zoom);
const timelineWidth = computed(() => Math.max(900, props.totalFrames * pixelsPerFrame.value + 220));
const playheadLeft = computed(() => 64 + props.currentFrame * pixelsPerFrame.value);

const ticks = computed(() => {
  const count = 7;
  return Array.from({ length: count }, (_, index) => {
    const frame = Math.round((props.totalFrames / (count - 1)) * index);
    return {
      frame,
      label: formatTimecode(frame, props.fps),
      left: 64 + frame * pixelsPerFrame.value,
    };
  });
});

function assetFor(assetId: string) {
  return props.assets.find((asset) => asset.id === assetId);
}

function clipStyle(startFrame: number, durationFrames: number) {
  return {
    left: `${startFrame * pixelsPerFrame.value}px`,
    width: `${Math.max(24, durationFrames * pixelsPerFrame.value)}px`,
  };
}

function clipHighlights(clip: EditorClip) {
  const clipSourceStart = clip.sourceStartFrame;
  const clipSourceEnd = clip.sourceStartFrame + clip.durationFrames;

  return props.sourceHighlights
    .filter((highlight) => highlight.assetId === clip.assetId)
    .map((highlight) => {
      const startFrame = Math.max(highlight.startFrame, clipSourceStart);
      const endFrame = Math.min(highlight.endFrame, clipSourceEnd);
      return {
        ...highlight,
        startFrame,
        endFrame,
        leftFrame: startFrame - clipSourceStart,
        durationFrames: endFrame - startFrame,
      };
    })
    .filter((highlight) => highlight.durationFrames > 0);
}

function highlightStyle(leftFrame: number, durationFrames: number) {
  return {
    left: `${leftFrame * pixelsPerFrame.value}px`,
    width: `${Math.max(2, durationFrames * pixelsPerFrame.value)}px`,
  };
}

function captionCueStyle(startFrame: number, endFrame: number) {
  return {
    left: `${startFrame * pixelsPerFrame.value}px`,
    width: `${Math.max(18, (endFrame - startFrame) * pixelsPerFrame.value)}px`,
  };
}

function seekFromPointer(event: PointerEvent) {
  const ruler = rulerRef.value;
  if (!ruler) {
    return;
  }

  const rect = ruler.getBoundingClientRect();
  const frame = Math.round((event.clientX - rect.left - 64) / pixelsPerFrame.value);
  emit('seek', frame);
}

function beginClipDrag(event: PointerEvent, clipId: string, startFrame: number) {
  if (props.activeTool === 'blade') {
    emit('selectClip', clipId);
    emit('seek', frameFromPointer(event));
    emit('split');
    return;
  }

  const pointerStart = event.clientX;
  const originalFrame = startFrame;
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);

  const onMove = (moveEvent: PointerEvent) => {
    const deltaFrames = Math.round((moveEvent.clientX - pointerStart) / pixelsPerFrame.value);
    emit('moveClip', {
      clipId,
      startFrame: Math.max(0, originalFrame + deltaFrames),
      trackId: trackIdFromPointer(moveEvent),
    });
  };

  const onUp = () => {
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', onUp);
    target.removeEventListener('pointercancel', onUp);
  };

  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', onUp);
  target.addEventListener('pointercancel', onUp);
}

function trackIdFromPointer(event: PointerEvent) {
  const trackElement = document
    .elementsFromPoint(event.clientX, event.clientY)
    .map((element) => (element instanceof HTMLElement ? element.closest<HTMLElement>('.timeline-track') : null))
    .find((element): element is HTMLElement => Boolean(element));
  return trackElement?.dataset.trackId;
}

function beginTrim(event: PointerEvent, clipId: string, edge: 'start' | 'end') {
  event.stopPropagation();
  const target = event.currentTarget as HTMLElement;
  target.setPointerCapture(event.pointerId);

  const onMove = (moveEvent: PointerEvent) => {
    emit('trimClip', { clipId, edge, frame: frameFromPointer(moveEvent) });
  };

  const onUp = () => {
    target.removeEventListener('pointermove', onMove);
    target.removeEventListener('pointerup', onUp);
    target.removeEventListener('pointercancel', onUp);
  };

  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', onUp);
  target.addEventListener('pointercancel', onUp);
}

function frameFromPointer(event: PointerEvent) {
  const timeline = rulerRef.value;
  if (!timeline) {
    return 0;
  }

  const rect = timeline.getBoundingClientRect();
  return Math.max(0, Math.round((event.clientX - rect.left - 64) / pixelsPerFrame.value));
}
</script>

<template>
  <section class="panel timeline-panel">
    <header class="timeline-toolbar">
      <div class="tool-group">
        <button class="tool-button" :class="{ active: activeTool === 'select' }" type="button" title="Select" @click="emit('toolChange', 'select')">
          <MousePointer2 :size="16" />
        </button>
        <button class="tool-button" :class="{ active: activeTool === 'blade' }" type="button" title="Blade" @click="emit('toolChange', 'blade')">
          <Scissors :size="16" />
        </button>
        <button class="tool-button" :class="{ active: activeTool === 'hand' }" type="button" title="Hand" @click="emit('toolChange', 'hand')">
          <Hand :size="16" />
        </button>
        <span class="toolbar-separator" />
        <button class="tool-button" type="button" title="Snapping">
          <Magnet :size="16" />
        </button>
      </div>

      <label class="zoom-control">
        <ZoomIn :size="15" />
        <input type="range" min="0.5" max="4" step="0.1" :value="zoom" @input="emit('zoomChange', Number(($event.target as HTMLInputElement).value))" />
      </label>
    </header>

    <div class="timeline-scroll">
      <div ref="rulerRef" class="timeline-canvas" :style="{ width: `${timelineWidth}px` }" @pointerdown="seekFromPointer">
        <div class="ruler">
          <span v-for="tick in ticks" :key="tick.frame" class="ruler-tick" :style="{ left: `${tick.left}px` }">
            {{ tick.label }}
          </span>
        </div>

        <div class="playhead" :style="{ left: `${playheadLeft}px` }" />

        <div v-if="captionTracks.length > 0" class="caption-track-list">
          <div
            v-for="track in captionTracks"
            :key="track.id"
            class="caption-timeline-track"
            :class="{ hidden: track.hidden }"
          >
            <div class="track-header caption-track-header">
              <strong :title="track.name">{{ track.name }}</strong>
              <span>{{ track.editable ? 'EDIT' : 'RO' }} · {{ track.cueCount }}</span>
            </div>

            <div class="caption-track-lane">
              <div
                v-for="cue in track.cues"
                :key="cue.id"
                class="caption-cue-block"
                :class="{ hidden: cue.hidden }"
                :style="captionCueStyle(cue.startFrame, cue.endFrame)"
                :title="cue.text"
              >
                <span>{{ cue.text }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="track-list">
          <div v-for="track in tracks" :key="track.id" class="timeline-track" :class="track.kind" :data-track-id="track.id">
            <div class="track-header">
              <strong>{{ track.name }}</strong>
              <span>{{ track.kind === 'audio' ? 'M S' : 'V L' }}</span>
            </div>

            <div class="track-lane">
              <button
                v-for="clip in track.clips"
                :key="clip.id"
                class="timeline-clip"
                :class="[clip.kind, { selected: selectedClipId === clip.id }]"
                type="button"
                :style="clipStyle(clip.startFrame, clip.durationFrames)"
                @pointerdown.stop="
                  emit('selectClip', clip.id);
                  beginClipDrag($event, clip.id, clip.startFrame);
                "
              >
                <span class="trim-handle start" @pointerdown="beginTrim($event, clip.id, 'start')" />
                <span
                  v-for="highlight in clipHighlights(clip)"
                  :key="highlight.id"
                  class="clip-source-highlight"
                  :class="{ active: highlight.active }"
                  :style="highlightStyle(highlight.leftFrame, highlight.durationFrames)"
                />
                <span class="clip-title">{{ clip.name }}</span>
                <span class="clip-meta">{{ assetFor(clip.assetId)?.kind ?? clip.kind }}</span>
                <span class="trim-handle end" @pointerdown="beginTrim($event, clip.id, 'end')" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
