<script setup lang="ts">
import { FileAudio2, Film, ImageIcon, Plus, Search, Upload } from '@lucide/vue';

import type { EditorAsset } from '../types/editor';
import { formatBytes, formatDuration } from '../utils/timecode';

defineProps<{
  assets: EditorAsset[];
  selectedAssetId: string | null;
}>();

const emit = defineEmits<{
  selectAsset: [asset: EditorAsset];
  import: [files: FileList | File[]];
  addToTimeline: [asset: EditorAsset];
}>();

function openFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files) {
    emit('import', input.files);
  }
  input.value = '';
}
</script>

<template>
  <section class="panel media-pool">
    <header class="panel-header">
      <h2>Media Pool</h2>
      <button class="icon-button small" type="button" title="Search media">
        <Search :size="16" />
      </button>
    </header>

    <label class="import-target">
      <Upload :size="18" />
      <span>Import media</span>
      <input type="file" multiple accept="video/*,audio/*,image/*" @change="openFiles" />
    </label>

    <div v-if="assets.length === 0" class="empty-state">
      <Film :size="22" />
      <p>Import local video, audio, or images to start editing.</p>
    </div>

    <div v-else class="asset-grid">
      <button
        v-for="asset in assets"
        :key="asset.id"
        class="asset-card"
        :class="{ selected: asset.id === selectedAssetId }"
        type="button"
        @click="emit('selectAsset', asset)"
        @dblclick="emit('addToTimeline', asset)"
      >
        <div class="asset-thumb">
          <video v-if="asset.kind === 'video'" :src="asset.url" muted preload="metadata" />
          <FileAudio2 v-else-if="asset.kind === 'audio'" :size="28" />
          <ImageIcon v-else :size="28" />
          <span>{{ formatDuration(asset.duration) }}</span>
        </div>
        <div class="asset-meta">
          <strong>{{ asset.name }}</strong>
          <small>{{ asset.kind }} · {{ formatBytes(asset.size) }}</small>
        </div>
        <span class="add-badge" title="Double-click to add to timeline">
          <Plus :size="13" />
        </span>
      </button>
    </div>
  </section>
</template>
