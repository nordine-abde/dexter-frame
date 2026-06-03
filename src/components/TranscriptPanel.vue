<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Captions, Check, Download, Eye, EyeOff, FileText, KeyRound, Loader2, Play, Plus, Search, Sparkles, Square, Trash2, X } from '@lucide/vue';

import type {
  CaptionTrack,
  TranscriptDocument,
  TranscriptSelectionRange,
} from '../engine';
import type { AiEditValidatedProposal } from '../ai-editing';
import type { ChatCompletionsProviderId, ChatCompletionsProviderPreset } from '../ai/chat-completions-presets';
import type { TranscriptSegment, TranscriptWord } from '../transcription';
import type { EditorAsset } from '../types/editor';
import { formatDuration } from '../utils/timecode';

type CaptionDownloadFormat = 'vtt' | 'srt' | 'json';

interface TranscriptSelectionDraft {
  readonly transcriptId: string;
  readonly assetId: string;
  readonly start: number;
  readonly end: number;
  readonly label: string;
}

const props = defineProps<{
  asset: EditorAsset | null;
  transcript: TranscriptDocument | null;
  captionTrack: CaptionTrack | null;
  searchQuery: string;
  selectionRanges: readonly TranscriptSelectionRange[];
  draftSelection: TranscriptSelectionDraft | null;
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
}>();

const emit = defineEmits<{
  'update:searchQuery': [query: string];
  'update:aiEditProviderId': [providerId: ChatCompletionsProviderId | string];
  'update:aiEditBaseUrl': [baseUrl: string];
  'update:aiEditModel': [model: string];
  'update:aiEditApiKey': [apiKey: string];
  'update:aiEditPrompt': [prompt: string];
  'update:aiEditTemperature': [temperature: number];
  'update:aiEditMaxCompletionTokens': [maxCompletionTokens: number];
  'update:aiEditContextWindowTokens': [contextWindowTokens: number | null];
  'update:aiEditJsonMode': [enabled: boolean];
  requestTranscription: [];
  seek: [payload: { assetId: string; sourceTime: number }];
  addRange: [payload: { assetId: string; start: number; end: number; label: string }];
  previewSelection: [payload: TranscriptSelectionDraft | null];
  commitSelection: [payload: TranscriptSelectionDraft];
  removeSelection: [selectionId: string];
  clearSelections: [];
  previewEdit: [enabled: boolean];
  applyEdit: [];
  startAiEdit: [];
  cancelAiEdit: [];
  useAiEditProposal: [];
  clearAiEditProposal: [];
  openApiKeyVault: [];
  generateCaptions: [];
  removeCaptions: [captionTrackId: string];
  downloadCaptions: [format: CaptionDownloadFormat];
}>();

const highlightAnchorWord = ref<TranscriptWord | null>(null);
const highlightLatestWord = ref<TranscriptWord | null>(null);
const aiEditExpanded = ref(false);

const completedTranscript = computed(() => (props.transcript?.status === 'completed' ? props.transcript : null));
const canDownloadProviderJson = computed(() => {
  const metadata = completedTranscript.value?.metadata;
  return Boolean(
    metadata?.rawProviderResponse !== undefined ||
      (Array.isArray(metadata?.rawProviderResponseChunks) && metadata.rawProviderResponseChunks.length > 0),
  );
});
const visibleSegments = computed(() => {
  const transcript = completedTranscript.value;
  if (!transcript) {
    return [];
  }

  const query = props.searchQuery.trim().toLocaleLowerCase();
  if (!query) {
    return transcript.segments;
  }

  return transcript.segments.filter((segment) => segment.text.toLocaleLowerCase().includes(query));
});

const wordsById = computed(() => {
  const words = new Map<string, TranscriptWord>();
  for (const word of completedTranscript.value?.words ?? []) {
    words.set(word.id, word);
  }
  return words;
});

const sortedSelectionRanges = computed(() => [...props.selectionRanges].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id)));
const selectedDuration = computed(() => props.selectionRanges.reduce((total, range) => total + Math.max(0, range.end - range.start), 0));
const aiEditProposalDuration = computed(() => props.aiEditProposal?.ranges.reduce((total, range) => total + Math.max(0, range.end - range.start), 0) ?? 0);
const canStartAiEdit = computed(() =>
  Boolean(completedTranscript.value && props.aiEditApiKey.trim() && props.aiEditModel.trim() && props.aiEditPrompt.trim() && !props.isAiEditing),
);
const showAiEditBody = computed(() => aiEditExpanded.value || props.isAiEditing);
const silenceGaps = computed(() => {
  const words = completedTranscript.value?.words ?? [];
  let count = 0;
  for (let index = 1; index < words.length; index += 1) {
    if (words[index].start - words[index - 1].end >= 0.7) {
      count += 1;
    }
  }
  return count;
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

function toggleAiEditControls() {
  aiEditExpanded.value = !aiEditExpanded.value;
}

function segmentWords(segment: TranscriptSegment) {
  return segment.wordIds.map((wordId) => wordsById.value.get(wordId)).filter((word): word is TranscriptWord => Boolean(word));
}

function segmentLabel(segment: TranscriptSegment) {
  return `${formatDuration(segment.start)} ${segment.text.slice(0, 48)}`;
}

function selectionLabel(range: TranscriptSelectionRange | TranscriptSelectionDraft) {
  return range.label || `${formatDuration(range.start)} - ${formatDuration(range.end)}`;
}

function beginWordHighlight(event: PointerEvent, word: TranscriptWord) {
  if (!completedTranscript.value) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  highlightAnchorWord.value = word;
  highlightLatestWord.value = word;
  emitDraftForWords(word, word);
  window.addEventListener('pointerup', finishWordHighlight, { once: true });
  window.addEventListener('pointercancel', cancelWordHighlight, { once: true });
}

function extendWordHighlight(word: TranscriptWord) {
  if (!highlightAnchorWord.value) {
    return;
  }

  highlightLatestWord.value = word;
  emitDraftForWords(highlightAnchorWord.value, word);
}

function finishWordHighlight() {
  const anchor = highlightAnchorWord.value;
  const latest = highlightLatestWord.value;
  if (anchor && latest) {
    const draft = draftFromWords(anchor, latest);
    if (draft.end - draft.start > 0) {
      emit('commitSelection', draft);
    }
  }

  resetWordHighlight();
}

function cancelWordHighlight() {
  resetWordHighlight();
}

function resetWordHighlight() {
  window.removeEventListener('pointerup', finishWordHighlight);
  window.removeEventListener('pointercancel', cancelWordHighlight);
  highlightAnchorWord.value = null;
  highlightLatestWord.value = null;
  emit('previewSelection', null);
}

function emitDraftForWords(startWord: TranscriptWord, endWord: TranscriptWord) {
  emit('previewSelection', draftFromWords(startWord, endWord));
}

function draftFromWords(startWord: TranscriptWord, endWord: TranscriptWord): TranscriptSelectionDraft {
  const transcript = completedTranscript.value;
  const start = Math.min(startWord.start, endWord.start);
  const end = Math.max(startWord.end, endWord.end);

  return {
    transcriptId: transcript?.id ?? '',
    assetId: transcript?.sourceAssetId ?? '',
    start,
    end,
    label: labelForRange(start, end),
  };
}

function labelForRange(start: number, end: number) {
  const text = (completedTranscript.value?.words ?? [])
    .filter((word) => rangesOverlap(word.start, word.end, start, end))
    .map((word) => word.text)
    .join(' ')
    .trim();

  return text ? text.slice(0, 96) : `${formatDuration(start)} - ${formatDuration(end)}`;
}

function wordIsSelected(word: TranscriptWord) {
  return props.selectionRanges.some((range) => rangeCoversWord(word, range.start, range.end));
}

function wordIsDraftSelected(word: TranscriptWord) {
  return props.draftSelection ? rangeCoversWord(word, props.draftSelection.start, props.draftSelection.end) : false;
}

function segmentIsSelected(segment: TranscriptSegment) {
  return props.selectionRanges.some((range) => rangeCoversSpan(segment.start, segment.end, range.start, range.end, 0.2));
}

function segmentIsDraftSelected(segment: TranscriptSegment) {
  return props.draftSelection ? rangeCoversSpan(segment.start, segment.end, props.draftSelection.start, props.draftSelection.end, 0.2) : false;
}

function rangeCoversWord(word: TranscriptWord, start: number, end: number) {
  return rangeCoversSpan(word.start, word.end, start, end, 0.5);
}

function rangeCoversSpan(spanStart: number, spanEnd: number, rangeStart: number, rangeEnd: number, minimumCoverage: number) {
  if (!rangesOverlap(spanStart, spanEnd, rangeStart, rangeEnd)) {
    return false;
  }

  const duration = Math.max(0.001, spanEnd - spanStart);
  const overlap = Math.max(0, Math.min(spanEnd, rangeEnd) - Math.max(spanStart, rangeStart));
  const midpoint = spanStart + duration / 2;

  return overlap / duration >= minimumCoverage || (midpoint >= rangeStart && midpoint <= rangeEnd);
}

function rangesOverlap(startA: number, endA: number, startB: number, endB: number) {
  return startA < endB && endA > startB;
}

onBeforeUnmount(() => {
  resetWordHighlight();
});
</script>

<template>
  <aside class="panel transcript-panel">
    <div v-if="asset" class="transcription-content">
      <div v-if="asset.kind === 'image'" class="inspector-empty">
        <p>Transcript workflows support video and audio assets.</p>
      </div>

      <div v-else-if="!transcript" class="empty-state">
        <p>No transcript exists for the selected asset.</p>
        <button class="secondary-action compact" type="button" @click="emit('requestTranscription')">
          <FileText :size="14" />
          <span>Open Transcription</span>
        </button>
      </div>

      <div v-else-if="transcript.status !== 'completed'" class="empty-state">
        <p>The selected transcript is {{ transcript.status }}.</p>
        <button class="secondary-action compact" type="button" @click="emit('requestTranscription')">
          <FileText :size="14" />
          <span>Open Transcription</span>
        </button>
      </div>

      <template v-else>
        <section class="property-section transcript-edit transcript-edit-primary">
          <div class="section-title">
            <h3>Manual edit</h3>
            <span class="selection-count">{{ selectionRanges.length }} ranges · {{ formatDuration(selectedDuration) }}</span>
          </div>

          <div class="transcript-edit-actions">
            <button
              class="secondary-action compact"
              type="button"
              :class="{ active: preEditPreviewActive }"
              :disabled="selectionRanges.length === 0"
              @click="emit('previewEdit', !preEditPreviewActive)"
            >
              <EyeOff v-if="preEditPreviewActive" :size="14" />
              <Eye v-else :size="14" />
              <span>{{ preEditPreviewActive ? 'Stop preview' : 'Preview' }}</span>
            </button>
            <button
              class="primary-action export-start"
              type="button"
              :disabled="selectionRanges.length === 0"
              @click="emit('applyEdit')"
            >
              <Check :size="14" />
              <span>Apply</span>
            </button>
            <button
              class="secondary-action compact"
              type="button"
              :class="{ active: showAiEditBody }"
              @click="toggleAiEditControls"
            >
              <Sparkles :size="14" />
              <span>{{ showAiEditBody ? 'Hide AI' : 'Use AI' }}</span>
            </button>
            <button class="icon-button danger" type="button" title="Clear highlights" :disabled="selectionRanges.length === 0" @click="emit('clearSelections')">
              <Trash2 :size="15" />
            </button>
          </div>

          <div v-if="sortedSelectionRanges.length > 0" class="transcript-selection-list">
            <div v-for="range in sortedSelectionRanges" :key="range.id" class="transcript-selection-item">
              <button class="selection-jump" type="button" @click="emit('seek', { assetId: range.sourceAssetId, sourceTime: range.start })">
                <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
                <strong>{{ selectionLabel(range) }}</strong>
              </button>
              <button class="icon-button small danger" type="button" title="Remove highlight" @click="emit('removeSelection', range.id)">
                <X :size="13" />
              </button>
            </div>
          </div>
        </section>

        <section v-if="showAiEditBody" class="property-section ai-edit-controls">
          <div class="section-title">
            <h3>AI assist</h3>
            <span class="selection-count">{{ aiEditProposal ? `${aiEditProposal.ranges.length} ranges` : 'Chat Completions' }}</span>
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
              rows="4"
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
            <div class="section-title">
              <h3>Advanced settings</h3>
            </div>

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

          <p class="transcription-disclosure">
            Chat Completions request from this browser. Keys stay session-only unless you save them to the local vault.
          </p>

          <div class="ai-edit-actions">
            <button class="primary-action export-start" type="button" :disabled="!canStartAiEdit" @click="emit('startAiEdit')">
              <Loader2 v-if="isAiEditing" class="spin" :size="15" />
              <Sparkles v-else :size="15" />
              <span>{{ isAiEditing ? 'Planning' : 'Generate' }}</span>
            </button>
            <button v-if="isAiEditing" class="icon-button danger" type="button" title="Cancel AI edit" @click="emit('cancelAiEdit')">
              <Square :size="16" />
            </button>
            <button
              class="secondary-action compact"
              type="button"
              :disabled="!aiEditProposal || isAiEditing"
              @click="emit('useAiEditProposal')"
            >
              <Check :size="14" />
              <span>Use proposal</span>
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

          <div v-if="aiEditProposal" class="ai-edit-proposal">
            <div class="ai-edit-summary">
              <strong>{{ aiEditProposal.proposal.title }}</strong>
              <span>{{ formatDuration(aiEditProposalDuration) }} · {{ aiEditProposal.proposal.summary }}</span>
            </div>

            <div class="transcript-selection-list">
              <button
                v-for="range in aiEditProposal.ranges"
                :key="`${range.start}:${range.end}:${range.label}`"
                class="selection-jump ai-edit-range"
                type="button"
                @click="emit('seek', { assetId: transcript.sourceAssetId, sourceTime: range.start })"
              >
                <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
                <strong>{{ range.label }}</strong>
              </button>
            </div>

            <div v-if="aiEditProposal.warnings.length > 0" class="ai-edit-warnings">
              <span v-for="warning in aiEditProposal.warnings" :key="warning">{{ warning }}</span>
            </div>
          </div>
        </section>

        <section class="property-section transcript-results">
          <div class="section-title">
            <h3>Transcript</h3>
            <div class="caption-download-actions">
              <button class="secondary-action compact" type="button" title="Download VTT captions" @click="emit('downloadCaptions', 'vtt')">
                <Download :size="13" />
                <span>VTT</span>
              </button>
              <button class="secondary-action compact" type="button" title="Download SRT captions" @click="emit('downloadCaptions', 'srt')">
                <Download :size="13" />
                <span>SRT</span>
              </button>
              <button
                class="secondary-action compact"
                type="button"
                :disabled="!canDownloadProviderJson"
                :title="canDownloadProviderJson ? 'Download provider JSON' : 'Provider JSON unavailable'"
                @click="emit('downloadCaptions', 'json')"
              >
                <Download :size="13" />
                <span>JSON</span>
              </button>
            </div>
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
            <article
              v-for="segment in visibleSegments"
              :key="segment.id"
              class="transcript-segment"
              :class="{ selected: segmentIsSelected(segment), draft: segmentIsDraftSelected(segment) }"
            >
              <div class="segment-body">
                <button class="segment-time segment-time-button" type="button" @click="emit('seek', { assetId: transcript.sourceAssetId, sourceTime: segment.start })">
                  {{ formatDuration(segment.start) }}
                </button>
                <span v-if="segment.speakerId" class="speaker-chip">{{ segment.speakerId }}</span>
                <span
                  v-if="segmentWords(segment).length === 0"
                  class="segment-text"
                  :class="{ selected: segmentIsSelected(segment), draft: segmentIsDraftSelected(segment) }"
                >
                  {{ segment.text }}
                </span>
                <span v-else class="segment-words">
                  <button
                    v-for="word in segmentWords(segment)"
                    :key="word.id"
                    class="transcript-word"
                    :class="{ selected: wordIsSelected(word), draft: wordIsDraftSelected(word) }"
                    type="button"
                    @pointerdown="beginWordHighlight($event, word)"
                    @pointerenter="extendWordHighlight(word)"
                    @click.stop.prevent
                  >
                    {{ word.text }}
                  </button>
                </span>
              </div>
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

        <section class="property-section caption-controls">
          <div class="section-title">
            <h3>Captions</h3>
            <span class="selection-count">{{ captionTrack ? 'Generated' : 'Transcript fallback' }}</span>
          </div>

          <dl class="meta-list caption-meta">
            <div>
              <dt>Track</dt>
              <dd>{{ captionTrack?.name ?? 'No generated sidecar' }}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                {{
                  captionTrack
                    ? `${captionTrack.cues.length} cues · ${captionTrack.editable ? 'Editable' : 'Non-editable'}`
                    : 'Use transcript timings for download'
                }}
              </dd>
            </div>
          </dl>

          <div class="caption-actions">
            <button class="primary-action export-start" type="button" @click="emit('generateCaptions')">
              <Captions :size="15" />
              <span>{{ captionTrack ? 'Replace captions' : 'Generate captions' }}</span>
            </button>
            <button
              v-if="captionTrack"
              class="icon-button danger"
              type="button"
              title="Remove caption track"
              @click="emit('removeCaptions', captionTrack.id)"
            >
              <Trash2 :size="16" />
            </button>
          </div>
        </section>
      </template>
    </div>

    <div v-else class="inspector-empty">
      <p>Select a media asset to use transcript workflows.</p>
    </div>
  </aside>
</template>
