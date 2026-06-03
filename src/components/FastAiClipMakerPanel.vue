<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  Bot,
  Check,
  Download,
  Eye,
  FileText,
  FileVideoCamera,
  FolderPlus,
  KeyRound,
  ListVideo,
  Loader2,
  Scissors,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  X,
} from '@lucide/vue';

import type { AiClipResolvedCandidate, AiClipValidatedProposal } from '../ai-clipping';
import type { ChatCompletionsProviderId, ChatCompletionsProviderPreset } from '../ai/chat-completions-presets';
import type { TranscriptDocument } from '../engine';
import type { EditorAsset } from '../types/editor';
import { formatDuration } from '../utils/timecode';

type ExportFormat = 'webm-draft' | 'mp4-high-quality';
type ExportSizePreset = 'original' | '1080p' | '720p' | 'vertical-1080' | 'square-1080';
type ExportQuality = 'draft' | 'good' | 'high';
type FastAiClipCandidateStatus = 'pending' | 'accepted' | 'deleted';
type FastAiClipMakerPanelMode = 'workspace' | 'guided-generation' | 'guided-review';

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

interface CandidateReviewView {
  readonly candidate: AiClipResolvedCandidate;
  readonly status: FastAiClipCandidateStatus;
  readonly colorIndex: number;
  readonly exportResult: AiClipExportResultView | null;
}

interface TranscriptHighlight {
  readonly candidateId: string;
  readonly candidateTitle: string;
  readonly rangeIndex: number;
  readonly colorIndex: number;
  readonly status: FastAiClipCandidateStatus;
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
  mode?: FastAiClipMakerPanelMode;
  asset: EditorAsset | null;
  transcript: TranscriptDocument | null;
  isTranscribing?: boolean;
  transcriptionProgress?: number | null;
  transcriptionPhase?: string | null;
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
  candidateStatuses?: Readonly<Record<string, FastAiClipCandidateStatus>>;
  isAiClipping: boolean;
  aiClipPhase?: string | null;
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
}>(), {
  mode: 'workspace',
  isTranscribing: false,
  transcriptionProgress: null,
  transcriptionPhase: null,
  candidateStatuses: () => ({}),
  aiClipPhase: null,
  previewCandidateId: null,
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
  requestTranscription: [];
  startAiClip: [];
  cancelAiClip: [];
  clearAiClipProposal: [];
  openApiKeyVault: [];
  previewAiClipCandidate: [payload: AiClipPreviewPayload];
  acceptAiClipCandidate: [candidateId: string];
  deleteAiClipCandidate: [candidateId: string];
  restoreAiClipCandidate: [candidateId: string];
  createAiClipProject: [candidateId: string];
  exportAiClipCandidate: [candidateId: string];
  exportAllAiClipCandidates: [];
  cancelAiClipExport: [];
  clearAiClipExportResults: [];
  seek: [payload: { assetId: string; sourceTime: number }];
}>();

const showDeletedCandidates = ref(false);

const isGuidedGenerationMode = computed(() => props.mode === 'guided-generation');
const isGuidedReviewMode = computed(() => props.mode === 'guided-review');
const isWorkspaceMode = computed(() => props.mode === 'workspace');
const showPipeline = computed(() => isWorkspaceMode.value);
const showProviderControls = computed(() => !isGuidedReviewMode.value);
const showOutputControls = computed(() => isWorkspaceMode.value);
const showReviewControls = computed(() => !isGuidedGenerationMode.value);
const showTranscriptHighlights = computed(() => isWorkspaceMode.value);
const showCreateProjectAction = computed(() => isWorkspaceMode.value);
const showReviewMaintenanceActions = computed(() => isWorkspaceMode.value);
const panelTitle = computed(() =>
  isGuidedGenerationMode.value
    ? 'Step 2: AI clip generation'
    : isGuidedReviewMode.value
      ? 'Step 3: Review and export'
      : 'Fast AI Clip Maker',
);
const allCandidates = computed(() => props.aiClipProposal?.clips ?? []);
const candidateCount = computed(() => allCandidates.value.length);
const panelBadgeLabel = computed(() =>
  isGuidedGenerationMode.value ? 'Settings' : `${candidateCount.value} clips`,
);
const reviewStats = computed(() => {
  const counts: Record<FastAiClipCandidateStatus, number> = {
    pending: 0,
    accepted: 0,
    deleted: 0,
  };

  for (const candidate of allCandidates.value) {
    counts[candidateStatus(candidate.id)] += 1;
  }

  return counts;
});
const candidateCards = computed<readonly CandidateReviewView[]>(() =>
  allCandidates.value
    .map((candidate, index) => ({
      candidate,
      status: candidateStatus(candidate.id),
      colorIndex: index % 6,
      exportResult: props.exportResults.find((result) => result.candidateId === candidate.id) ?? null,
    }))
    .filter((card) => showDeletedCandidates.value || card.status !== 'deleted'),
);
const canGenerate = computed(() =>
  Boolean(
    props.asset &&
      props.asset.kind !== 'image' &&
      (isWorkspaceMode.value || props.transcript?.status === 'completed') &&
      props.aiEditApiKey.trim() &&
      props.aiEditModel.trim() &&
      props.aiClipPrompt.trim() &&
      !props.isTranscribing &&
      !props.isAiClipping,
  ),
);
const hasAcceptedCandidates = computed(() => candidateCards.value.some((card) => card.status === 'accepted') && !props.isAiClipping);
const selectedFormatLabel = computed(
  () => props.exportFormatOptions.find((option) => option.id === props.exportSettings.format)?.label ?? props.exportSettings.format,
);
const selectedSizeLabel = computed(
  () => props.exportSizeOptions.find((option) => option.id === props.exportSettings.sizePreset)?.label ?? props.exportSettings.sizePreset,
);
const outputAspectClass = computed(() =>
  props.exportResolvedWidth === props.exportResolvedHeight
    ? 'is-square'
    : props.exportResolvedHeight > props.exportResolvedWidth
      ? 'is-vertical'
      : 'is-wide',
);
const sourceStatusTone = computed(() => {
  if (!props.asset) {
    return 'waiting';
  }

  return props.asset.kind === 'image' ? 'error' : 'ready';
});
const sourceStatusLabel = computed(() => {
  if (!props.asset) {
    return 'No source';
  }

  if (props.asset.kind === 'image') {
    return 'Unsupported';
  }

  return 'Ready';
});
const sourceStatusDetail = computed(() => {
  if (!props.asset) {
    return 'Select a video or audio asset.';
  }

  const duration = props.asset.duration > 0 ? formatDuration(props.asset.duration) : 'Unknown duration';
  return `${props.asset.name} · ${duration}`;
});
const transcriptionTone = computed(() => {
  if (props.isTranscribing) {
    return 'active';
  }

  if (!props.transcript) {
    return 'waiting';
  }

  if (props.transcript.status === 'failed') {
    return 'error';
  }

  return props.transcript.status === 'completed' ? 'ready' : 'warning';
});
const transcriptionStatusLabel = computed(() => {
  if (props.isTranscribing) {
    return 'Transcribing';
  }

  if (!props.transcript) {
    return 'Needed';
  }

  return props.transcript.status === 'completed' ? 'Ready' : props.transcript.status;
});
const transcriptionStatusDetail = computed(() => {
  if (props.isTranscribing) {
    const progress = props.transcriptionProgress === null ? null : Math.round(Math.min(1, Math.max(0, props.transcriptionProgress)) * 100);
    return [props.transcriptionPhase ?? 'Working', progress === null ? null : `${progress}%`].filter(Boolean).join(' · ');
  }

  if (!props.transcript) {
    return 'Transcript required before generation.';
  }

  if (props.transcript.status === 'completed') {
    return `${props.transcript.words.length} words · ${props.transcript.segments.length} segments`;
  }

  return props.transcript.warnings[0]?.message ?? 'Open transcription to finish setup.';
});
const generationTone = computed(() => {
  if (props.isAiClipping) {
    return 'active';
  }

  if (props.aiClipError) {
    return 'error';
  }

  return candidateCount.value > 0 ? 'ready' : 'waiting';
});
const generationStatusLabel = computed(() => {
  if (props.isAiClipping) {
    return 'Generating';
  }

  if (props.aiClipError) {
    return 'Stopped';
  }

  return candidateCount.value > 0 ? 'Ready for review' : 'Ready';
});
const generationStatusDetail = computed(() => {
  if (props.isAiClipping) {
    return props.aiClipPhase ?? 'Generating candidates';
  }

  if (props.aiClipError) {
    return props.aiClipError;
  }

  return candidateCount.value > 0 ? `${candidateCount.value} candidates generated` : 'Configure the LLM and generate clips.';
});
const transcriptSegments = computed<readonly TranscriptSegmentView[]>(() => {
  const transcript = props.transcript;
  if (!transcript || transcript.status !== 'completed') {
    return [];
  }

  const speakerLabels = new Map(transcript.speakers.map((speaker) => [speaker.id, speaker.label]));
  const highlightsByWordId = new Map<string, TranscriptHighlight[]>();

  candidateCards.value.forEach((card) => {
    card.candidate.sourceRanges.forEach((range, rangeIndex) => {
      for (const word of transcript.words) {
        if (word.end <= range.start || word.start >= range.end) {
          continue;
        }

        const highlights = highlightsByWordId.get(word.id) ?? [];
        highlights.push({
          candidateId: card.candidate.id,
          candidateTitle: card.candidate.title,
          rangeIndex,
          colorIndex: card.colorIndex,
          status: card.status,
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

  return transcript.segments
    .map((segment) => {
      const words = (
        segment.wordIds.length > 0
          ? segment.wordIds.map((wordId) => wordViewsById.get(wordId)).filter((word): word is TranscriptWordView => word !== undefined)
          : wordsBySegmentId.get(segment.id) ?? []
      ).sort((left, right) => left.start - right.start || left.end - right.end || left.id.localeCompare(right.id));

      return {
        id: segment.id,
        start: segment.start,
        end: segment.end,
        speakerLabel: segment.speakerId ? speakerLabels.get(segment.speakerId) ?? segment.speakerId : null,
        words,
      };
    })
    .filter((segment) => segment.words.some((word) => word.highlights.length > 0));
});

function candidateStatus(candidateId: string): FastAiClipCandidateStatus {
  return props.candidateStatuses[candidateId] ?? 'pending';
}

function candidateMetadata(candidate: AiClipResolvedCandidate) {
  return [candidate.platform, candidate.aspectRatio].filter(Boolean).join(' · ');
}

function previewCandidate(candidate: AiClipResolvedCandidate) {
  const firstRange = candidate.sourceRanges[0];
  emit('previewAiClipCandidate', {
    candidateId: candidate.id,
    ...(firstRange ? { rangeIndex: 0, start: firstRange.start, end: firstRange.end } : {}),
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

function previewHighlight(highlight: TranscriptHighlight) {
  emit('previewAiClipCandidate', {
    candidateId: highlight.candidateId,
    rangeIndex: highlight.rangeIndex,
    start: highlight.start,
    end: highlight.end,
  });
}

function wordHighlightTitle(word: TranscriptWordView) {
  if (word.highlights.length === 0) {
    return `Seek to ${formatDuration(word.start)}`;
  }

  return word.highlights
    .map((highlight) => `${highlight.candidateTitle}: ${formatDuration(highlight.start)} - ${formatDuration(highlight.end)}`)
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
  <aside class="panel transcription-panel fast-ai-clip-panel">
    <div class="panel-header">
      <h2>{{ panelTitle }}</h2>
      <span class="selection-count">{{ panelBadgeLabel }}</span>
    </div>

    <section v-if="showPipeline" class="property-section fast-clip-pipeline" aria-label="Fast clip pipeline">
      <div class="fast-clip-step" :class="sourceStatusTone">
        <FileVideoCamera :size="16" />
        <div>
          <span>Source video</span>
          <strong>{{ sourceStatusLabel }}</strong>
          <small>{{ sourceStatusDetail }}</small>
        </div>
      </div>

      <div class="fast-clip-step" :class="transcriptionTone">
        <FileText :size="16" />
        <div>
          <span>Transcript</span>
          <strong>{{ transcriptionStatusLabel }}</strong>
          <small>{{ transcriptionStatusDetail }}</small>
        </div>
        <button v-if="isWorkspaceMode" class="secondary-action compact" type="button" :disabled="isTranscribing" @click="emit('requestTranscription')">
          <Loader2 v-if="isTranscribing" class="spin" :size="13" />
          <FileText v-else :size="13" />
          <span>{{ transcript ? 'Open' : 'Set up' }}</span>
        </button>
      </div>

      <div v-if="isGuidedGenerationMode" class="fast-clip-step" :class="generationTone">
        <Scissors :size="16" />
        <div>
          <span>Clip generation</span>
          <strong>{{ generationStatusLabel }}</strong>
          <small>{{ generationStatusDetail }}</small>
        </div>
      </div>
    </section>

    <section v-if="showProviderControls" class="property-section fast-clip-provider">
      <div class="section-title">
        <h3>LLM settings</h3>
        <Bot :size="14" />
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
        <span>Prompt</span>
        <textarea
          class="text-control textarea-control ai-edit-prompt"
          rows="4"
          :value="aiClipPrompt"
          :disabled="isAiClipping || isExporting"
          @input="emit('update:aiClipPrompt', ($event.target as HTMLTextAreaElement).value)"
        />
      </label>

      <details class="fast-clip-advanced" :open="isWorkspaceMode">
        <summary class="section-title">
          <h3>Advanced settings</h3>
          <SlidersHorizontal :size="14" />
        </summary>

        <label class="toggle-row transcript-toggle">
          <span>JSON mode</span>
          <input
            type="checkbox"
            :checked="aiEditJsonMode"
            :disabled="isAiClipping || isExporting"
            @change="emit('update:aiEditJsonMode', ($event.target as HTMLInputElement).checked)"
          />
        </label>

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
      </details>

      <div class="ai-edit-actions">
        <button class="primary-action export-start" type="button" :disabled="!canGenerate || isExporting" @click="emit('startAiClip')">
          <Loader2 v-if="isAiClipping" class="spin" :size="15" />
          <Scissors v-else :size="15" />
          <span>{{ isAiClipping ? 'Generating' : 'Generate clips' }}</span>
        </button>
        <button v-if="isAiClipping" class="icon-button danger" type="button" title="Cancel generation" @click="emit('cancelAiClip')">
          <Square :size="16" />
        </button>
        <button v-if="isWorkspaceMode" class="icon-button danger" type="button" title="Clear candidates" :disabled="(!aiClipProposal && !aiClipError) || isExporting" @click="emit('clearAiClipProposal')">
          <X :size="15" />
        </button>
      </div>

      <p v-if="aiClipError" class="export-error">{{ aiClipError }}</p>
    </section>

    <section v-if="showOutputControls" class="property-section fast-clip-output">
      <div class="section-title">
        <h3>Vertical output</h3>
        <span class="selection-count">{{ selectedFormatLabel }} · {{ exportResolvedWidth }} x {{ exportResolvedHeight }}</span>
      </div>

      <div class="fast-clip-output-grid">
        <div class="fast-clip-output-preview" :class="outputAspectClass" aria-hidden="true">
          <span>{{ exportResolvedWidth }} x {{ exportResolvedHeight }}</span>
        </div>

        <div class="fast-clip-output-settings" :class="{ 'is-disabled': isExporting }">
          <label class="export-field compact">
            <span>Format</span>
            <select :value="exportSettings.format" :disabled="isExporting" @change="updateFormat">
              <option v-for="option in exportFormatOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </label>
          <label class="export-field compact">
            <span>Size</span>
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
      </div>

      <div class="fast-clip-output-meta">
        <span>{{ selectedSizeLabel }}</span>
        <strong>{{ reviewStats.accepted }} accepted</strong>
      </div>
    </section>

    <section v-if="showReviewControls" class="property-section fast-clip-review">
      <div class="section-title">
        <h3>Review queue</h3>
        <span class="selection-count">{{ reviewStats.pending }} pending · {{ reviewStats.deleted }} deleted</span>
      </div>

      <div class="fast-clip-review-actions">
        <button class="secondary-action compact" type="button" :disabled="!hasAcceptedCandidates || isExporting" @click="emit('exportAllAiClipCandidates')">
          <Loader2 v-if="isExporting" class="spin" :size="14" />
          <Download v-else :size="14" />
          <span>{{ isExporting ? 'Exporting' : 'Export accepted' }}</span>
        </button>
        <button v-if="isExporting" class="icon-button danger" type="button" title="Cancel export" @click="emit('cancelAiClipExport')">
          <Square :size="16" />
        </button>
        <button
          v-if="showReviewMaintenanceActions"
          class="icon-button danger"
          type="button"
          title="Clear export results"
          :disabled="exportResults.length === 0 || isExporting"
          @click="emit('clearAiClipExportResults')"
        >
          <Trash2 :size="15" />
        </button>
        <label v-if="showReviewMaintenanceActions" class="fast-clip-show-deleted">
          <input v-model="showDeletedCandidates" type="checkbox" />
          <span>Deleted</span>
        </label>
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

      <div v-if="candidateCards.length === 0" class="empty-state fast-clip-empty">
        <ListVideo :size="18" />
        <p>No candidates ready for review.</p>
      </div>

      <div v-else class="fast-clip-candidate-list">
        <article
          v-for="card in candidateCards"
          :key="card.candidate.id"
          class="fast-clip-candidate"
          :class="[
            card.status,
            `highlight-${card.colorIndex}`,
            { previewing: previewCandidateId === card.candidate.id, exporting: exportCandidateId === card.candidate.id },
          ]"
        >
          <div class="fast-clip-candidate-header">
            <div>
              <span class="fast-clip-status" :class="card.status">{{ card.status }}</span>
              <strong>{{ card.candidate.title }}</strong>
              <small>{{ formatDuration(card.candidate.resolvedDuration) }}<template v-if="candidateMetadata(card.candidate)"> · {{ candidateMetadata(card.candidate) }}</template></small>
            </div>

            <div class="clip-candidate-actions">
              <button class="secondary-action compact" type="button" :disabled="card.status === 'deleted' || isExporting" @click="previewCandidate(card.candidate)">
                <Eye :size="13" />
                <span>Preview</span>
              </button>
              <button
                v-if="card.status !== 'accepted'"
                class="secondary-action compact"
                type="button"
                :disabled="card.status === 'deleted' || isExporting"
                @click="emit('acceptAiClipCandidate', card.candidate.id)"
              >
                <Check :size="13" />
                <span>Accept</span>
              </button>
              <button
                v-if="showCreateProjectAction"
                class="secondary-action compact"
                type="button"
                :disabled="card.status !== 'accepted' || isExporting"
                @click="emit('createAiClipProject', card.candidate.id)"
              >
                <FolderPlus :size="13" />
                <span>Create project</span>
              </button>
              <button
                class="secondary-action compact"
                type="button"
                :disabled="card.status !== 'accepted' || isExporting"
                @click="emit('exportAiClipCandidate', card.candidate.id)"
              >
                <Download :size="13" />
                <span>Export</span>
              </button>
              <button
                v-if="card.status !== 'deleted'"
                class="icon-button danger small"
                type="button"
                title="Delete candidate"
                :disabled="isExporting"
                @click="emit('deleteAiClipCandidate', card.candidate.id)"
              >
                <Trash2 :size="14" />
              </button>
              <button v-else-if="showReviewMaintenanceActions" class="secondary-action compact" type="button" :disabled="isExporting" @click="emit('restoreAiClipCandidate', card.candidate.id)">
                <Undo2 :size="13" />
                <span>Restore</span>
              </button>
            </div>
          </div>

          <p>{{ card.candidate.summary }}</p>
          <p v-if="card.candidate.reason" class="fast-clip-reason">{{ card.candidate.reason }}</p>

          <div class="transcript-selection-list">
            <button
              v-for="(range, rangeIndex) in card.candidate.sourceRanges"
              :key="`${card.candidate.id}:${range.start}:${range.end}:${range.label}`"
              class="selection-jump fast-clip-range"
              type="button"
              :disabled="card.status === 'deleted'"
              @click="previewCandidateRange(card.candidate, rangeIndex)"
            >
              <span>{{ formatDuration(range.start) }} - {{ formatDuration(range.end) }}</span>
              <strong>{{ range.label }}</strong>
              <em v-if="range.reason">{{ range.reason }}</em>
            </button>
          </div>

          <a v-if="card.exportResult" class="fast-clip-export-result" :href="card.exportResult.url" :download="card.exportResult.downloadName">
            <Download :size="14" />
            <span>{{ card.exportResult.downloadName }}</span>
            <em>{{ formatDuration(card.exportResult.duration) }} · {{ formatSize(card.exportResult.size) }}</em>
          </a>
        </article>
      </div>

      <div v-if="aiClipProposal && aiClipProposal.warnings.length > 0" class="ai-edit-warnings fast-clip-warnings">
        <span v-for="warning in aiClipProposal.warnings" :key="warning">{{ warning }}</span>
      </div>
    </section>

    <section v-if="showTranscriptHighlights && transcriptSegments.length > 0" class="property-section fast-clip-transcript">
      <div class="section-title">
        <h3>Transcript review</h3>
        <span class="selection-count">candidate highlights</span>
      </div>

      <div class="fast-clip-transcript-list">
        <article v-for="segment in transcriptSegments" :key="segment.id" class="fast-clip-transcript-segment">
          <div class="fast-clip-transcript-meta">
            <span>{{ formatDuration(segment.start) }}</span>
            <strong v-if="segment.speakerLabel">{{ segment.speakerLabel }}</strong>
          </div>
          <div class="fast-clip-transcript-words">
            <button
              v-for="word in segment.words"
              :key="word.id"
              class="fast-clip-transcript-word"
              :class="[
                wordHighlightClass(word),
                {
                  highlighted: word.highlights.length > 0,
                  accepted: word.highlights.some((highlight) => highlight.status === 'accepted'),
                  deleted: word.highlights.some((highlight) => highlight.status === 'deleted'),
                  active: word.highlights.some((highlight) => highlight.candidateId === previewCandidateId),
                },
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
  </aside>
</template>
