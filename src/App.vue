<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, ref } from 'vue';

import ExportDialog from './components/ExportDialog.vue';
import InspectorPanel from './components/InspectorPanel.vue';
import MediaPool from './components/MediaPool.vue';
import PreviewMonitor from './components/PreviewMonitor.vue';
import SideNav from './components/SideNav.vue';
import StatusBar from './components/StatusBar.vue';
import TimelinePanel from './components/TimelinePanel.vue';
import TopAppBar from './components/TopAppBar.vue';
import { EditorEngine, type EditorSnapshot, type MediaAsset, type TimelineClip, type TimelineTrack } from './engine';
import { exportProjectToWebM, type BrowserExportProgress } from './export/browser-exporter';
import { TimelineAudioPlayback } from './playback/timeline-audio';
import { loadProjectFromBrowser, saveProjectToBrowser } from './storage/project-store';
import type { EditorAsset, EditorClip, EditorTrack, TransformState } from './types/editor';
import { formatTimecode, framesToSeconds, secondsToFrames } from './utils/timecode';

const FPS = 30;
const MIN_INTERACTIVE_CLIP_SECONDS = 0.5;
const VIDEO_OVERLAY_TRACK_ID = 'track-video-2';
const VIDEO_PRIMARY_TRACK_ID = 'track-video-1';
const AUDIO_PRIMARY_TRACK_ID = 'track-audio-1';

const engine = EditorEngine.create({
  name: 'Untitled Project',
  settings: { fps: FPS, width: 1920, height: 1080 },
});

engine.addTrack({ id: VIDEO_OVERLAY_TRACK_ID, kind: 'video', name: 'V2' });
engine.addTrack({ id: VIDEO_PRIMARY_TRACK_ID, kind: 'video', name: 'V1' });
engine.addTrack({ id: AUDIO_PRIMARY_TRACK_ID, kind: 'audio', name: 'A1' });

const snapshot = shallowRef<EditorSnapshot>(engine.getSnapshot());
const playheadTime = ref(snapshot.value.playheadTime);
const activeTool = ref<'select' | 'blade' | 'hand'>('select');
const timelineZoom = ref(1);
const isPlaying = ref(false);
const dragActive = ref(false);
const exportOpen = ref(false);
const exportProgress = ref(0);
const exportPhase = ref('Ready');
const exportError = ref<string | null>(null);
const exportUrl = ref<string | null>(null);
const exportSize = ref(0);
const exportAudioIncluded = ref(false);
const exportController = ref<AbortController | null>(null);
const projectStatus = ref('Unsaved');
const objectUrls = new Set<string>();
const assetFiles = new Map<string, File | Blob>();
const timelineAudio = new TimelineAudioPlayback();
let transportFrameId: number | null = null;
let transportStartedAt = 0;
let transportStartTime = 0;

const unsubscribe = engine.subscribe((event) => {
  if (event.type === 'snapshot:changed') {
    snapshot.value = event.snapshot;
    playheadTime.value = event.snapshot.playheadTime;
    timelineAudio.setProject(event.snapshot.project);
    timelineAudio.sync(event.snapshot.playheadTime, isPlaying.value);
    return;
  }

  playheadTime.value = event.time;
  timelineAudio.sync(event.time, isPlaying.value);
});
timelineAudio.setProject(snapshot.value.project);

const project = computed(() => snapshot.value.project);
const timeline = computed(() => project.value.timeline);
const fps = computed(() => timeline.value.settings.fps);

const assets = computed<EditorAsset[]>(() =>
  project.value.mediaAssetOrder.map((assetId) => toViewAsset(project.value.mediaAssets[assetId])).filter((asset): asset is EditorAsset => Boolean(asset)),
);

const tracks = computed<EditorTrack[]>(() => timeline.value.tracks.map(toViewTrack));

const currentFrame = computed(() => secondsToFrames(playheadTime.value, fps.value));
const totalFrames = computed(() => Math.max(secondsToFrames(snapshot.value.duration, fps.value), secondsToFrames(30, fps.value)));

const selectedClipId = computed(() => snapshot.value.selectedClipIds[0] ?? null);
const selectedClip = computed(() => (selectedClipId.value ? toViewClip(findEngineClip(selectedClipId.value)) : null));
const selectedAsset = computed(() =>
  selectedClip.value ? assets.value.find((asset) => asset.id === selectedClip.value?.assetId) ?? null : null,
);

const activeVideo = computed(() => {
  snapshot.value.revision;

  const active = engine
    .findActiveClips(playheadTime.value)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort((a, b) => videoLayerForTrack(b.track.id) - videoLayerForTrack(a.track.id) || b.clip.start - a.clip.start)[0];

  return active ?? null;
});

const activeVisualLayers = computed(() => {
  snapshot.value.revision;

  return engine
    .findActiveClips(playheadTime.value)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort((a, b) => b.trackIndex - a.trackIndex || a.clip.start - b.clip.start)
    .map((active) => {
      const asset = toViewAsset(project.value.mediaAssets[active.clip.assetId]);
      const clip = toViewClip(active.clip);
      return asset && clip
        ? {
            id: active.clip.id,
            asset,
            clip,
            sourceSeconds: active.sourceTime,
          }
        : null;
    })
    .filter((layer): layer is { id: string; asset: EditorAsset; clip: EditorClip; sourceSeconds: number } => Boolean(layer));
});

const currentTimecode = computed(() => formatTimecode(currentFrame.value, fps.value));
const totalTimecode = computed(() => formatTimecode(totalFrames.value, fps.value));
const isExporting = computed(() => exportController.value !== null);
const canPlayTimeline = computed(() => snapshot.value.duration > 0);

async function importFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList);
  for (const file of files) {
    const kind = file.type.startsWith('audio') ? 'audio' : file.type.startsWith('image') ? 'image' : 'video';
    const url = URL.createObjectURL(file);
    objectUrls.add(url);

    const metadata = await readMediaMetadata(url, kind);
    const asset = engine.addMediaAsset({
      kind,
      name: file.name,
      src: url,
      duration: metadata.duration,
      intrinsicWidth: metadata.width,
      intrinsicHeight: metadata.height,
      metadata: {
        size: file.size,
        type: file.type,
        localObjectUrl: true,
      },
    });

    const viewAsset = toViewAsset(asset);
    assetFiles.set(asset.id, file);
    if (viewAsset && (kind === 'video' || kind === 'audio')) {
      addClipForAsset(viewAsset);
    }
    projectStatus.value = 'Unsaved changes';
  }
}

function addClipForAsset(asset: EditorAsset) {
  const trackId = asset.kind === 'audio' ? AUDIO_PRIMARY_TRACK_ID : VIDEO_PRIMARY_TRACK_ID;
  const track = timeline.value.tracks.find((item) => item.id === trackId);
  const start = track
    ? track.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), track.clips.length > 0 ? 1 : 0)
    : 0;

  const clip = engine.addClip({
    assetId: asset.id,
    trackId,
    name: asset.name,
    start,
    duration: Math.max(asset.duration || 5, 1 / fps.value),
    sourceStart: 0,
  });

  engine.selectClip(clip.id);
  engine.setPlayheadTime(clip.start);
}

function selectClip(clipId: string) {
  engine.selectClip(clipId);
}

function seek(frame: number) {
  engine.setPlayheadTime(framesToSeconds(clamp(Math.round(frame), 0, totalFrames.value), fps.value));
  if (isPlaying.value) {
    startTransportClock();
  }
}

function updatePlaybackState(nextValue: boolean) {
  if (nextValue && !canPlayTimeline.value) {
    return;
  }

  isPlaying.value = nextValue;
  timelineAudio.sync(playheadTime.value, nextValue);
  if (nextValue) {
    startTransportClock();
    return;
  }

  stopTransportClock();
}

function updateFromPreview(sourceSeconds: number) {
  if (isPlaying.value) {
    return;
  }

  const active = activeVideo.value;
  if (!active) {
    return;
  }

  const sourceEnd = active.clip.sourceStart + active.clip.duration;
  if (sourceSeconds >= sourceEnd) {
    engine.setPlayheadTime(active.clip.start + active.clip.duration);
    isPlaying.value = false;
    timelineAudio.stop();
    stopTransportClock();
    return;
  }

  const nextTime = active.clip.start + sourceSeconds - active.clip.sourceStart;
  engine.setPlayheadTime(clamp(nextTime, active.clip.start, active.clip.start + active.clip.duration));
}

function moveClip(payload: { clipId: string; startFrame: number; trackId?: string }) {
  try {
    engine.moveClip(payload.clipId, {
      start: framesToSeconds(payload.startFrame, fps.value),
      trackId: payload.trackId,
    });
    projectStatus.value = 'Unsaved changes';
  } catch {
    // Dragging across incompatible tracks should not interrupt editing.
  }
}

function trimClip(payload: { clipId: string; edge: 'start' | 'end'; frame: number }) {
  const clip = findEngineClip(payload.clipId);
  if (!clip) {
    return;
  }

  const requestedTime = framesToSeconds(payload.frame, fps.value);
  const minDuration = Math.min(MIN_INTERACTIVE_CLIP_SECONDS, Math.max(1 / fps.value, clip.duration / 2));

  try {
    if (payload.edge === 'start') {
      const earliestStart = Math.max(0, clip.start - clip.sourceStart);
      const latestStart = clip.start + clip.duration - minDuration;
      engine.trimClip(payload.clipId, {
        start: clamp(requestedTime, earliestStart, latestStart),
        minDuration,
      });
      projectStatus.value = 'Unsaved changes';
      return;
    }

    const assetDuration = project.value.mediaAssets[clip.assetId]?.duration;
    const sourceEndLimit = assetDuration ?? clip.sourceStart + clip.duration;
    const earliestEnd = clip.start + minDuration;
    const latestEnd = clip.start + Math.max(minDuration, sourceEndLimit - clip.sourceStart);
    engine.trimClip(payload.clipId, {
      end: clamp(requestedTime, earliestEnd, latestEnd),
      minDuration,
    });
    projectStatus.value = 'Unsaved changes';
  } catch {
    // Pointer trimming can generate transient invalid values at drag extremes.
  }
}

function splitSelectedClip() {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  const clip = findEngineClip(clipId);
  const splitTime = playheadTime.value;
  if (!clip || splitTime <= clip.start + 0.5 || splitTime >= clip.start + clip.duration - 0.5) {
    return;
  }

  const [, rightClip] = engine.splitClip({ clipId, time: splitTime, minDuration: 0.5 });
  engine.selectClip(rightClip.id);
  projectStatus.value = 'Unsaved changes';
}

function updateSelectedTransform(transform: TransformState) {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  try {
    engine.setClipTransform(clipId, {
      x: transform.x,
      y: transform.y,
      scaleX: transform.scale,
      scaleY: transform.scale,
      rotation: transform.rotation,
    });
    engine.setClipCrop(clipId, {
      top: transform.cropTop,
      right: transform.cropRight,
      bottom: transform.cropBottom,
      left: transform.cropLeft,
    });
    projectStatus.value = 'Unsaved changes';
  } catch {
    // Inspector sliders can briefly emit invalid crop combinations while dragging.
  }
}

function updateSelectedAudio(payload: { volume: number; muted: boolean }) {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  engine.setClipVolume(clipId, payload.volume);
  engine.setClipMuted(clipId, payload.muted);
  projectStatus.value = 'Unsaved changes';
}

function removeSelectedClip() {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  engine.removeClip(clipId);
  projectStatus.value = 'Unsaved changes';
}

async function saveProject() {
  try {
    await saveProjectToBrowser(project.value, assetFiles);
    projectStatus.value = 'Saved in browser';
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

async function loadSavedProject() {
  try {
    const loaded = await loadProjectFromBrowser();
    if (!loaded) {
      projectStatus.value = 'No saved project';
      return;
    }

    stopTransportClock();
    timelineAudio.stop();
    isPlaying.value = false;
    for (const url of objectUrls) {
      URL.revokeObjectURL(url);
    }
    objectUrls.clear();
    assetFiles.clear();

    const mediaAssets = { ...loaded.project.mediaAssets };
    for (const persistedAsset of loaded.assets) {
      const asset = mediaAssets[persistedAsset.assetId];
      if (!asset) {
        continue;
      }

      const objectUrl = URL.createObjectURL(persistedAsset.blob);
      objectUrls.add(objectUrl);
      assetFiles.set(persistedAsset.assetId, persistedAsset.blob);
      mediaAssets[persistedAsset.assetId] = {
        ...asset,
        src: objectUrl,
        metadata: {
          ...asset.metadata,
          size: persistedAsset.blob.size,
          type: persistedAsset.type,
          localObjectUrl: true,
        },
      };
    }

    engine.replaceProject({
      ...loaded.project,
      mediaAssets,
    });
    projectStatus.value = 'Loaded from browser';
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function openExportDialog() {
  exportOpen.value = true;
  exportError.value = null;
}

function closeExportDialog() {
  if (isExporting.value) {
    return;
  }

  exportOpen.value = false;
}

async function startExport() {
  if (isExporting.value || snapshot.value.duration <= 0) {
    return;
  }

  revokeExportUrl();
  isPlaying.value = false;
  timelineAudio.stop();
  stopTransportClock();
  exportError.value = null;
  exportProgress.value = 0;
  exportPhase.value = 'Preparing';
  exportSize.value = 0;
  exportAudioIncluded.value = false;
  const controller = new AbortController();
  exportController.value = controller;

  try {
    const result = await exportProjectToWebM({
      project: project.value,
      fps: Math.min(30, fps.value),
      signal: controller.signal,
      onProgress: updateExportProgress,
    });

    exportUrl.value = URL.createObjectURL(result.blob);
    exportSize.value = result.blob.size;
    exportAudioIncluded.value = result.audioIncluded;
    exportProgress.value = 1;
    exportPhase.value = 'Ready';
  } catch (error) {
    exportError.value = error instanceof DOMException && error.name === 'AbortError' ? 'Export cancelled.' : errorMessage(error);
    exportPhase.value = 'Stopped';
  } finally {
    exportController.value = null;
  }
}

function cancelExport() {
  exportController.value?.abort();
}

function updateExportProgress(progress: BrowserExportProgress) {
  exportProgress.value = progress.progress;
  exportPhase.value = progress.phase === 'finalizing' ? 'Finalizing' : progress.phase === 'preparing' ? 'Preparing' : `Rendering ${progress.frame}/${progress.totalFrames}`;
}

function revokeExportUrl() {
  if (exportUrl.value) {
    URL.revokeObjectURL(exportUrl.value);
    exportUrl.value = null;
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Export failed.';
}

function startTransportClock() {
  stopTransportClock();
  transportStartedAt = performance.now();
  transportStartTime = playheadTime.value;

  const tick = (now: number) => {
    const duration = snapshot.value.duration;
    const nextTime = Math.min(duration, transportStartTime + (now - transportStartedAt) / 1000);
    engine.setPlayheadTime(nextTime);

    if (nextTime >= duration) {
      isPlaying.value = false;
      timelineAudio.stop();
      transportFrameId = null;
      return;
    }

    transportFrameId = requestAnimationFrame(tick);
  };

  transportFrameId = requestAnimationFrame(tick);
}

function stopTransportClock() {
  if (transportFrameId !== null) {
    cancelAnimationFrame(transportFrameId);
    transportFrameId = null;
  }
}

function toViewAsset(asset: MediaAsset | undefined): EditorAsset | null {
  if (!asset) {
    return null;
  }

  const viewAsset: EditorAsset = {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    url: asset.src,
    duration: asset.duration ?? 0,
    size: typeof asset.metadata?.size === 'number' ? asset.metadata.size : 0,
  };

  if (asset.intrinsicWidth !== undefined) {
    viewAsset.width = asset.intrinsicWidth;
  }

  if (asset.intrinsicHeight !== undefined) {
    viewAsset.height = asset.intrinsicHeight;
  }

  return viewAsset;
}

function toViewTrack(track: TimelineTrack): EditorTrack {
  return {
    id: track.id,
    name: track.name,
    kind: track.kind,
    muted: track.muted,
    solo: false,
    clips: track.clips.map(toViewClip).filter((clip): clip is EditorClip => Boolean(clip)),
  };
}

function toViewClip(clip: TimelineClip | undefined): EditorClip | null {
  if (!clip) {
    return null;
  }

  const track = timeline.value.tracks.find((item) => item.id === clip.trackId);
  const kind = track?.kind ?? 'video';

  return {
    id: clip.id,
    assetId: clip.assetId,
    trackId: clip.trackId,
    kind,
    name: clip.name ?? project.value.mediaAssets[clip.assetId]?.name ?? 'Untitled clip',
    startFrame: secondsToFrames(clip.start, fps.value),
    durationFrames: secondsToFrames(clip.duration, fps.value),
    sourceStartFrame: secondsToFrames(clip.sourceStart, fps.value),
    layer: videoLayerForTrack(clip.trackId),
    volume: clip.audio.volume,
    muted: clip.audio.muted,
    transform: {
      scale: (clip.transform.scaleX + clip.transform.scaleY) / 2,
      x: clip.transform.x,
      y: clip.transform.y,
      rotation: clip.transform.rotation,
      cropTop: clip.crop.top,
      cropRight: clip.crop.right,
      cropBottom: clip.crop.bottom,
      cropLeft: clip.crop.left,
    },
  };
}

function findEngineClip(clipId: string) {
  for (const track of timeline.value.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) {
      return clip;
    }
  }

  return undefined;
}

async function readMediaMetadata(url: string, kind: EditorAsset['kind']) {
  if (kind === 'image') {
    return new Promise<{ duration: number; width?: number; height?: number }>((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ duration: 5, width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ duration: 5 });
      image.src = url;
    });
  }

  return new Promise<{ duration: number; width?: number; height?: number }>((resolve) => {
    const media = document.createElement(kind === 'audio' ? 'audio' : 'video');
    media.preload = 'metadata';
    media.onloadedmetadata = () =>
      resolve({
        duration: Number.isFinite(media.duration) ? media.duration : 5,
        width: kind === 'video' ? (media as HTMLVideoElement).videoWidth : undefined,
        height: kind === 'video' ? (media as HTMLVideoElement).videoHeight : undefined,
      });
    media.onerror = () => resolve({ duration: 5 });
    media.src = url;
    media.load();
  });
}

function videoLayerForTrack(trackId: string) {
  return trackId === VIDEO_OVERLAY_TRACK_ID ? 2 : trackId === VIDEO_PRIMARY_TRACK_ID ? 1 : 0;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

onBeforeUnmount(() => {
  unsubscribe();
  cancelExport();
  revokeExportUrl();
  timelineAudio.destroy();
  for (const url of objectUrls) {
    URL.revokeObjectURL(url);
  }
});
</script>

<template>
  <div class="app-frame">
    <SideNav />
    <TopAppBar
      project-name="Untitled Project"
      :can-export="tracks.some((track) => track.clips.length > 0)"
      @split="splitSelectedClip"
      @delete="removeSelectedClip"
      @export="openExportDialog"
      @save="saveProject"
      @load="loadSavedProject"
    />

    <main
      class="editor-workspace"
      @dragenter.prevent="dragActive = true"
      @dragover.prevent="dragActive = true"
      @dragleave.prevent="dragActive = false"
      @drop.prevent="
        dragActive = false;
        importFiles($event.dataTransfer?.files ?? []);
      "
    >
      <div v-if="dragActive" class="drop-overlay">
        <span>Drop media to import</span>
      </div>

      <div class="workspace-top">
        <MediaPool :assets="assets" :selected-asset-id="selectedAsset?.id ?? null" @import="importFiles" @add-to-timeline="addClipForAsset" />

        <PreviewMonitor
          :layers="activeVisualLayers"
          :current-timecode="currentTimecode"
          :total-timecode="totalTimecode"
          :is-playing="isPlaying"
          :can-play="canPlayTimeline"
          @seek-source="updateFromPreview"
          @playback-change="updatePlaybackState"
        />

        <InspectorPanel
          :clip="selectedClip"
          :asset="selectedAsset"
          @update-transform="updateSelectedTransform"
          @update-audio="updateSelectedAudio"
          @delete-clip="removeSelectedClip"
        />
      </div>

      <TimelinePanel
        :tracks="tracks"
        :assets="assets"
        :fps="fps"
        :current-frame="currentFrame"
        :total-frames="totalFrames"
        :selected-clip-id="selectedClipId"
        :active-tool="activeTool"
        :zoom="timelineZoom"
        @select-clip="selectClip"
        @seek="seek"
        @move-clip="moveClip"
        @trim-clip="trimClip"
        @split="splitSelectedClip"
        @tool-change="activeTool = $event"
        @zoom-change="timelineZoom = $event"
      />

      <StatusBar
        :asset-count="assets.length"
        :clip-count="tracks.reduce((count, track) => count + track.clips.length, 0)"
        :current-timecode="currentTimecode"
        :is-playing="isPlaying"
        :project-status="projectStatus"
      />

      <ExportDialog
        :open="exportOpen"
        :is-exporting="isExporting"
        :progress="exportProgress"
        :phase="exportPhase"
        :duration="snapshot.duration"
        :output-url="exportUrl"
        :output-size="exportSize"
        :audio-included="exportAudioIncluded"
        :error="exportError"
        @close="closeExportDialog"
        @start="startExport"
        @cancel="cancelExport"
      />
    </main>
  </div>
</template>
