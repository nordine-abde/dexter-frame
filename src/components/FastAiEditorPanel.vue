<script setup lang="ts">
import { computed } from 'vue';
import { Check, Eye, EyeOff, FileText, KeyRound, Loader2, Play, Sparkles, Square, Trash2, X } from '@lucide/vue';

import type { TranscriptDocument, TranscriptSelectionRange } from '../engine';
import type { AiEditResolvedRange, AiEditValidatedProposal } from '../ai-editing';
import type { ChatCompletionsProviderId, ChatCompletionsProviderPreset } from '../ai/chat-completions-presets';
import type { EditorAsset } from '../types/editor';
import { formatDuration } from '../utils/timecode';

type FastAiEditorMode = 'guided-edit' | 'guided-review';

const props = withDefaults(
  defineProps<{
    mode?: FastAiEditorMode;
    asset: EditorAsset | null;
    transcript: TranscriptDocument | null;
    selectionRanges: readonly TranscriptSelectionRange[];
    preEditPreviewActive: boolean;
    aiEditProviderId: ChatCompletionsProviderId;
    aiEditProviderPresets: readonly ChatCompletionsProviderPreset[];
    aiEditBaseUrl: string;
    aiEditModel: string;
    aiEditApiKey: string;
    aiEditPrompt: string;
    aiEditTemperature: number;
    aiEditMaxCompletionTokens: number;
    aiEditContextWindowTokens: number | null;
    aiEditJsonMode: boolean;
    aiEditProposal: AiEditValidatedProposal | null;
    isAiEditing: boolean;
    aiEditError: string | null;
  }>(),
  {
    mode: 'guided-edit',
  },
);

const emit = defineEmits<{
  requestTranscription: [];
  'update:aiEditProviderId': [providerId: ChatCompletionsProviderId | string];
  'update:aiEditBaseUrl': [baseUrl: string];
  'update:aiEditModel': [model: string];
  'update:aiEditApiKey': [apiKey: string];
  'update:aiEditPrompt': [prompt: string];
  'update:aiEditTemperature': [temperature: number];
  'update:aiEditMaxCompletionTokens': [maxCompletionTokens: number];
  'update:aiEditContextWindowTokens': [contextWindowTokens: number | null];
  'update:aiEditJsonMode': [enabled: boolean];
  startAiEdit: [];
  cancelAiEdit: [];
  useAiEditProposal: [];
  clearAiEditProposal: [];
  seek: [payload: { assetId: string; sourceTime: number }];
  previewEdit: [enabled: boolean];
  applyEdit: [];
  clearSelections: [];
  openApiKeyVault: [];
}>();

const completedTranscript = computed(() => (props.transcript?.status === 'completed' ? props.transcript : null));
const isReviewMode = computed(() => props.mode === 'guided-review');
const hasEditableMedia = computed(() => Boolean(props.asset && props.asset.kind !== 'image'));
const sortedSelectionRanges = computed(() => [...props.selectionRanges].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)));
const selectedDuration = computed(() => props.selectionRanges.reduce((total, range) => total + Math.max(0, range.end - range.start), 0));
const aiEditProposalDuration = computed(() => props.aiEditProposal?.ranges.reduce((total, range) => total + Math.max(0, range.end - range.start), 0) ?? 0);
const canStartAiEdit = computed(() =>
  Boolean(completedTranscript.value && props.aiEditApiKey.trim() && props.aiEditModel.trim() && props.aiEditPrompt.trim() && !props.isAiEditing),
);
const canUseProposal = computed(() => Boolean(props.aiEditProposal && !props.isAiEditing));
const canPreviewOrApply = computed(() => props.selectionRanges.length > 0);
const transcriptStatusLabel = computed(() => {
  if (!props.asset) {
    return 'Choose a video or audio asset before AI editing.';
  }

  if (props.asset.kind === 'image') {
    return 'AI editing with transcripts supports video and audio assets.';
  }

  if (!props.transcript) {
    return 'Transcribe this asset before generating guided edits.';
  }

  if (props.transcript.status !== 'completed') {
    return `The selected transcript is ${props.transcript.status}. Finish transcription before AI editing.`;
  }

  return '';
});

function updateAiEditTemperature(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return;
  }

  emit('update:aiEditTemperature', Math.min(2, Math.max(0, parsed)));
}

function updateAiEditMaxCompletionTokens(value: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return;
  }

  emit('update:aiEditMaxCompletionTokens', Math.round(parsed));
}

function updateAiEditContextWindowTokens(value: string) {
  if (!value.trim()) {
    emit('update:aiEditContextWindowTokens', null);
    return;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return;
  }

  emit('update:aiEditContextWindowTokens', Math.round(parsed));
}

function selectionLabel(range: TranscriptSelectionRange) {
  return range.label || `${formatDuration(range.start)} - ${formatDuration(range.end)}`;
}

function rangeConfidenceLabel(range: AiEditResolvedRange) {
  if (range.confidence === undefined) {
    return '';
  }

  return `${Math.round(range.confidence * 100)}% confidence`;
}
</script>

<template>
  <aside class="panel fast-ai-editor-panel">
    <section class="property-section fast-ai-editor-step" :class="{ active: !completedTranscript }">
      <div class="section-title">
        <h3>1. Transcript</h3>
        <span class="selection-count">{{ completedTranscript ? 'Ready' : 'Required' }}</span>
      </div>

      <div v-if="!completedTranscript" class="empty-state">
        <p>{{ transcriptStatusLabel }}</p>
        <button class="secondary-action compact" type="button" :disabled="!hasEditableMedia" @click="emit('requestTranscription')">
          <FileText :size="14" />
          <span>Open Transcription</span>
        </button>
      </div>

      <div v-else class="fast-ai-editor-status">
        <strong>{{ completedTranscript.sourceAssetName }}</strong>
        <span>{{ completedTranscript.segments.length }} segments - {{ formatDuration(completedTranscript.sourceDuration) }}</span>
      </div>
    </section>

    <template v-if="completedTranscript">
      <section class="property-section fast-ai-editor-step" :class="{ active: mode === 'guided-edit' }">
        <div class="section-title">
          <h3>2. Generate edits</h3>
          <span class="selection-count">{{ aiEditProposal ? `${aiEditProposal.ranges.length} proposed` : 'LLM settings' }}</span>
        </div>

        <label class="export-field compact">
          <span>Provider</span>
          <select
            :value="aiEditProviderId"
            :disabled="isAiEditing"
            @change="emit('update:aiEditProviderId', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="provider in aiEditProviderPresets" :key="provider.id" :value="provider.id">
              {{ provider.label }}
            </option>
          </select>
        </label>

        <label class="export-field compact">
          <span>Model</span>
          <input
            class="text-control"
            type="text"
            spellcheck="false"
            :value="aiEditModel"
            :disabled="isAiEditing"
            @input="emit('update:aiEditModel', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <label class="export-field compact full">
          <span>Endpoint</span>
          <input
            class="text-control"
            type="url"
            spellcheck="false"
            :value="aiEditBaseUrl"
            :disabled="isAiEditing"
            @input="emit('update:aiEditBaseUrl', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <label class="export-field compact">
          <span>API key</span>
          <input
            class="text-control"
            type="password"
            autocomplete="off"
            spellcheck="false"
            :value="aiEditApiKey"
            :disabled="isAiEditing"
            @input="emit('update:aiEditApiKey', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <button class="secondary-action compact transcription-vault-action" type="button" :disabled="isAiEditing" @click="emit('openApiKeyVault')">
          <KeyRound :size="14" />
          <span>Vault</span>
        </button>

        <label class="export-field compact full">
          <span>Edit prompt</span>
          <textarea
            class="text-control textarea-control ai-edit-prompt"
            rows="5"
            :value="aiEditPrompt"
            :disabled="isAiEditing"
            @input="emit('update:aiEditPrompt', ($event.target as HTMLTextAreaElement).value)"
          />
        </label>

        <label class="toggle-row transcript-toggle">
          <span>JSON mode</span>
          <input
            type="checkbox"
            :checked="aiEditJsonMode"
            :disabled="isAiEditing"
            @change="emit('update:aiEditJsonMode', ($event.target as HTMLInputElement).checked)"
          />
        </label>

        <div class="ai-edit-advanced">
          <label class="export-field compact">
            <span>Temperature</span>
            <input
              class="text-control"
              type="number"
              min="0"
              max="2"
              step="0.1"
              :value="aiEditTemperature"
              :disabled="isAiEditing"
              @input="updateAiEditTemperature(($event.target as HTMLInputElement).value)"
            />
          </label>

          <label class="export-field compact">
            <span>Max tokens</span>
            <input
              class="text-control"
              type="number"
              min="1"
              step="256"
              :value="aiEditMaxCompletionTokens"
              :disabled="isAiEditing"
              @input="updateAiEditMaxCompletionTokens(($event.target as HTMLInputElement).value)"
            />
          </label>

          <label class="export-field compact">
            <span>Context window</span>
            <input
              class="text-control"
              type="number"
              min="1"
              step="1000"
              :value="aiEditContextWindowTokens ?? ''"
              :disabled="isAiEditing"
              @input="updateAiEditContextWindowTokens(($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <div class="ai-edit-actions">
          <button class="primary-action export-start" type="button" :disabled="!canStartAiEdit" @click="emit('startAiEdit')">
            <Loader2 v-if="isAiEditing" class="spin" :size="15" />
            <Sparkles v-else :size="15" />
            <span>{{ isAiEditing ? 'Generating' : 'Generate edits' }}</span>
          </button>
          <button v-if="isAiEditing" class="icon-button danger" type="button" title="Cancel AI edit" @click="emit('cancelAiEdit')">
            <Square :size="16" />
          </button>
          <button
            class="icon-button danger"
            type="button"
            title="Clear AI edit proposal"
            :disabled="!aiEditProposal && !aiEditError"
            @click="emit('clearAiEditProposal')"
          >
            <X :size="15" />
          </button>
        </div>

        <p v-if="aiEditError" class="export-error">{{ aiEditError }}</p>
      </section>

      <section v-if="aiEditProposal" class="property-section fast-ai-editor-step ai-edit-proposal" :class="{ active: mode === 'guided-edit' }">
        <div class="section-title">
          <h3>3. Use proposal</h3>
          <span class="selection-count">{{ aiEditProposal.ranges.length }} ranges - {{ formatDuration(aiEditProposalDuration) }}</span>
        </div>

        <div class="ai-edit-summary">
          <strong>{{ aiEditProposal.proposal.title }}</strong>
          <span>{{ aiEditProposal.proposal.summary }}</span>
        </div>

        <div class="transcript-selection-list">
          <button
            v-for="range in aiEditProposal.ranges"
            :key="`${range.start}:${range.end}:${range.label}`"
            class="selection-jump ai-edit-range"
            type="button"
            @click="emit('seek', { assetId: completedTranscript.sourceAssetId, sourceTime: range.start })"
          >
            <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
            <strong>{{ range.label }}</strong>
            <small v-if="range.reason || range.confidence !== undefined">{{ range.reason }} {{ rangeConfidenceLabel(range) }}</small>
          </button>
        </div>

        <div v-if="aiEditProposal.warnings.length > 0" class="ai-edit-warnings">
          <span v-for="warning in aiEditProposal.warnings" :key="warning">{{ warning }}</span>
        </div>

        <div class="ai-edit-actions fast-ai-editor-bridge">
          <button class="secondary-action compact" type="button" :disabled="!canUseProposal" @click="emit('useAiEditProposal')">
            <Play :size="14" />
            <span>Use proposal</span>
          </button>
          <span class="transcription-disclosure">Creates transcript highlights. It does not apply edits to the timeline.</span>
        </div>
      </section>

      <section class="property-section fast-ai-editor-step" :class="{ active: isReviewMode }">
        <div class="section-title">
          <h3>4. Review and apply</h3>
          <span class="selection-count">{{ selectionRanges.length }} highlights - {{ formatDuration(selectedDuration) }}</span>
        </div>

        <div v-if="sortedSelectionRanges.length > 0" class="transcript-selection-list">
          <div v-for="range in sortedSelectionRanges" :key="range.id" class="transcript-selection-item">
            <button class="selection-jump" type="button" @click="emit('seek', { assetId: range.sourceAssetId, sourceTime: range.start })">
              <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
              <strong>{{ selectionLabel(range) }}</strong>
            </button>
          </div>
        </div>

        <div v-else class="empty-state">
          <p>Use a proposal first to create highlights, then preview and apply the timeline edit.</p>
        </div>

        <div class="transcript-edit-actions fast-ai-editor-review-actions">
          <button
            class="secondary-action compact"
            type="button"
            :class="{ active: preEditPreviewActive }"
            :disabled="!canPreviewOrApply"
            @click="emit('previewEdit', !preEditPreviewActive)"
          >
            <EyeOff v-if="preEditPreviewActive" :size="14" />
            <Eye v-else :size="14" />
            <span>{{ preEditPreviewActive ? 'Stop preview' : 'Preview edit' }}</span>
          </button>
          <button class="primary-action export-start" type="button" :disabled="!canPreviewOrApply" @click="emit('applyEdit')">
            <Check :size="14" />
            <span>Apply edit</span>
          </button>
          <button class="secondary-action compact" type="button" :disabled="selectionRanges.length === 0" @click="emit('clearSelections')">
            <Trash2 :size="14" />
            <span>Clear highlights</span>
          </button>
        </div>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.fast-ai-editor-panel {
  gap: 12px;
}

.fast-ai-editor-step.active {
  border-color: color-mix(in srgb, var(--accent-color, #60dda8) 44%, transparent);
}

.fast-ai-editor-status,
.fast-ai-editor-bridge {
  display: grid;
  gap: 6px;
}

.fast-ai-editor-status span,
.fast-ai-editor-bridge span,
.ai-edit-range small {
  color: var(--muted-text, #8f98a8);
  font-size: 12px;
}

.fast-ai-editor-review-actions {
  margin-top: 10px;
}
</style>
