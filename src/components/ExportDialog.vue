<script setup lang="ts">
import { Download, Loader2, RefreshCw, TriangleAlert, X } from '@lucide/vue';

import {
  updateExportSettingsSelection,
  type ExportBitrateOption,
  type ExportFpsOption,
  type ExportFormatOption,
  type ExportQualityOption,
  type ExportSettings,
  type ExportSettingsSelectField,
  type ExportSizeOption,
} from '../export/settings';
import { formatDuration } from '../utils/timecode';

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
  qualityOptions: readonly ExportQualityOption[];
  fpsOptions: readonly ExportFpsOption[];
  bitrateOptions: readonly ExportBitrateOption[];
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

function updateSettings(field: ExportSettingsSelectField, event: Event) {
  const target = event.target as HTMLSelectElement;
  emit('update:settings', updateExportSettingsSelection(props.settings, field, target.value));
}

function selectedFormatOption() {
  return props.formatOptions.find((option) => option.id === props.settings.format) ?? props.formatOptions[0];
}

function selectedQualityLabel() {
  return props.qualityOptions.find((option) => option.id === props.settings.quality)?.label ?? props.settings.quality;
}

function formatBitrate(value: number) {
  return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)} Mbps`;
}
</script>

<template>
  <div v-if="open" class="export-backdrop" role="dialog" aria-modal="true" aria-labelledby="export-title">
    <section class="export-dialog">
      <header class="export-header">
        <div>
          <p class="export-kicker">{{ selectedFormatOption()?.kicker ?? 'Export' }}</p>
          <h2 id="export-title">{{ selectedFormatOption()?.title ?? 'Export' }}</h2>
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
              <dt>Settings</dt>
              <dd>{{ settings.fps }} fps, {{ formatBitrate(settings.bitrate) }}, {{ selectedQualityLabel() }} quality</dd>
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
              <span>Mode</span>
              <select :value="settings.format" :disabled="isExporting" @change="updateSettings('format', $event)">
                <option v-for="option in formatOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
            </label>

            <label class="export-field">
              <span>Dimensions</span>
              <select :value="settings.sizePreset" :disabled="isExporting" @change="updateSettings('sizePreset', $event)">
                <option v-for="option in sizeOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
            </label>

            <label class="export-field">
              <span>Quality</span>
              <select :value="settings.quality" :disabled="isExporting" @change="updateSettings('quality', $event)">
                <option v-for="option in qualityOptions" :key="option.id" :value="option.id">
                  {{ option.label }}
                </option>
              </select>
            </label>

            <label class="export-field">
              <span>FPS</span>
              <select :value="settings.fps" :disabled="isExporting" @change="updateSettings('fps', $event)">
                <option v-for="option in fpsOptions" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
            </label>

            <label class="export-field">
              <span>Bitrate</span>
              <select :value="settings.bitrate" :disabled="isExporting" @change="updateSettings('bitrate', $event)">
                <option v-for="option in bitrateOptions" :key="option.value" :value="option.value">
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
