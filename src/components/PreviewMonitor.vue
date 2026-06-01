<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Maximize2, Pause, Play, SkipBack, SkipForward } from '@lucide/vue';

import type { EditorAsset, EditorClip, PreviewCaption } from '../types/editor';

interface PreviewLayer {
  id: string;
  mediaElementId: string;
  asset: EditorAsset;
  clip: EditorClip;
  sourceSeconds: number;
}

const props = defineProps<{
  layers: PreviewLayer[];
  activeCaptions: PreviewCaption[];
  aspectRatio?: number;
  currentTimecode: string;
  totalTimecode: string;
  isPlaying: boolean;
  canPlay: boolean;
}>();

const emit = defineEmits<{
  seekSource: [seconds: number];
  playbackChange: [isPlaying: boolean];
}>();

const mediaRefs = new Map<string, HTMLVideoElement>();
const mediaRefCallbacks = new Map<string, (element: Element | unknown) => void>();
const lastLayerSourceSeconds = new Map<string, number>();
const ready = ref(false);
const topLayerId = computed(() => props.layers[props.layers.length - 1]?.mediaElementId ?? null);
const showImportPrompt = computed(() => props.layers.length === 0 && !props.canPlay);
const DEFAULT_PREVIEW_ASPECT_RATIO = 16 / 9;
const previewAspectRatio = computed(() =>
  Number.isFinite(props.aspectRatio) && props.aspectRatio && props.aspectRatio > 0 ? props.aspectRatio : DEFAULT_PREVIEW_ASPECT_RATIO,
);
const isVerticalFrame = computed(() => previewAspectRatio.value < 1);
const frameStyle = computed(() => {
  const aspectRatio = previewAspectRatio.value;

  return {
    aspectRatio: String(aspectRatio),
    '--preview-aspect-ratio': String(aspectRatio),
    '--preview-height-bound-width': `${aspectRatio * 100}cqh`,
  };
});
const PAUSED_SYNC_TOLERANCE_SECONDS = 0.03;
const PLAYING_SYNC_TOLERANCE_SECONDS = 0.35;
const PLAYING_SOURCE_JUMP_SYNC_SECONDS = 0.08;

watch(
  () => props.layers.map((layer) => `${layer.mediaElementId}:${layer.asset.url}`).join('|'),
  async () => {
    ready.value = false;
    await nextTick();
    syncAllVideoTimes(true);
    rememberLayerSourceTimes();
    applyAllAudioState();
    if (props.isPlaying) {
      void playCurrentVideos();
    }
  },
);

watch(
  () => props.layers.map((layer) => `${layer.mediaElementId}:${layer.sourceSeconds}`).join('|'),
  () => syncChangedVideoTimes(),
);

watch(
  () => props.layers.map((layer) => `${layer.mediaElementId}:${layer.clip.volume}:${layer.clip.muted}`).join('|'),
  () => applyAllAudioState(),
);

watch(
  () => props.isPlaying,
  async (playing) => {
    if (playing) {
      syncAllVideoTimes(true);
      applyAllAudioState();
      await playCurrentVideos();
      return;
    }

    for (const video of mediaRefs.values()) {
      video.pause();
    }
  },
);

function layerTransformStyle(layer: PreviewLayer) {
  const transform = layer.clip.transform;
  return {
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale}) rotate(${transform.rotation}deg)`,
  };
}

function mediaCropStyle(layer: PreviewLayer) {
  const transform = layer.clip.transform;
  const visibleWidth = Math.max(0.05, 1 - transform.cropLeft - transform.cropRight);
  const visibleHeight = Math.max(0.05, 1 - transform.cropTop - transform.cropBottom);

  return {
    width: `${100 / visibleWidth}%`,
    height: `${100 / visibleHeight}%`,
    left: `${(-transform.cropLeft * 100) / visibleWidth}%`,
    top: `${(-transform.cropTop * 100) / visibleHeight}%`,
  };
}

function setVideoRef(layerId: string, element: Element | unknown) {
  if (element instanceof HTMLVideoElement) {
    if (mediaRefs.get(layerId) === element) {
      return;
    }

    mediaRefs.set(layerId, element);
    element.preload = 'auto';
    syncVideoTime(layerId, true);
    applyAudioState(layerId);
    if (props.isPlaying) {
      void playLayerVideo(layerId);
    }
    return;
  }

  mediaRefs.delete(layerId);
}

function videoRefFor(layerId: string) {
  const existing = mediaRefCallbacks.get(layerId);
  if (existing) {
    return existing;
  }

  const callback = (element: Element | unknown) => setVideoRef(layerId, element);
  mediaRefCallbacks.set(layerId, callback);
  return callback;
}

function syncVideoTime(layerId: string, force: boolean) {
  const video = mediaRefs.get(layerId);
  const layer = props.layers.find((item) => item.mediaElementId === layerId);
  if (!video || !layer) {
    return;
  }

  if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
    return;
  }

  const maxTime = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.001) : layer.sourceSeconds;
  const desiredTime = Math.min(Math.max(0, layer.sourceSeconds), maxTime);
  const drift = Math.abs(video.currentTime - desiredTime);
  const tolerance = props.isPlaying ? PLAYING_SYNC_TOLERANCE_SECONDS : PAUSED_SYNC_TOLERANCE_SECONDS;

  if (!force && drift <= tolerance) {
    return;
  }

  if (!force && props.isPlaying && video.seeking) {
    return;
  }

  if (force && drift <= 0.01 && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
    return;
  }

  video.currentTime = desiredTime;
}

function syncAllVideoTimes(force: boolean) {
  for (const layer of props.layers) {
    syncVideoTime(layer.mediaElementId, force);
  }
}

function syncChangedVideoTimes() {
  const activeLayerIds = new Set<string>();

  for (const layer of props.layers) {
    activeLayerIds.add(layer.mediaElementId);
    const previousSourceSeconds = lastLayerSourceSeconds.get(layer.mediaElementId);
    lastLayerSourceSeconds.set(layer.mediaElementId, layer.sourceSeconds);

    if (!props.isPlaying) {
      syncVideoTime(layer.mediaElementId, false);
      continue;
    }

    if (previousSourceSeconds === undefined || Math.abs(layer.sourceSeconds - previousSourceSeconds) > PLAYING_SOURCE_JUMP_SYNC_SECONDS) {
      syncVideoTime(layer.mediaElementId, true);
    }
  }

  for (const layerId of lastLayerSourceSeconds.keys()) {
    if (!activeLayerIds.has(layerId)) {
      lastLayerSourceSeconds.delete(layerId);
    }
  }
}

function rememberLayerSourceTimes() {
  lastLayerSourceSeconds.clear();
  for (const layer of props.layers) {
    lastLayerSourceSeconds.set(layer.mediaElementId, layer.sourceSeconds);
  }
}

function applyAudioState(layerId: string) {
  const video = mediaRefs.get(layerId);
  const layer = props.layers.find((item) => item.mediaElementId === layerId);
  if (!video) {
    return;
  }

  video.volume = Math.min(Math.max(layer?.clip.volume ?? 1, 0), 1);
  video.muted = layer?.mediaElementId !== topLayerId.value || (layer?.clip.muted ?? false);
}

function applyAllAudioState() {
  for (const layer of props.layers) {
    applyAudioState(layer.mediaElementId);
  }
}

async function playCurrentVideos() {
  await Promise.all(props.layers.map((layer) => playLayerVideo(layer.mediaElementId)));
}

async function playLayerVideo(layerId: string, align = true) {
  const video = mediaRefs.get(layerId);
  const layer = props.layers.find((item) => item.mediaElementId === layerId);
  if (!video || !layer || layer.asset.kind !== 'video') {
    return;
  }

  if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
    video.load();
    return;
  }

  if (align) {
    syncVideoTime(layerId, true);
  }
  applyAudioState(layerId);

  try {
    if (video.paused) {
      await video.play();
    }
  } catch {
    if (props.isPlaying) {
      emit('playbackChange', false);
    }
  }
}

function onVideoMetadata(layerId: string) {
  ready.value = true;
  syncVideoTime(layerId, true);
  applyAudioState(layerId);
  if (props.isPlaying) {
    void playLayerVideo(layerId, false);
  }
}

function onVideoCanPlay(layerId: string) {
  ready.value = true;
  applyAudioState(layerId);
  if (props.isPlaying) {
    void playLayerVideo(layerId, false);
  }
}

function togglePlayback() {
  emit('playbackChange', !props.isPlaying);
}

function onTimeUpdate(event: Event) {
  if (props.isPlaying) {
    return;
  }

  const video = event.target as HTMLVideoElement;
  emit('seekSource', video.currentTime);
}
</script>

<template>
  <section class="panel preview-panel">
    <div class="monitor-stage">
      <div class="video-frame" :class="{ 'is-vertical-preview': isVerticalFrame }" :style="frameStyle">
        <div v-for="layer in layers" :key="layer.mediaElementId" class="preview-layer" :style="layerTransformStyle(layer)">
          <video
            v-if="layer.asset.kind === 'video'"
            :ref="videoRefFor(layer.mediaElementId)"
            :src="layer.asset.url"
            class="preview-media"
            :style="mediaCropStyle(layer)"
            playsinline
            preload="metadata"
            @loadedmetadata="onVideoMetadata(layer.mediaElementId)"
            @canplay="onVideoCanPlay(layer.mediaElementId)"
            @timeupdate="onTimeUpdate"
          />
          <img v-else class="preview-media" :style="mediaCropStyle(layer)" :src="layer.asset.url" alt="" @load="ready = true" />
        </div>

        <div v-if="showImportPrompt" class="preview-empty">
          <span>Import a video to preview the edit</span>
        </div>

        <div v-if="activeCaptions.length > 0" class="preview-caption-overlay">
          <div v-for="caption in activeCaptions" :key="caption.id" class="preview-caption-cue">
            {{ caption.text }}
          </div>
        </div>

        <div class="safe-guide guide-action" />
        <div class="safe-guide guide-title" />
        <div v-if="layers.length > 0 && ready" class="clip-overlay">Live preview</div>
      </div>
    </div>

    <footer class="transport-bar">
      <span class="timecode active">{{ currentTimecode }}</span>

      <div class="transport-controls">
        <button class="icon-button" type="button" title="Previous edit">
          <SkipBack :size="18" />
        </button>
        <button class="play-button" type="button" title="Play or pause" :disabled="!canPlay" @click="togglePlayback">
          <Pause v-if="isPlaying" :size="23" />
          <Play v-else :size="23" />
        </button>
        <button class="icon-button" type="button" title="Next edit">
          <SkipForward :size="18" />
        </button>
      </div>

      <div class="transport-right">
        <span class="timecode">{{ totalTimecode }}</span>
        <button class="icon-button" type="button" title="Fullscreen preview">
          <Maximize2 :size="17" />
        </button>
      </div>
    </footer>
  </section>
</template>
