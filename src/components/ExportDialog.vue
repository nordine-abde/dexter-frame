<script setup lang="ts">
import { Download, Loader2, RefreshCw, TriangleAlert, X } from '@lucide/vue';

import { formatDuration } from '../utils/timecode';

type ExportFormat = 'webm';
type ExportSizePreset = 'original' | '1080p' | '720p' | 'vertical-1080' | 'square-1080';

interface ExportSettings {
  readonly format: ExportFormat;
  readonly sizePreset: ExportSizePreset;
}

interface ExportFormatOption {
  readonly id: ExportFormat;
  readonly label: string;
}

interface ExportSizeOption {
  readonly id: ExportSizePreset;
  readonly label: string;
  readonly width?: number;
  readonly height?: number;
}

const props = defineProps<{
  open: boolean;
  isExporting: boolean;
  progress: number;
  phase: string;
  duration: number;
  outputUrl: string | null;
  outputSize: number;
  audioIncluded: boolean;
  error: string | null;
  settings: ExportSettings;
  formatOptions: readonly ExportFormatOption[];
  sizeOptions: readonly ExportSizeOption[];
  resolvedWidth: number;
  resolvedHeight: number;
  downloadName: string;
}>();

const emit = defineEmits<{
  close: [];
  start: [];
  cancel: [];
  download: [];
  'update:settings': [settings: ExportSettings];
}>();

function updateFormat(event: Event) {
  const target = event.target as HTMLSelectElement;
  emit('update:settings', { ...props.settings, format: target.value as ExportFormat });
}

function updateSizePreset(event: Event) {
  const target = event.target as HTMLSelectElement;
  emit('update:settings', { ...props.settings, sizePreset: target.value as ExportSizePreset });
}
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
              <dd>{{ formatOptions.find((option) => option.id === settings.format)?.label ?? 'WebM' }} video</dd>
            </div>
            <div>
              <dt>Size</dt>
              <dd>{{ resolvedWidth }} x {{ resolvedHeight }}</dd>
            </div>
            <div>
              <dt>Duration</dt>
              <dd>{{ formatDuration(duration) }}</dd>
            </div>
            <div>
              <dt>Audio</dt>
              <dd>{{ outputUrl ? (audioIncluded ? 'Timeline audio is mixed into the export.' : 'No decodable timeline audio was included.') : 'Evaluated during export.' }}</dd>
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

          <div class="export-settings" :class="{ 'is-disabled': isExporting }">
            <label class="export-field">
              <span>Format</span>
              <select :value="settings.format" :disabled="isExporting" @change="updateFormat">
                <option v-for="option in formatOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
            </label>

            <label class="export-field">
              <span>Dimensions</span>
              <select :value="settings.sizePreset" :disabled="isExporting" @change="updateSizePreset">
                <option v-for="option in sizeOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
            </label>
          </div>
        </div>
      </div>

      <footer class="export-actions">
        <button v-if="isExporting" class="secondary-action" type="button" @click="$emit('cancel')">Cancel</button>
        <button v-else class="secondary-action" type="button" @click="$emit('close')">Close</button>

        <div class="export-action-group">
          <a v-if="outputUrl" class="secondary-action export-download" :href="outputUrl" :download="downloadName" @click="$emit('download')">
            <Download :size="16" />
            Download
          </a>
          <button class="primary-action export-start" type="button" :disabled="isExporting" @click="$emit('start')">
            <Loader2 v-if="isExporting" :size="16" class="spin" />
            <RefreshCw v-else-if="outputUrl" :size="16" />
            <span>{{ isExporting ? 'Rendering' : outputUrl ? 'Export Again' : 'Start Export' }}</span>
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>
