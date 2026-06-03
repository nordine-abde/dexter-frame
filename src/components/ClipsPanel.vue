<script setup lang="ts">
import { computed } from 'vue';
import { Download, Eye, FileText, FolderPlus, KeyRound, Loader2, Scissors, Square, Trash2, X } from '@lucide/vue';

import type { TranscriptDocument } from '../engine';
import type { AiClipResolvedCandidate, AiClipValidatedProposal } from '../ai-clipping';
import type { ChatCompletionsProviderId, ChatCompletionsProviderPreset } from '../ai/chat-completions-presets';
import type { EditorAsset } from '../types/editor';
import { formatDuration } from '../utils/timecode';

type ExportFormat = 'webm-draft' | 'mp4-high-quality';
type ExportSizePreset = 'original' | '1080p' | '720p' | 'vertical-1080' | 'square-1080';
type ExportQuality = 'draft' | 'good' | 'high';

interface ExportSettings {
  readonly format: ExportFormat;
  readonly sizePreset: ExportSizePreset;
  readonly quality: ExportQuality;
  readonly fps: number;
  readonly bitrate: number;
}

interface ExportFormatOption {
  readonly id: ExportFormat;
  readonly label: string;
}

interface ExportSizeOption {
  readonly id: ExportSizePreset;
  readonly label: string;
}

interface ExportQualityOption {
  readonly id: ExportQuality;
  readonly label: string;
}

interface ExportFpsOption {
  readonly value: number;
  readonly label: string;
}

interface ExportBitrateOption {
  readonly value: number;
  readonly label: string;
}

interface AiClipExportResultView {
  readonly candidateId: string;
  readonly title: string;
  readonly downloadName: string;
  readonly url: string;
  readonly size: number;
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly audioIncluded: boolean;
}

interface AiClipPreviewPayload {
  readonly candidateId: string;
  readonly rangeIndex?: number;
  readonly start?: number;
  readonly end?: number;
}

interface TranscriptHighlight {
  readonly candidateId: string;
  readonly rangeIndex: number;
  readonly colorIndex: number;
  readonly start: number;
  readonly end: number;
}

interface TranscriptWordView {
  readonly id: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly highlights: readonly TranscriptHighlight[];
}

interface TranscriptSegmentView {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly speakerLabel: string | null;
  readonly words: readonly TranscriptWordView[];
}

const props = withDefaults(defineProps<{
  asset: EditorAsset | null;
  transcript: TranscriptDocument | null;
  aiEditProviderId: ChatCompletionsProviderId;
  aiEditProviderPresets: readonly ChatCompletionsProviderPreset[];
  aiEditBaseUrl: string;
  aiEditModel: string;
  aiEditApiKey: string;
  aiClipPrompt: string;
  aiEditTemperature: number;
  aiEditMaxCompletionTokens: number;
  aiEditContextWindowTokens: number | null;
  aiEditJsonMode: boolean;
  aiClipProposal: AiClipValidatedProposal | null;
  isAiClipping: boolean;
  aiClipError: string | null;
  exportSettings: ExportSettings;
  exportFormatOptions: readonly ExportFormatOption[];
  exportSizeOptions: readonly ExportSizeOption[];
  exportQualityOptions: readonly ExportQualityOption[];
  exportFpsOptions: readonly ExportFpsOption[];
  exportBitrateOptions: readonly ExportBitrateOption[];
  exportResolvedWidth: number;
  exportResolvedHeight: number;
  isExporting: boolean;
  exportProgress: number;
  exportPhase: string;
  exportError: string | null;
  exportResults: readonly AiClipExportResultView[];
  exportCandidateId: string | null;
  previewCandidateId?: string | null;
  savedProposalCount?: number;
}>(), {
  previewCandidateId: null,
  savedProposalCount: 0,
});

const emit = defineEmits<{
  'update:aiEditProviderId': [providerId: ChatCompletionsProviderId | string];
  'update:aiEditBaseUrl': [baseUrl: string];
  'update:aiEditModel': [model: string];
  'update:aiEditApiKey': [apiKey: string];
  'update:aiClipPrompt': [prompt: string];
  'update:aiEditTemperature': [temperature: number];
  'update:aiEditMaxCompletionTokens': [maxCompletionTokens: number];
  'update:aiEditContextWindowTokens': [contextWindowTokens: number | null];
  'update:aiEditJsonMode': [enabled: boolean];
  'update:exportSettings': [settings: ExportSettings];
  startAiClip: [];
  cancelAiClip: [];
  clearAiClipProposal: [];
  previewAiClipCandidate: [payload: AiClipPreviewPayload];
  createAiClipProject: [candidateId: string];
  exportAiClipCandidate: [candidateId: string];
  exportAllAiClipCandidates: [];
  cancelAiClipExport: [];
  clearAiClipExportResults: [];
  requestTranscription: [];
  openApiKeyVault: [];
  seek: [payload: { assetId: string; sourceTime: number }];
}>();

const candidateCount = computed(() => props.aiClipProposal?.clips.length ?? 0);
const canStartAiClip = computed(() =>
  Boolean(props.transcript?.status === 'completed' && props.aiEditApiKey.trim() && props.aiEditModel.trim() && props.aiClipPrompt.trim() && !props.isAiClipping),
);
const canUseCandidates = computed(() => Boolean(props.aiClipProposal && props.aiClipProposal.clips.length > 0 && !props.isAiClipping));
const selectedFormatLabel = computed(
  () => props.exportFormatOptions.find((option) => option.id === props.exportSettings.format)?.label ?? props.exportSettings.format,
);
const transcriptSegments = computed<readonly TranscriptSegmentView[]>(() => {
  const transcript = props.transcript;
  if (!transcript || transcript.status !== 'completed') {
    return [];
  }

  const speakerLabels = new Map(transcript.speakers.map((speaker) => [speaker.id, speaker.label]));
  const highlightsByWordId = new Map<string, TranscriptHighlight[]>();
  const candidates = props.aiClipProposal?.clips ?? [];

  candidates.forEach((candidate, candidateIndex) => {
    candidate.sourceRanges.forEach((range, rangeIndex) => {
      for (const word of transcript.words) {
        if (word.end <= range.start || word.start >= range.end) {
          continue;
        }

        const highlights = highlightsByWordId.get(word.id) ?? [];
        highlights.push({
          candidateId: candidate.id,
          rangeIndex,
          colorIndex: candidateIndex % 6,
          start: range.start,
          end: range.end,
        });
        highlightsByWordId.set(word.id, highlights);
      }
    });
  });

  const wordViewsById = new Map<string, TranscriptWordView>();
  const wordsBySegmentId = new Map<string, TranscriptWordView[]>();
  for (const word of transcript.words) {
    const wordView: TranscriptWordView = {
      id: word.id,
      text: word.text,
      start: word.start,
      end: word.end,
      highlights: highlightsByWordId.get(word.id) ?? [],
    };
    wordViewsById.set(word.id, wordView);

    if (word.segmentId) {
      const words = wordsBySegmentId.get(word.segmentId) ?? [];
      words.push(wordView);
      wordsBySegmentId.set(word.segmentId, words);
    }
  }

  return transcript.segments.map((segment) => ({
    id: segment.id,
    start: segment.start,
    end: segment.end,
    speakerLabel: segment.speakerId ? speakerLabels.get(segment.speakerId) ?? segment.speakerId : null,
    words: (segment.wordIds.length > 0 ? segment.wordIds.map((wordId) => wordViewsById.get(wordId)).filter((word): word is TranscriptWordView => word !== undefined) : wordsBySegmentId.get(segment.id) ?? []).sort(
      (left, right) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id),
    ),
  }));
});

function aiClipMetadata(candidate: AiClipResolvedCandidate) {
  return [candidate.platform, candidate.aspectRatio].filter(Boolean).join(' · ');
}

function previewCandidate(candidate: AiClipResolvedCandidate) {
  const firstRange = candidate.sourceRanges[0];
  emit('previewAiClipCandidate', {
    candidateId: candidate.id,
    ...(firstRange ? { rangeIndex: 0, start: firstRange.start, end: firstRange.end } : {}),
  });
}

function previewHighlight(highlight: TranscriptHighlight) {
  emit('previewAiClipCandidate', {
    candidateId: highlight.candidateId,
    rangeIndex: highlight.rangeIndex,
    start: highlight.start,
    end: highlight.end,
  });
}

function previewCandidateRange(candidate: AiClipResolvedCandidate, rangeIndex: number) {
  const range = candidate.sourceRanges[rangeIndex];
  if (!range) {
    return;
  }

  emit('previewAiClipCandidate', {
    candidateId: candidate.id,
    rangeIndex,
    start: range.start,
    end: range.end,
  });
}

function wordHighlightTitle(word: TranscriptWordView) {
  if (word.highlights.length === 0) {
    return `Seek to ${formatDuration(word.start)}`;
  }

  return word.highlights
    .map((highlight) => {
      const candidate = props.aiClipProposal?.clips.find((clip) => clip.id === highlight.candidateId);
      return `${candidate?.title ?? 'AI clip'}: ${formatDuration(highlight.start)} - ${formatDuration(highlight.end)}`;
    })
    .join('\n');
}

function wordHighlightClass(word: TranscriptWordView) {
  const colorIndex = word.highlights[0]?.colorIndex;
  return colorIndex === undefined ? null : `highlight-${colorIndex}`;
}

function handleTranscriptWordClick(word: TranscriptWordView) {
  const highlight = word.highlights[0];
  if (highlight) {
    previewHighlight(highlight);
    return;
  }

  if (props.transcript) {
    emit('seek', { assetId: props.transcript.sourceAssetId, sourceTime: word.start });
  }
}

function updateAiEditTemperature(value: string) {
  const parsed = Number(value);
  if (Number.isFinite(parsed)) {
    emit('update:aiEditTemperature', Math.min(2, Math.max(0, parsed)));
  }
}

function updateAiEditMaxCompletionTokens(value: string) {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    emit('update:aiEditMaxCompletionTokens', Math.round(parsed));
  }
}

function updateAiEditContextWindowTokens(value: string) {
  if (!value.trim()) {
    emit('update:aiEditContextWindowTokens', null);
    return;
  }

  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) {
    emit('update:aiEditContextWindowTokens', Math.round(parsed));
  }
}

function updateFormat(event: Event) {
  emit('update:exportSettings', { ...props.exportSettings, format: (event.target as HTMLSelectElement).value as ExportFormat });
}

function updateSizePreset(event: Event) {
  emit('update:exportSettings', { ...props.exportSettings, sizePreset: (event.target as HTMLSelectElement).value as ExportSizePreset });
}

function updateQuality(event: Event) {
  emit('update:exportSettings', { ...props.exportSettings, quality: (event.target as HTMLSelectElement).value as ExportQuality });
}

function updateFps(event: Event) {
  emit('update:exportSettings', { ...props.exportSettings, fps: Number((event.target as HTMLSelectElement).value) });
}

function updateBitrate(event: Event) {
  emit('update:exportSettings', { ...props.exportSettings, bitrate: Number((event.target as HTMLSelectElement).value) });
}

function formatSize(value: number) {
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}
</script>

<template>
  <aside class="panel transcription-panel clips-panel">
    <div class="panel-header">
      <h2>Clips</h2>
      <span class="selection-count">{{ candidateCount }} candidates</span>
    </div>

    <div v-if="!asset" class="empty-state">Select a video or audio asset to generate clip candidates.</div>
    <div v-else-if="asset.kind === 'image'" class="empty-state">AI clipping requires a video or audio asset.</div>
    <div v-else-if="!transcript" class="empty-state">
      <p>No transcript exists for the selected asset.</p>
      <button class="secondary-action compact" type="button" @click="emit('requestTranscription')">
        <FileText :size="14" />
        <span>Open Transcription</span>
      </button>
    </div>
    <div v-else-if="transcript.status !== 'completed'" class="empty-state">
      <p>Wait for the selected transcript to complete before generating clips.</p>
      <button class="secondary-action compact" type="button" @click="emit('requestTranscription')">
        <FileText :size="14" />
        <span>Open Transcription</span>
      </button>
    </div>

    <template v-else>
      <section class="property-section ai-clip-controls">
        <div class="section-title">
          <h3>Generate candidates</h3>
          <span class="selection-count">Chat Completions</span>
        </div>

        <label class="export-field compact">
          <span>Provider</span>
          <select
            :value="aiEditProviderId"
            :disabled="isAiClipping || isExporting"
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
            :disabled="isAiClipping || isExporting"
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
            :disabled="isAiClipping || isExporting"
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
            :disabled="isAiClipping || isExporting"
            @input="emit('update:aiEditApiKey', ($event.target as HTMLInputElement).value)"
          />
        </label>

        <button class="secondary-action compact transcription-vault-action" type="button" :disabled="isAiClipping || isExporting" @click="emit('openApiKeyVault')">
          <KeyRound :size="14" />
          <span>Vault</span>
        </button>

        <label class="export-field compact full">
          <span>Clip prompt</span>
          <textarea
            class="text-control textarea-control ai-edit-prompt"
            rows="4"
            :value="aiClipPrompt"
            :disabled="isAiClipping || isExporting"
            @input="emit('update:aiClipPrompt', ($event.target as HTMLTextAreaElement).value)"
          />
        </label>

        <label class="toggle-row transcript-toggle">
          <span>JSON mode</span>
          <input
            type="checkbox"
            :checked="aiEditJsonMode"
            :disabled="isAiClipping || isExporting"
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
              :disabled="isAiClipping || isExporting"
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
              :disabled="isAiClipping || isExporting"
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
              :disabled="isAiClipping || isExporting"
              @input="updateAiEditContextWindowTokens(($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>

        <div class="ai-edit-actions">
          <button class="primary-action export-start" type="button" :disabled="!canStartAiClip || isExporting" @click="emit('startAiClip')">
            <Loader2 v-if="isAiClipping" class="spin" :size="15" />
            <Scissors v-else :size="15" />
            <span>{{ isAiClipping ? 'Planning' : 'Generate' }}</span>
          </button>
          <button v-if="isAiClipping" class="icon-button danger" type="button" title="Cancel AI clips" @click="emit('cancelAiClip')">
            <Square :size="16" />
          </button>
          <button
            class="icon-button danger"
            type="button"
            title="Clear AI clip proposal"
            :disabled="(!aiClipProposal && !aiClipError) || isExporting"
            @click="emit('clearAiClipProposal')"
          >
            <X :size="15" />
          </button>
        </div>

        <p v-if="aiClipError" class="export-error">{{ aiClipError }}</p>
      </section>

      <section class="property-section ai-clip-export-controls">
        <div class="section-title">
          <h3>Export candidates</h3>
          <span class="selection-count">{{ selectedFormatLabel }} · {{ exportResolvedWidth }} x {{ exportResolvedHeight }}</span>
        </div>

        <div class="clip-export-settings" :class="{ 'is-disabled': isExporting }">
          <label class="export-field compact">
            <span>Format</span>
            <select :value="exportSettings.format" :disabled="isExporting" @change="updateFormat">
              <option v-for="option in exportFormatOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </label>
          <label class="export-field compact">
            <span>Dimensions</span>
            <select :value="exportSettings.sizePreset" :disabled="isExporting" @change="updateSizePreset">
              <option v-for="option in exportSizeOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </label>
          <label class="export-field compact">
            <span>Quality</span>
            <select :value="exportSettings.quality" :disabled="isExporting" @change="updateQuality">
              <option v-for="option in exportQualityOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </label>
          <label class="export-field compact">
            <span>FPS</span>
            <select :value="exportSettings.fps" :disabled="isExporting" @change="updateFps">
              <option v-for="option in exportFpsOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label class="export-field compact">
            <span>Bitrate</span>
            <select :value="exportSettings.bitrate" :disabled="isExporting" @change="updateBitrate">
              <option v-for="option in exportBitrateOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
        </div>

        <div class="ai-edit-actions">
          <button class="primary-action export-start" type="button" :disabled="!canUseCandidates || isExporting" @click="emit('exportAllAiClipCandidates')">
            <Loader2 v-if="isExporting" class="spin" :size="15" />
            <Download v-else :size="15" />
            <span>{{ isExporting ? 'Exporting' : 'Export all' }}</span>
          </button>
          <button v-if="isExporting" class="icon-button danger" type="button" title="Cancel clip export" @click="emit('cancelAiClipExport')">
            <Square :size="16" />
          </button>
          <button class="icon-button danger" type="button" title="Clear clip export results" :disabled="exportResults.length === 0 || isExporting" @click="emit('clearAiClipExportResults')">
            <Trash2 :size="15" />
          </button>
        </div>

        <div v-if="isExporting || exportProgress > 0 || exportError" class="clip-export-progress">
          <div class="progress-label">
            <span>{{ exportPhase }}</span>
            <strong>{{ Math.round(exportProgress * 100) }}%</strong>
          </div>
          <div class="linear-progress">
            <span :style="{ width: `${Math.round(exportProgress * 100)}%` }" />
          </div>
        </div>

        <p v-if="exportError" class="export-error">{{ exportError }}</p>

        <div v-if="exportResults.length > 0" class="clip-export-results">
          <a v-for="result in exportResults" :key="result.url" class="clip-export-download" :href="result.url" :download="result.downloadName">
            <Download :size="14" />
            <span>{{ result.downloadName }}</span>
            <em>{{ formatDuration(result.duration) }} · {{ formatSize(result.size) }}</em>
          </a>
        </div>
      </section>

      <section v-if="aiClipProposal" class="property-section ai-clip-results">
        <div class="section-title">
          <h3>Candidates</h3>
          <span class="selection-count">{{ candidateCount }} ready<template v-if="savedProposalCount > 0"> · {{ savedProposalCount }} saved</template></span>
        </div>

        <div class="ai-clip-proposal">
          <article
            v-for="candidate in aiClipProposal.clips"
            :key="candidate.id"
            class="ai-clip-candidate"
            :class="{ exporting: exportCandidateId === candidate.id, previewing: previewCandidateId === candidate.id }"
          >
            <div class="ai-clip-candidate-header">
              <div>
                <strong>{{ candidate.title }}</strong>
                <span>{{ formatDuration(candidate.resolvedDuration) }}<template v-if="aiClipMetadata(candidate)"> · {{ aiClipMetadata(candidate) }}</template></span>
              </div>
              <div class="clip-candidate-actions">
                <button class="secondary-action compact" type="button" :disabled="isExporting" @click="previewCandidate(candidate)">
                  <Eye :size="13" />
                  <span>Preview</span>
                </button>
                <button class="secondary-action compact" type="button" :disabled="isExporting" @click="emit('createAiClipProject', candidate.id)">
                  <FolderPlus :size="13" />
                  <span>Create project</span>
                </button>
                <button class="secondary-action compact" type="button" :disabled="isExporting" @click="emit('exportAiClipCandidate', candidate.id)">
                  <Download :size="13" />
                  <span>Export</span>
                </button>
              </div>
            </div>

            <p>{{ candidate.summary }}</p>
            <p v-if="candidate.reason" class="ai-clip-reason">{{ candidate.reason }}</p>

            <div class="transcript-selection-list">
              <button
                v-for="(range, rangeIndex) in candidate.sourceRanges"
                :key="`${candidate.id}:${range.start}:${range.end}:${range.label}`"
                class="selection-jump ai-clip-range"
                type="button"
                @click="previewCandidateRange(candidate, rangeIndex)"
              >
                <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
                <strong>{{ range.label }}</strong>
                <em v-if="range.reason">{{ range.reason }}</em>
              </button>
            </div>
          </article>

          <div v-if="aiClipProposal.warnings.length > 0" class="ai-edit-warnings">
            <span v-for="warning in aiClipProposal.warnings" :key="warning">{{ warning }}</span>
          </div>
        </div>
      </section>

      <section v-if="aiClipProposal && transcriptSegments.length > 0" class="property-section ai-clip-transcript">
        <div class="section-title">
          <h3>Transcript</h3>
          <span class="selection-count">candidate highlights</span>
        </div>

        <div class="ai-clip-transcript-list">
          <article v-for="segment in transcriptSegments" :key="segment.id" class="ai-clip-transcript-segment">
            <div class="ai-clip-transcript-meta">
              <span>{{ formatDuration(segment.start) }}</span>
              <strong v-if="segment.speakerLabel">{{ segment.speakerLabel }}</strong>
            </div>
            <div class="ai-clip-transcript-words">
              <button
                v-for="word in segment.words"
                :key="word.id"
                class="ai-clip-transcript-word"
                :class="[
                  wordHighlightClass(word),
                  { highlighted: word.highlights.length > 0, active: word.highlights.some((highlight) => highlight.candidateId === previewCandidateId) },
                ]"
                :title="wordHighlightTitle(word)"
                type="button"
                @click="handleTranscriptWordClick(word)"
              >
                {{ word.text }}
              </button>
            </div>
          </article>
        </div>
      </section>
    </template>
  </aside>
</template>
