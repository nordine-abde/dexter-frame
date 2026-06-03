<script setup lang="ts">
import { computed } from 'vue';
import { FileText, KeyRound, Loader2, Save, Square, Trash2, Upload } from '@lucide/vue';

import type { TranscriptDocument } from '../engine';
import type {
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
  isVaultUnlocked?: boolean;
  canSaveApiKeyToVault?: boolean;
  apiKeyVaultSaveStatus?: string | null;
}>();

const emit = defineEmits<{
  'update:providerId': [providerId: TranscriptionProviderId];
  'update:apiKey': [apiKey: string];
  'update:language': [language: string];
  'update:prompt': [prompt: string];
  'update:speakerDiarization': [enabled: boolean];
  'update:expectedSpeakers': [expectedSpeakers: number | null];
  start: [];
  cancel: [];
  delete: [];
  importTranscript: [file: File];
  openApiKeyVault: [];
  saveApiKeyToVault: [];
}>();

const selectedProvider = computed(
  () => props.providers.find((provider) => provider.id === props.providerId) ?? props.providers[0] ?? null,
);
const canTranscribe = computed(() =>
  Boolean(props.asset && props.asset.kind !== 'image' && !props.isTranscribing),
);
const progressPercent = computed(() => Math.round((props.progress?.progress ?? 0) * 100));

function emitProvider(providerId: string) {
  if (providerId === 'openai-whisper' || providerId === 'assemblyai') {
    emit('update:providerId', providerId);
  }
}

function updateExpectedSpeakers(value: string) {
  const parsed = Number(value);
  emit('update:expectedSpeakers', Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null);
}

function importTranscript(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  if (file) {
    emit('importTranscript', file);
  }
  input.value = '';
}
</script>

<template>
  <aside class="panel transcription-panel">
    <div v-if="asset" class="transcription-content">
      <section class="property-section">
        <div class="section-title">
          <h3>Source</h3>
        </div>
        <dl class="meta-list">
          <div>
            <dt>Asset</dt>
            <dd>{{ asset.name }}</dd>
          </div>
          <div>
            <dt>Media</dt>
            <dd>{{ asset.kind }} · {{ formatDuration(asset.duration) }}</dd>
          </div>
          <div v-if="transcript">
            <dt>Transcript</dt>
            <dd>{{ transcript.status }} · {{ transcript.words.length }} words</dd>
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

        <button class="secondary-action compact transcription-vault-action" type="button" :disabled="isTranscribing" @click="emit('openApiKeyVault')">
          <KeyRound :size="14" />
          <span>Vault</span>
        </button>
        <button
          v-if="isVaultUnlocked"
          class="secondary-action compact transcription-vault-action"
          type="button"
          title="Save current transcription key to vault"
          :disabled="isTranscribing || !canSaveApiKeyToVault"
          @click="emit('saveApiKeyToVault')"
        >
          <Save :size="14" />
          <span>Save</span>
        </button>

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
          Remote transcription sends this media to {{ selectedProvider?.label ?? 'the selected provider' }}. Keys stay session-only unless you save them to the local vault.
          <span v-if="apiKeyVaultSaveStatus"> {{ apiKeyVaultSaveStatus }}</span>
        </p>

        <div class="transcription-actions">
          <button class="primary-action export-start" type="button" :disabled="!canTranscribe" @click="emit('start')">
            <Loader2 v-if="isTranscribing" class="spin" :size="15" />
            <FileText v-else :size="15" />
            <span>{{ transcript ? 'Retranscribe' : 'Transcribe' }}</span>
          </button>
          <button v-if="isTranscribing" class="icon-button danger" type="button" title="Cancel transcription" @click="emit('cancel')">
            <Square :size="16" />
          </button>
          <button v-if="transcript && !isTranscribing" class="icon-button danger" type="button" title="Delete transcript" @click="emit('delete')">
            <Trash2 :size="16" />
          </button>
          <label class="secondary-action compact transcript-import-action" :class="{ disabled: isTranscribing }">
            <Upload :size="14" />
            <span>Import transcript</span>
            <input type="file" accept=".vtt,.srt,.json,text/vtt,application/json,text/plain" :disabled="isTranscribing" @change="importTranscript" />
          </label>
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

      <section v-if="transcript" class="property-section">
        <div class="section-title">
          <h3>Current transcript</h3>
        </div>
        <dl class="meta-list">
          <div>
            <dt>Provider</dt>
            <dd>{{ transcript.providerId }} · {{ transcript.modelId }}</dd>
          </div>
          <div>
            <dt>Content</dt>
            <dd>{{ transcript.segments.length }} segments · {{ transcript.words.length }} words</dd>
          </div>
        </dl>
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
