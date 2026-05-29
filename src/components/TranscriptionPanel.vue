<script setup lang="ts">
import { computed } from 'vue';
import { Captions, FileText, Loader2, Play, Plus, Search, Square, Trash2 } from '@lucide/vue';

import type {
  TranscriptDocument,
  TranscriptSegment,
  TranscriptionProgress,
  TranscriptionProviderCapabilities,
  TranscriptionProviderId,
} from '../transcription';
import type { EditorAsset } from '../types/editor';
import { formatDuration } from '../utils/timecode';

const props = defineProps<{
  asset: EditorAsset | null;
  transcript: TranscriptDocument | null;
  providers: readonly TranscriptionProviderCapabilities[];
  providerId: TranscriptionProviderId;
  apiKey: string;
  language: string;
  prompt: string;
  speakerDiarization: boolean;
  expectedSpeakers: number | null;
  progress: TranscriptionProgress | null;
  isTranscribing: boolean;
  error: string | null;
  searchQuery: string;
}>();

const emit = defineEmits<{
  'update:providerId': [providerId: TranscriptionProviderId];
  'update:apiKey': [apiKey: string];
  'update:language': [language: string];
  'update:prompt': [prompt: string];
  'update:speakerDiarization': [enabled: boolean];
  'update:expectedSpeakers': [expectedSpeakers: number | null];
  'update:searchQuery': [query: string];
  start: [];
  cancel: [];
  delete: [];
  seek: [payload: { assetId: string; sourceTime: number }];
  addRange: [payload: { assetId: string; start: number; end: number; label: string }];
  downloadCaptions: [];
}>();

const selectedProvider = computed(
  () => props.providers.find((provider) => provider.id === props.providerId) ?? props.providers[0] ?? null,
);

const canTranscribe = computed(() =>
  Boolean(props.asset && props.asset.kind !== 'image' && props.apiKey.trim() && !props.isTranscribing),
);

const visibleSegments = computed(() => {
  const transcript = props.transcript;
  if (!transcript) {
    return [];
  }

  const query = props.searchQuery.trim().toLocaleLowerCase();
  if (!query) {
    return transcript.segments;
  }

  return transcript.segments.filter((segment) => segment.text.toLocaleLowerCase().includes(query));
});

const progressPercent = computed(() => Math.round((props.progress?.progress ?? 0) * 100));

const silenceGaps = computed(() => {
  const words = props.transcript?.words ?? [];
  let count = 0;
  for (let index = 1; index < words.length; index += 1) {
    if (words[index].start - words[index - 1].end >= 0.7) {
      count += 1;
    }
  }
  return count;
});

function emitProvider(providerId: string) {
  if (providerId === 'openai-whisper' || providerId === 'assemblyai') {
    emit('update:providerId', providerId);
  }
}

function updateExpectedSpeakers(value: string) {
  const parsed = Number(value);
  emit('update:expectedSpeakers', Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null);
}

function segmentLabel(segment: TranscriptSegment) {
  return `${formatDuration(segment.start)} ${segment.text.slice(0, 48)}`;
}
</script>

<template>
  <aside class="panel transcription-panel">
    <header class="panel-header">
      <h2>Transcript</h2>
      <button
        v-if="isTranscribing"
        class="icon-button small"
        type="button"
        title="Cancel transcription"
        @click="emit('cancel')"
      >
        <Square :size="14" />
      </button>
      <button v-else class="icon-button small" type="button" title="Start transcription" :disabled="!canTranscribe" @click="emit('start')">
        <FileText :size="15" />
      </button>
    </header>

    <div v-if="asset" class="transcription-content">
      <section class="property-section">
        <div class="section-title">
          <h3>{{ asset.name }}</h3>
        </div>
        <dl class="meta-list">
          <div>
            <dt>Media</dt>
            <dd>{{ asset.kind }} · {{ formatDuration(asset.duration) }}</dd>
          </div>
          <div v-if="transcript">
            <dt>Words</dt>
            <dd>{{ transcript.words.length }} · {{ transcript.providerId }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="asset.kind !== 'image'" class="property-section transcription-controls">
        <label class="export-field compact">
          <span>Provider</span>
          <select :value="providerId" :disabled="isTranscribing" @change="emitProvider(($event.target as HTMLSelectElement).value)">
            <option v-for="provider in providers" :key="provider.id" :value="provider.id">
              {{ provider.label }}
            </option>
          </select>
        </label>

        <label class="export-field compact">
          <span>API key</span>
          <input
            class="text-control"
            type="password"
            autocomplete="off"
            spellcheck="false"
            :value="apiKey"
            :disabled="isTranscribing"
            @input="emit('update:apiKey', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <label class="export-field compact">
          <span>Language</span>
          <input
            class="text-control"
            type="text"
            placeholder="auto"
            maxlength="8"
            :value="language"
            :disabled="isTranscribing"
            @input="emit('update:language', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <label v-if="selectedProvider?.supportsPrompt" class="export-field compact full">
          <span>Prompt</span>
          <textarea
            class="text-control textarea-control"
            rows="3"
            :value="prompt"
            :disabled="isTranscribing"
            @input="emit('update:prompt', ($event.target as HTMLTextAreaElement).value)"
          />
        </label>

        <label v-if="selectedProvider?.supportsSpeakerDiarization" class="toggle-row transcript-toggle">
          <span>Speaker labels</span>
          <input
            type="checkbox"
            :checked="speakerDiarization"
            :disabled="isTranscribing"
            @change="emit('update:speakerDiarization', ($event.target as HTMLInputElement).checked)"
          />
        </label>

        <label v-if="selectedProvider?.supportsSpeakerDiarization && speakerDiarization" class="export-field compact">
          <span>Speakers</span>
          <input
            class="text-control"
            type="number"
            min="1"
            max="30"
            :value="expectedSpeakers ?? ''"
            :disabled="isTranscribing"
            @input="updateExpectedSpeakers(($event.target as HTMLInputElement).value)"
          />
        </label>

        <p class="transcription-disclosure">
          Remote transcription sends this media to {{ selectedProvider?.label ?? 'the selected provider' }}. Keys stay in this browser session.
        </p>

        <div class="transcription-actions">
          <button class="primary-action export-start" type="button" :disabled="!canTranscribe" @click="emit('start')">
            <Loader2 v-if="isTranscribing" class="spin" :size="15" />
            <FileText v-else :size="15" />
            <span>{{ transcript ? 'Retranscribe' : 'Transcribe' }}</span>
          </button>
          <button v-if="transcript && !isTranscribing" class="icon-button danger" type="button" title="Delete transcript" @click="emit('delete')">
            <Trash2 :size="16" />
          </button>
        </div>
      </section>

      <section v-if="progress || error" class="property-section">
        <p v-if="progress" class="progress-label">
          <span>{{ progress.phase }}</span>
          <strong>{{ progressPercent }}%</strong>
        </p>
        <div v-if="progress" class="linear-progress">
          <span :style="{ width: `${progressPercent}%` }" />
        </div>
        <p v-if="error" class="export-error">{{ error }}</p>
      </section>

      <section v-if="transcript" class="property-section transcript-results">
        <div class="section-title">
          <h3>Result</h3>
          <button class="icon-button small" type="button" title="Download VTT captions" @click="emit('downloadCaptions')">
            <Captions :size="15" />
          </button>
        </div>

        <div class="transcript-stats">
          <span>{{ transcript.segments.length }} segments</span>
          <span>{{ silenceGaps }} silence gaps</span>
        </div>

        <label class="transcript-search">
          <Search :size="14" />
          <input
            type="search"
            :value="searchQuery"
            @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <div class="transcript-list">
          <article v-for="segment in visibleSegments" :key="segment.id" class="transcript-segment">
            <button
              class="segment-body"
              type="button"
              @click="emit('seek', { assetId: transcript.sourceAssetId, sourceTime: segment.start })"
            >
              <span class="segment-time">{{ formatDuration(segment.start) }}</span>
              <span v-if="segment.speakerId" class="speaker-chip">{{ segment.speakerId }}</span>
              <span class="segment-text">{{ segment.text }}</span>
            </button>
            <div class="segment-actions">
              <button
                class="icon-button small"
                type="button"
                title="Seek segment"
                @click="emit('seek', { assetId: transcript.sourceAssetId, sourceTime: segment.start })"
              >
                <Play :size="13" />
              </button>
              <button
                class="icon-button small"
                type="button"
                title="Add segment to timeline"
                @click="emit('addRange', { assetId: transcript.sourceAssetId, start: segment.start, end: segment.end, label: segmentLabel(segment) })"
              >
                <Plus :size="14" />
              </button>
            </div>
          </article>
        </div>
      </section>

      <div v-else-if="asset.kind === 'image'" class="inspector-empty">
        <p>Transcription supports video and audio assets.</p>
      </div>
    </div>

    <div v-else class="inspector-empty">
      <p>Select a media asset to transcribe.</p>
    </div>
  </aside>
</template>
