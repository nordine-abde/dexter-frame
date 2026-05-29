<script setup lang="ts">
defineProps<{
  assetCount: number;
  clipCount: number;
  currentTimecode: string;
  isPlaying: boolean;
  projectStatus: string;
}>();
</script>

<template>
  <footer class="status-bar">
    <div class="status-left">
      <span class="status-dot" />
      <span>Offline Mode Active</span>
      <span class="status-divider" />
      <span>{{ assetCount }} assets</span>
      <span>{{ clipCount }} clips</span>
      <span>{{ projectStatus }}</span>
    </div>
    <div class="status-right">
      <span>{{ isPlaying ? 'Playing' : 'Paused' }}</span>
      <span>{{ currentTimecode }}</span>
      <span>Engine: browser preview</span>
    </div>
  </footer>
</template>
