<script setup lang="ts">
import { Download, Loader2, TriangleAlert, X } from '@lucide/vue';

import { formatDuration } from '../utils/timecode';

defineProps<{
  open: boolean;
  isExporting: boolean;
  progress: number;
  phase: string;
  duration: number;
  outputUrl: string | null;
  outputSize: number;
  audioIncluded: boolean;
  error: string | null;
}>();

defineEmits<{
  close: [];
  start: [];
  cancel: [];
  download: [];
}>();
</script>

<template>
  <div v-if="open" class="export-backdrop" role="dialog" aria-modal="true" aria-labelledby="export-title">
    <section class="export-dialog">
      <header class="export-header">
        <div>
          <p class="export-kicker">Browser Export</p>
          <h2 id="export-title">Export WebM</h2>
        </div>
        <button class="icon-button" type="button" title="Close export" :disabled="isExporting" @click="$emit('close')">
          <X :size="18" />
        </button>
      </header>

      <div class="export-body">
        <div class="export-progress-ring" :style="{ '--progress': progress }">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="ring-bg" cx="60" cy="60" r="52" />
            <circle class="ring-fg" cx="60" cy="60" r="52" />
          </svg>
          <div class="ring-label">
            <strong>{{ Math.round(progress * 100) }}%</strong>
            <span>{{ phase }}</span>
          </div>
        </div>

        <div class="export-details">
          <dl>
            <div>
              <dt>Format</dt>
              <dd>WebM video</dd>
            </div>
            <div>
              <dt>Duration</dt>
              <dd>{{ formatDuration(duration) }}</dd>
            </div>
            <div>
              <dt>Audio</dt>
              <dd>{{ audioIncluded ? 'Timeline audio is mixed into the export.' : 'No decodable timeline audio was included.' }}</dd>
            </div>
            <div v-if="outputUrl">
              <dt>Output</dt>
              <dd>{{ (outputSize / 1024 / 1024).toFixed(2) }} MB ready</dd>
            </div>
          </dl>

          <p v-if="error" class="export-error">
            <TriangleAlert :size="16" />
            {{ error }}
          </p>
        </div>
      </div>

      <footer class="export-actions">
        <button v-if="isExporting" class="secondary-action" type="button" @click="$emit('cancel')">Cancel</button>
        <button v-else class="secondary-action" type="button" @click="$emit('close')">Close</button>

        <a v-if="outputUrl" class="primary-action export-download" :href="outputUrl" download="dexter-frame-export.webm" @click="$emit('download')">
          <Download :size="16" />
          Download
        </a>
        <button v-else class="primary-action export-start" type="button" :disabled="isExporting" @click="$emit('start')">
          <Loader2 v-if="isExporting" :size="16" class="spin" />
          <span>{{ isExporting ? 'Rendering' : 'Start Export' }}</span>
        </button>
      </footer>
    </section>
  </div>
</template>
