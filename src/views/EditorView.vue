<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, ref, watch, type CSSProperties } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  ExternalLink,
  FileAudio2,
  FileText,
  Film,
  ImageIcon,
  KeyRound,
  Loader2,
  Save,
  Square,
  Upload,
} from '@lucide/vue';

import ExportDialog from '../components/ExportDialog.vue';
import ApiKeyVaultDialog from '../components/ApiKeyVaultDialog.vue';
import ClipsPanel from '../components/ClipsPanel.vue';
import FastAiClipMakerPanel from '../components/FastAiClipMakerPanel.vue';
import FastAiEditorPanel from '../components/FastAiEditorPanel.vue';
import InspectorPanel from '../components/InspectorPanel.vue';
import MediaPool from '../components/MediaPool.vue';
import PreviewMonitor from '../components/PreviewMonitor.vue';
import StatusBar from '../components/StatusBar.vue';
import TimelinePanel from '../components/TimelinePanel.vue';
import TopAppBar from '../components/TopAppBar.vue';
import TranscriptPanel from '../components/TranscriptPanel.vue';
import TranscriptionPanel from '../components/TranscriptionPanel.vue';
import WorkspacePanel from '../components/WorkspacePanel.vue';
import {
  AiEditingError,
  createChatCompletionsAiEditProposal,
  DEFAULT_AI_EDITING_SYSTEM_PROMPT,
  type AiEditValidatedProposal,
} from '../ai-editing';
import {
  AiClippingError,
  buildAiClipExportProject,
  createChatCompletionsAiClipProposal,
  DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
  type AiClipChunkingOptions,
  type AiClipCompletionSettings,
  type AiClipPreflightResult,
  type AiClipResolvedCandidate,
  type AiClipValidatedProposal,
} from '../ai-clipping';
import {
  preflightAiClipProposalOffMainThread,
  preflightAiEditProposalOffMainThread,
} from '../ai/preflight-worker-client';
import {
  createAiUsageEstimateView,
  type AiUsageEstimateView,
} from '../ai/usage-estimate';
import {
  DEFAULT_CHAT_COMPLETIONS_PROVIDER_ID,
  findChatCompletionsModelPreset,
  getChatCompletionsProviderPreset,
  listChatCompletionsProviderPresets,
  type ChatCompletionsModelPreset,
  type ChatCompletionsProviderId,
} from '../ai/chat-completions-presets';
import {
  serializeCaptionTrackToSrt,
  serializeCaptionTrackToWebVtt,
  serializeTranscriptDocumentToSrt,
  serializeTranscriptDocumentToWebVtt,
} from '../captions';
import {
  type CaptionTrack,
  computeTimelineDuration,
  createDefaultEditorProject,
  type CaptionTrackId,
  DEFAULT_AUDIO_PRIMARY_TRACK_ID,
  DEFAULT_VIDEO_OVERLAY_TRACK_ID,
  DEFAULT_VIDEO_PRIMARY_TRACK_ID,
  EditorEngine,
  type EditorProject,
  type EditorOperationName,
  type EditorSnapshot,
  findActiveClips,
  type MediaAsset,
  type ProjectId,
  type ProjectWorkspaceType,
  type TimelineClip,
  type TimelineTrack,
  type TranscriptSelectionRange,
} from '../engine';
import type { ProjectExporter, ProjectExportProgress } from '../export/types';
import { webCodecsMp4Exporter } from '../export/webcodecs-mp4-exporter';
import { webCodecsWebMExporter } from '../export/webcodecs-webm-exporter';
import {
  FAST_MODE_DEFAULT_VERTICAL_OUTPUT_HEIGHT,
  FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH,
  FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY,
  FAST_MODE_RUNS_METADATA_KEY,
  createFastModeCandidateRecord,
  createFastModeRunRecord,
  getActiveFastModeRunId,
  getFastModeRuns,
  replaceFastModeRuns,
  setActiveFastModeRunId,
  updateFastModeCandidateReviewState,
  upsertFastModeRun,
  type FastModeCandidateRecord,
  type FastModeCandidateReviewState,
  type FastModeOutputRequest,
  type FastModeRunRecord,
} from '../fast-modes';
import { computeMediaHashOffMainThread } from '../media';
import { generateProjectCoverDataUrl } from '../media/project-cover';
import { TimelineAudioPlayback } from '../playback/timeline-audio';
import {
  getSharedApiKeyVaultSession,
  type ApiKeyVaultCredentialId,
  type ApiKeyVaultCredentialMetadata,
  type ApiKeyVaultCredentialTarget,
} from '../security/key-vault';
import {
  loadProjectFromBrowser,
  saveProjectToBrowser,
} from '../storage/project-store';
import {
  TranscriptionError,
  cloneCachedTranscriptOffMain,
  createTimelineCaptionCuesOffMain,
  getTranscriptionProvider,
  listTranscriptCacheCandidates,
  parseTranscriptImportFileOffMain,
  prepareTranscriptionAudioUpload,
  saveTranscriptToCache,
  transcribeWithProviderOffMain,
  transcriptionProviderIds,
  type TranscriptDocument,
  type TranscriptMetadataValue,
  type TranscriptionProgress,
  type TranscriptionProviderCapabilities,
  type TranscriptionProviderId,
} from '../transcription';
import type {
  EditorAsset,
  EditorCaptionTrack,
  EditorClip,
  EditorTrack,
  PreviewCaption,
  TimelineSourceHighlight,
  TransformState,
} from '../types/editor';
import { formatBytes, formatDuration, formatTimecode, framesToSeconds, secondsToFrames } from '../utils/timecode';
import {
  createWorkspaceLayoutForPreset,
  WORKSPACE_PRESETS,
  WORKSPACE_SECTIONS,
  workspacePresetFromMetadata,
  type WorkspacePanelState,
  type WorkspacePresetId,
  type WorkspaceSectionId,
} from '../workspace/layout';

const FPS = 30;
const MIN_INTERACTIVE_CLIP_SECONDS = 0.5;
const PREVIEW_BOUNDARY_BRIDGE_SECONDS = 1 / FPS;
const VIDEO_OVERLAY_TRACK_ID = DEFAULT_VIDEO_OVERLAY_TRACK_ID;
const VIDEO_PRIMARY_TRACK_ID = DEFAULT_VIDEO_PRIMARY_TRACK_ID;
const AUDIO_PRIMARY_TRACK_ID = DEFAULT_AUDIO_PRIMARY_TRACK_ID;
const TRANSCRIPTION_AUDIO_PREPARATION_PROGRESS_END = 0.2;
const OPENAI_WHISPER_WAV_CHUNK_TARGET_BYTES = 24_000_000;
const OPENAI_WHISPER_WAV_CHUNK_OVERLAP_SECONDS = 1;
const AI_EDIT_DEFAULT_TEMPERATURE = 0.2;
const AI_EDIT_DEFAULT_MAX_COMPLETION_TOKENS = 4000;
const AI_EDIT_MAX_COMPLETION_TOKENS_LIMIT = 128_000;
const AI_EDIT_CONTEXT_WINDOW_TOKENS_LIMIT = 2_000_000;
const AI_EDIT_METADATA_VERSION = 1;
const AI_EDIT_METADATA_PROPOSALS_KEY = 'aiEditProposals';
const AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY = 'activeAiEditProposalId';
const AI_CLIP_METADATA_VERSION = 1;
const AI_CLIP_METADATA_PROPOSALS_KEY = 'aiClipProposals';
const AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY = 'activeAiClipProposalId';
const AI_LLM_SESSION_STORAGE_KEY = 'dexter-frame:llm-session:v1';
const API_KEY_VAULT_AUTOSAVE_DELAY_MS = 700;
const AI_USAGE_ESTIMATE_DEBOUNCE_MS = 400;

const route = useRoute();
const router = useRouter();
const isGuidedFastAiClipMaker = computed(() => route.name === 'fast-ai-clip-maker' || route.name === 'fast-ai-clip-maker-new');
const isGuidedFastAiEditor = computed(() => route.name === 'fast-ai-editor' || route.name === 'fast-ai-editor-new');
const isGuidedFastMode = computed(() => isGuidedFastAiClipMaker.value || isGuidedFastAiEditor.value);

type ExportFormat = 'webm-draft' | 'mp4-high-quality';
type ExportSizePreset = 'original' | '1080p' | '720p' | 'vertical-1080' | 'square-1080';
type ExportQuality = 'draft' | 'good' | 'high';
type CaptionDownloadFormat = 'vtt' | 'srt' | 'json';

interface WorkspaceLayoutRow {
  readonly key: string;
  readonly sections: readonly WorkspacePanelState[];
  readonly timeline: boolean;
}

interface TranscriptSelectionDraft {
  readonly transcriptId: string;
  readonly assetId: string;
  readonly start: number;
  readonly end: number;
  readonly label: string;
}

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
  readonly title: string;
  readonly kicker: string;
  readonly extension: string;
  readonly mimeType?: string;
  readonly exporter: ProjectExporter;
}

interface ExportSizeOption {
  readonly id: ExportSizePreset;
  readonly label: string;
  readonly width?: number;
  readonly height?: number;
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

interface SavedAiClipProposalRecord {
  readonly id: string;
  readonly version: number;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly prompt: string;
  readonly providerId?: ChatCompletionsProviderId | string;
  readonly model: string;
  readonly baseUrl: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode: boolean;
  readonly createdAt: string;
  readonly proposal: AiClipValidatedProposal;
}

interface SavedAiEditProposalRecord {
  readonly id: string;
  readonly version: number;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly prompt: string;
  readonly providerId: ChatCompletionsProviderId | string;
  readonly model: string;
  readonly baseUrl: string;
  readonly temperature: number;
  readonly maxCompletionTokens: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode: boolean;
  readonly createdAt: string;
  readonly proposal: AiEditValidatedProposal;
}

interface TranscriptReuseCandidateView {
  readonly transcriptId: string;
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly createdAtLabel: string;
  readonly wordCount: number;
  readonly segmentCount: number;
}

type TranscriptReuseChoice = TranscriptDocument | 'transcribe' | null;
type TranscriptReusePromptMode = 'import' | 'transcription';
type AiClipChunkingDecision = 'cancel' | 'without-dedup' | 'with-dedup';
type AiClipChunkingConfirmationFlow = 'ai-clip' | 'fast-ai-clip-maker';
type AiClipChunkingResolution = AiClipChunkingAcceptedResolution | AiClipChunkingBlockedResolution | null;

interface AiClipChunkingAcceptedResolution {
  readonly chunking: AiClipChunkingOptions;
  readonly preflight: AiClipPreflightResult;
}

interface AiClipChunkingConfirmationState {
  readonly flow: AiClipChunkingConfirmationFlow;
  readonly preflight: AiClipPreflightResult;
  readonly dedupPreflight: AiClipPreflightResult | null;
}

interface AiClipChunkingBlockedResolution {
  readonly blocked: true;
  readonly error: string;
}

interface ApiKeyVaultContext {
  readonly kind: 'transcription' | 'llm';
}

interface AiLlmSessionSettings {
  readonly providerId?: string;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly apiKeys?: Record<string, string>;
  readonly prompt?: string;
  readonly clipPrompt?: string;
  readonly temperature?: number;
  readonly maxCompletionTokens?: number;
  readonly contextWindowTokens?: number | null;
  readonly jsonMode?: boolean;
}

interface StartTranscriptionOptions {
  readonly signal?: AbortSignal;
}

interface FastAiClipMakerGenerateRequest {
  readonly prompt?: string;
  readonly output?: FastModeOutputRequest;
  readonly initialReviewState?: FastModeCandidateReviewState;
}

interface FastAiClipMakerCandidateReviewPayload {
  readonly runId?: string;
  readonly candidateId: string;
  readonly reviewState: FastModeCandidateReviewState;
}

interface FastAiClipMakerCandidateRequest {
  readonly runId?: string;
  readonly candidateId: string;
}

interface FastAiClipMakerExportRequest {
  readonly runId?: string;
  readonly candidateId?: string;
  readonly acceptedOnly?: boolean;
}

type GuidedFastAiClipMakerStepId = 'transcription' | 'generation' | 'review';
type GuidedFastAiEditorStepId = 'transcription' | 'edit' | 'review';

interface GuidedFastAiClipMakerStepView {
  readonly id: GuidedFastAiClipMakerStepId;
  readonly label: string;
  readonly summary: string;
  readonly available: boolean;
  readonly complete: boolean;
}

interface GuidedFastAiEditorStepView {
  readonly id: GuidedFastAiEditorStepId;
  readonly label: string;
  readonly summary: string;
  readonly available: boolean;
  readonly complete: boolean;
}

const EXPORT_FORMAT_OPTIONS: readonly ExportFormatOption[] = [
  {
    id: 'webm-draft',
    label: webCodecsWebMExporter.label,
    title: 'Export WebM Draft',
    kicker: 'Fast Draft Export',
    extension: webCodecsWebMExporter.extension,
    exporter: webCodecsWebMExporter,
  },
  {
    id: 'mp4-high-quality',
    label: webCodecsMp4Exporter.label,
    title: 'Export MP4',
    kicker: 'High Quality Export',
    extension: webCodecsMp4Exporter.extension,
    exporter: webCodecsMp4Exporter,
  },
];
const EXPORT_SIZE_OPTIONS: readonly ExportSizeOption[] = [
  { id: 'original', label: 'Use timeline size' },
  { id: '1080p', label: '1920 x 1080', width: 1920, height: 1080 },
  { id: '720p', label: '1280 x 720', width: 1280, height: 720 },
  { id: 'vertical-1080', label: '1080 x 1920', width: 1080, height: 1920 },
  { id: 'square-1080', label: '1080 x 1080', width: 1080, height: 1080 },
];
const EXPORT_QUALITY_OPTIONS: readonly ExportQualityOption[] = [
  { id: 'draft', label: 'Draft' },
  { id: 'good', label: 'Good' },
  { id: 'high', label: 'High' },
];
const EXPORT_FPS_OPTIONS: readonly ExportFpsOption[] = [
  { value: 24, label: '24 fps' },
  { value: 30, label: '30 fps' },
  { value: 60, label: '60 fps' },
];
const EXPORT_BITRATE_OPTIONS: readonly ExportBitrateOption[] = [
  { value: 4_000_000, label: '4 Mbps' },
  { value: 8_000_000, label: '8 Mbps' },
  { value: 16_000_000, label: '16 Mbps' },
];
const CHAT_COMPLETIONS_PROVIDER_OPTIONS = listChatCompletionsProviderPresets();
const LEGACY_DEFAULT_AI_EDIT_PROMPT =
  'Create a clean rough cut. Keep the best takes, remove repeated or discarded takes, and follow spoken edit instructions.';
const LEGACY_DEFAULT_AI_CLIP_PROMPT =
  'Find the strongest standalone short-form clips. Prioritize clear hooks, useful takeaways, and complete thoughts.';
const EXPORT_QUALITY_BITRATES: Record<ExportQuality, number> = {
  draft: 4_000_000,
  good: 8_000_000,
  high: 16_000_000,
};
const DIRTY_PROJECT_OPERATIONS = new Set<EditorOperationName>([
  'media:add',
  'transcript:add',
  'transcript:remove',
  'transcript:replace',
  'transcript-selection:add',
  'transcript-selection:remove',
  'transcript-selection:clear',
  'transcript-selection:replace',
  'caption-track:replace',
  'caption-track:remove',
  'track:add',
  'track:remove',
  'clip:add',
  'clip:remove',
  'clip:move',
  'clip:trim',
  'clip:split',
  'clip:transform',
  'clip:crop',
  'clip:volume',
  'clip:mute',
]);

function readAiLlmSessionSettings(): AiLlmSessionSettings {
  if (typeof window === 'undefined') {
    return {};
  }

  try {
    const raw = window.sessionStorage.getItem(AI_LLM_SESSION_STORAGE_KEY);
    if (!raw) {
      return {};
    }

    const parsed = JSON.parse(raw) as Partial<AiLlmSessionSettings>;
    return {
      providerId: typeof parsed.providerId === 'string' ? parsed.providerId : undefined,
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : undefined,
      model: typeof parsed.model === 'string' ? parsed.model : undefined,
      apiKeys: isStringRecord(parsed.apiKeys) ? parsed.apiKeys : undefined,
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : undefined,
      clipPrompt: typeof parsed.clipPrompt === 'string' ? parsed.clipPrompt : undefined,
      temperature: typeof parsed.temperature === 'number' ? parsed.temperature : undefined,
      maxCompletionTokens: typeof parsed.maxCompletionTokens === 'number' ? parsed.maxCompletionTokens : undefined,
      contextWindowTokens:
        typeof parsed.contextWindowTokens === 'number' || parsed.contextWindowTokens === null
          ? parsed.contextWindowTokens
          : undefined,
      jsonMode: typeof parsed.jsonMode === 'boolean' ? parsed.jsonMode : undefined,
    };
  } catch {
    return {};
  }
}

function resolveInitialAiPrompt(
  storedPrompt: string | undefined,
  defaultPrompt: string,
  legacyDefaultPrompt: string,
) {
  const trimmed = storedPrompt?.trim();
  if (!trimmed || trimmed === legacyDefaultPrompt) {
    return defaultPrompt;
  }

  return storedPrompt ?? defaultPrompt;
}

function writeAiLlmSessionSettings(settings: AiLlmSessionSettings) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.sessionStorage.setItem(AI_LLM_SESSION_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Session persistence is opportunistic; blocked storage should not break editing.
  }
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value as Record<string, unknown>).every((entry) => typeof entry === 'string')
  );
}

const engine = new EditorEngine(createDefaultEditorProject({ name: 'Untitled Project' }));

const snapshot = shallowRef<EditorSnapshot>(engine.getSnapshot());
const playheadTime = ref(snapshot.value.playheadTime);
const activeTool = ref<'select' | 'blade' | 'hand'>('select');
const workspaceLayout = ref<WorkspacePanelState[]>(createWorkspaceLayoutForPreset('editing'));
const selectedMediaAssetId = ref<string | null>(null);
const guidedTranscriptionCard = ref<HTMLElement | null>(null);
const timelineZoom = ref(1);
const isPlaying = ref(false);
const dragActive = ref(false);
const exportOpen = ref(false);
const exportProgress = ref(0);
const exportPhase = ref('Ready');
const exportError = ref<string | null>(null);
const exportUrl = ref<string | null>(null);
const exportSize = ref(0);
const exportAudioIncluded = ref(false);
const exportController = ref<AbortController | null>(null);
const transcriptionProviderId = ref<TranscriptionProviderId>('openai-whisper');
const transcriptionApiKeys = ref<Record<TranscriptionProviderId, string>>({
  'openai-whisper': '',
  assemblyai: '',
});
const transcriptionLanguage = ref('');
const transcriptionPrompt = ref('');
const transcriptionSpeakerDiarization = ref(false);
const transcriptionExpectedSpeakers = ref<number | null>(null);
const transcriptionProgress = ref<TranscriptionProgress | null>(null);
const transcriptionError = ref<string | null>(null);
const transcriptionController = ref<AbortController | null>(null);
const transcriptSearchQuery = ref('');
const transcriptDraftSelection = ref<TranscriptSelectionDraft | null>(null);
const transcriptPreEditPreviewActive = ref(false);
const initialAiLlmSessionSettings = readAiLlmSessionSettings();
const initialAiEditProviderPreset = getChatCompletionsProviderPreset(
  initialAiLlmSessionSettings.providerId ?? DEFAULT_CHAT_COMPLETIONS_PROVIDER_ID,
);
const initialAiEditModel = initialAiLlmSessionSettings.model?.trim() || initialAiEditProviderPreset.defaultModel;
const initialAiEditModelPreset = findChatCompletionsModelPreset(initialAiEditProviderPreset.id, initialAiEditModel);
const aiEditProviderId = ref<ChatCompletionsProviderId>(initialAiEditProviderPreset.id);
const aiEditBaseUrl = ref(initialAiLlmSessionSettings.baseUrl?.trim() || initialAiEditProviderPreset.baseUrl);
const aiEditModel = ref(initialAiEditModel);
const aiEditApiKeys = ref<Record<string, string>>({ ...(initialAiLlmSessionSettings.apiKeys ?? {}) });
const aiEditPrompt = ref(
  resolveInitialAiPrompt(
    initialAiLlmSessionSettings.prompt,
    DEFAULT_AI_EDITING_SYSTEM_PROMPT,
    LEGACY_DEFAULT_AI_EDIT_PROMPT,
  ),
);
const aiEditTemperature = ref(initialAiLlmSessionSettings.temperature ?? AI_EDIT_DEFAULT_TEMPERATURE);
const aiEditMaxCompletionTokens = ref(
  initialAiLlmSessionSettings.maxCompletionTokens ??
    defaultAiEditMaxCompletionTokens(initialAiEditProviderPreset, initialAiEditModelPreset),
);
const aiEditContextWindowTokens = ref<number | null>(
  initialAiLlmSessionSettings.contextWindowTokens ??
    initialAiEditModelPreset?.contextWindowTokens ??
    initialAiEditProviderPreset.defaultContextWindowTokens ??
    null,
);
const aiEditJsonMode = ref(initialAiLlmSessionSettings.jsonMode ?? true);
const aiEditProposal = ref<AiEditValidatedProposal | null>(null);
const aiEditProposalRecordId = ref<string | null>(null);
const aiEditError = ref<string | null>(null);
const aiEditController = ref<AbortController | null>(null);
const aiClipPrompt = ref(
  resolveInitialAiPrompt(
    initialAiLlmSessionSettings.clipPrompt,
    DEFAULT_AI_CLIPPING_SYSTEM_PROMPT,
    LEGACY_DEFAULT_AI_CLIP_PROMPT,
  ),
);
const aiClipProposal = ref<AiClipValidatedProposal | null>(null);
const aiClipProposalRecordId = ref<string | null>(null);
const aiClipError = ref<string | null>(null);
const aiClipController = ref<AbortController | null>(null);
const aiClipExportSettings = ref<ExportSettings>({
  format: 'webm-draft',
  sizePreset: 'vertical-1080',
  quality: 'draft',
  fps: 30,
  bitrate: EXPORT_QUALITY_BITRATES.draft,
});
const aiClipExportController = ref<AbortController | null>(null);
const aiClipExportProgress = ref(0);
const aiClipExportPhase = ref('Ready');
const aiClipExportError = ref<string | null>(null);
const aiClipExportResults = ref<AiClipExportResultView[]>([]);
const aiClipExportCandidateId = ref<string | null>(null);
const aiClipPreviewCandidateId = ref<string | null>(null);
const aiClipPreviewSource = ref<'ai-clip' | 'fast-ai-clip-maker' | null>(null);
const aiClipPreviewTime = ref(0);
const isAiClipPreviewPlaying = ref(false);
const aiClipCreateProjectController = ref<AbortController | null>(null);
const fastAiClipMakerController = ref<AbortController | null>(null);
const fastAiClipMakerPhase = ref('Ready');
const fastAiClipMakerError = ref<string | null>(null);
const guidedFastAiClipMakerStep = ref<GuidedFastAiClipMakerStepId>('transcription');
const guidedFastAiEditorStep = ref<GuidedFastAiEditorStepId>('transcription');
const aiClipChunkingConfirmation = ref<AiClipChunkingConfirmationState | null>(null);
const aiClipUsageEstimate = ref<AiUsageEstimateView | null>(null);
const aiClipUsageEstimatePending = ref(false);
const aiClipUsageEstimateError = ref<string | null>(null);
const aiEditUsageEstimate = ref<AiUsageEstimateView | null>(null);
const aiEditUsageEstimatePending = ref(false);
const aiEditUsageEstimateError = ref<string | null>(null);
const exportSettings = ref<ExportSettings>({
  format: 'webm-draft',
  sizePreset: 'original',
  quality: 'draft',
  fps: 30,
  bitrate: EXPORT_QUALITY_BITRATES.draft,
});
const projectStatus = ref('Unsaved');
const hasUnsavedChanges = ref(false);
const isDraftProject = ref(false);
const transcriptReuseCandidates = ref<TranscriptDocument[]>([]);
const transcriptReuseResolver = ref<((choice: TranscriptReuseChoice) => void) | null>(null);
const transcriptReusePromptMode = ref<TranscriptReusePromptMode>('transcription');
const apiKeyVaultSession = getSharedApiKeyVaultSession();
const apiKeyVaultOpen = ref(false);
const apiKeyVaultBusy = ref(false);
const apiKeyVaultError = ref<string | null>(null);
const apiKeyVaultContext = ref<ApiKeyVaultContext>({ kind: 'llm' });
const apiKeyVaultHasVault = ref(false);
const apiKeyVaultUnlocked = ref(false);
const apiKeyVaultCredentials = ref<readonly ApiKeyVaultCredentialMetadata[]>([]);
const transcriptionApiKeyVaultSaveStatus = ref<string | null>(null);
const objectUrls = new Set<string>();
const assetFiles = new Map<string, File | Blob>();
const timelineAudio = new TimelineAudioPlayback();
let transportFrameId: number | null = null;
let aiClipPreviewFrameId: number | null = null;
let aiClipChunkingConfirmationResolver: ((decision: AiClipChunkingDecision) => void) | null = null;
let aiClipUsageEstimateTimer: ReturnType<typeof setTimeout> | null = null;
let aiClipUsageEstimateController: AbortController | null = null;
let aiClipUsageEstimateRequestId = 0;
let aiEditUsageEstimateTimer: ReturnType<typeof setTimeout> | null = null;
let aiEditUsageEstimateController: AbortController | null = null;
let aiEditUsageEstimateRequestId = 0;
let ignoredRouteSyncKey: string | null = null;
let transcriptionApiKeyVaultAutosaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSavedTranscriptionApiKeyVaultFingerprint = '';

const unsubscribe = engine.subscribe((event) => {
  if (event.type === 'snapshot:changed') {
    snapshot.value = event.snapshot;
    playheadTime.value = event.snapshot.playheadTime;
    timelineAudio.setProject(event.snapshot.project);
    timelineAudio.sync(event.snapshot.playheadTime, isPlaying.value);
    if (isDirtyProjectOperation(event.operation)) {
      markProjectDirty();
    }
    return;
  }

  playheadTime.value = event.time;
  timelineAudio.sync(event.time, isPlaying.value);
});
timelineAudio.setProject(snapshot.value.project);

const project = computed(() => snapshot.value.project);
const timeline = computed(() => project.value.timeline);
const fps = computed(() => timeline.value.settings.fps);
const visibleWorkspacePanels = computed(() => workspaceLayout.value.filter((panel) => panel.visible));
const visibleWorkspaceSectionIds = computed<WorkspaceSectionId[]>(() => visibleWorkspacePanels.value.map((panel) => panel.id));
const clipsSectionVisible = computed(() => isWorkspaceSectionVisible('clips'));
const workspaceLayoutRows = computed<WorkspaceLayoutRow[]>(() => {
  const rows: WorkspaceLayoutRow[] = [];
  let rowSections: WorkspacePanelState[] = [];

  const flushRow = () => {
    if (rowSections.length === 0) {
      return;
    }

    rows.push({
      key: rowSections.map((panel) => panel.id).join(':'),
      sections: rowSections,
      timeline: false,
    });
    rowSections = [];
  };

  for (const panel of visibleWorkspacePanels.value) {
    if (panel.id === 'timeline') {
      flushRow();
      rows.push({
        key: panel.id,
        sections: [panel],
        timeline: true,
      });
      continue;
    }

    rowSections.push(panel);
  }

  flushRow();
  return rows;
});

const assets = computed<EditorAsset[]>(() =>
  project.value.mediaAssetOrder.map((assetId) => toViewAsset(project.value.mediaAssets[assetId])).filter((asset): asset is EditorAsset => Boolean(asset)),
);

const tracks = computed<EditorTrack[]>(() => timeline.value.tracks.map(toViewTrack));
const captionTracks = computed<EditorCaptionTrack[]>(() => {
  const tracksById = project.value.captionTracks ?? {};
  const orderedIds = project.value.captionTrackOrder ?? Object.keys(tracksById);

  return orderedIds
    .map((trackId) => tracksById[trackId])
    .filter((track): track is CaptionTrack => Boolean(track))
    .map(toViewCaptionTrack);
});

const currentFrame = computed(() => secondsToFrames(playheadTime.value, fps.value));
const totalFrames = computed(() => Math.max(secondsToFrames(snapshot.value.duration, fps.value), secondsToFrames(30, fps.value)));
const transcriptTimelineHighlights = computed<TimelineSourceHighlight[]>(() => {
  const committed = selectedTranscriptSelections.value.map((range) => transcriptRangeToTimelineHighlight(range, false));
  const draft = transcriptDraftSelection.value ? [transcriptRangeToTimelineHighlight(transcriptDraftSelection.value, true)] : [];
  return [...committed, ...draft];
});
const transcriptPreEditSpans = computed(() => timelineSpansForTranscriptRanges(selectedTranscriptSelections.value));

const selectedClipId = computed(() => snapshot.value.selectedClipIds[0] ?? null);
const selectedClip = computed(() => (selectedClipId.value ? toViewClip(findEngineClip(selectedClipId.value)) : null));
const selectedAsset = computed(() =>
  selectedClip.value ? assets.value.find((asset) => asset.id === selectedClip.value?.assetId) ?? null : null,
);
const selectedTranscriptionAsset = computed(() => {
  const selectedId = selectedMediaAssetId.value ?? selectedAsset.value?.id ?? null;
  return selectedId ? assets.value.find((asset) => asset.id === selectedId) ?? null : selectedAsset.value;
});
const selectedTranscript = computed(() => {
  const assetId = selectedTranscriptionAsset.value?.id;
  if (!assetId) {
    return null;
  }

  const transcripts = project.value.transcripts ?? {};
  return (
    (project.value.transcriptOrder ?? [])
      .map((transcriptId) => transcripts[transcriptId])
      .find((transcript): transcript is TranscriptDocument => Boolean(transcript && transcript.sourceAssetId === assetId)) ?? null
  );
});
const selectedCaptionTrack = computed<CaptionTrack | null>(() => {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return null;
  }

  const tracksById = project.value.captionTracks ?? {};
  const orderedIds = project.value.captionTrackOrder ?? Object.keys(tracksById);
  return (
    orderedIds
      .map((trackId) => tracksById[trackId])
      .find(
        (track): track is CaptionTrack =>
          Boolean(track && track.editable === false && track.source?.transcriptId === transcript.id && track.source.sourceAssetId === transcript.sourceAssetId),
      ) ?? null
  );
});
const selectedTranscriptSelections = computed<TranscriptSelectionRange[]>(() => {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return [];
  }

  const selections = project.value.transcriptSelections ?? {};
  return (project.value.transcriptSelectionOrder ?? Object.keys(selections))
    .map((selectionId) => selections[selectionId])
    .filter((selection): selection is TranscriptSelectionRange => Boolean(selection && selection.transcriptId === transcript.id))
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
});
const transcriptionProviderOptions = computed<TranscriptionProviderCapabilities[]>(() =>
  transcriptionProviderIds.map((providerId) => getTranscriptionProvider(providerId).capabilities),
);
const selectedTranscriptionProvider = computed(() => getTranscriptionProvider(transcriptionProviderId.value));
const transcriptionApiKey = computed(() => transcriptionApiKeys.value[transcriptionProviderId.value]);
const aiEditApiKey = computed(() => aiEditApiKeys.value[aiEditProviderId.value] ?? '');
const selectedAiEditProvider = computed(() => getChatCompletionsProviderPreset(aiEditProviderId.value));
const selectedAiEditModelPreset = computed(() => findChatCompletionsModelPreset(aiEditProviderId.value, aiEditModel.value));
const canSaveTranscriptionApiKeyToVault = computed(() => apiKeyVaultUnlocked.value && transcriptionApiKey.value.trim().length > 0);
const canSaveAiEditApiKeyToVault = computed(() => apiKeyVaultUnlocked.value && aiEditApiKey.value.trim().length > 0);
const transcriptionProgressPercent = computed(() => Math.round((transcriptionProgress.value?.progress ?? 0) * 100));
const canStartGuidedTranscription = computed(() =>
  Boolean(selectedTranscriptionAsset.value && selectedTranscriptionAsset.value.kind !== 'image' && transcriptionController.value === null),
);
const isTranscribing = computed(() => transcriptionController.value !== null);
const isAiEditing = computed(() => aiEditController.value !== null);
const isAiClipping = computed(() => aiClipController.value !== null);
const isAiClipExporting = computed(() => aiClipExportController.value !== null);
const isAiClipCreatingProject = computed(() => aiClipCreateProjectController.value !== null);
const isFastAiClipMakerRunning = computed(() => fastAiClipMakerController.value !== null);
const hasCompletedSelectedTranscript = computed(() => selectedTranscript.value?.status === 'completed');
const selectedTranscriptionModelLabel = computed(() => {
  const transcript = selectedTranscript.value;
  if (transcript?.providerId === transcriptionProviderId.value) {
    return transcript.modelId;
  }

  return transcriptionProviderId.value === 'openai-whisper' ? 'whisper-1' : 'universal-3-pro + universal-2';
});
const guidedTranscriptionPrimaryLabel = computed(() => {
  if (isTranscribing.value) {
    return 'Transcribing';
  }

  if (hasCompletedSelectedTranscript.value) {
    return 'Continue to AI settings';
  }

  return selectedTranscript.value ? 'Retranscribe and continue' : 'Transcribe and continue';
});
const canUseGuidedTranscriptionPrimaryAction = computed(() =>
  hasCompletedSelectedTranscript.value ? !isTranscribing.value : canStartGuidedTranscription.value,
);
const savedAiClipProposalRecords = computed(() => savedAiClipProposalsForProject(project.value));
const savedAiClipProposalCount = computed(() => savedAiClipProposalRecords.value.length);
const savedAiEditProposalRecords = computed(() => savedAiEditProposalsForProject(project.value));
const selectedAiClipProposalRecords = computed(() => {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return [];
  }

  return savedAiClipProposalRecords.value.filter(
    (record) => record.transcriptId === transcript.id && record.sourceAssetId === transcript.sourceAssetId,
  );
});
const selectedAiEditProposalRecords = computed(() => {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return [];
  }

  return savedAiEditProposalRecords.value.filter(
    (record) => record.transcriptId === transcript.id && record.sourceAssetId === transcript.sourceAssetId,
  );
});
const transcriptReuseCandidateViews = computed<TranscriptReuseCandidateView[]>(() =>
  (transcriptReuseCandidates.value as readonly any[]).map((transcript) => ({
    transcriptId: transcript.id,
    providerLabel: transcriptProviderLabel(transcript.providerId as TranscriptDocument['providerId']),
    modelLabel: transcript.modelId,
    createdAtLabel: formatDateTime(typeof transcript.metadata?.cachedAt === 'string' ? transcript.metadata.cachedAt : transcript.createdAt),
    wordCount: transcript.words.length,
    segmentCount: transcript.segments.length,
  })),
);
const aiClipChunkingDialogStats = computed(() => {
  const confirmation = aiClipChunkingConfirmation.value;
  if (!confirmation) {
    return null;
  }

  const { preflight, dedupPreflight } = confirmation;
  return {
    chunkCount: preflight.chunks.length,
    noDedupCalls: preflight.estimatedTotalCalls,
    dedupCalls: dedupPreflight?.estimatedTotalCalls ?? preflight.estimatedGenerationCalls + (preflight.canDedup ? 1 : 0),
    model: preflight.budget.model || aiEditModel.value.trim() || 'Selected model',
    estimatedSingleShotInputTokens: preflight.budget.estimatedSingleShotInputTokens,
    availableInputTokens: preflight.budget.availableInputTokens,
  };
});
const apiKeyVaultCurrentCredentialId = computed<ApiKeyVaultCredentialId>(() =>
  apiKeyVaultContext.value.kind === 'transcription'
    ? `transcription:${transcriptionProviderId.value}`
    : `llm:${aiEditProviderId.value}`,
);
const apiKeyVaultCurrentCredentialLabel = computed(() =>
  apiKeyVaultContext.value.kind === 'transcription'
    ? `${selectedTranscriptionProvider.value.capabilities.label} API key`
    : `${selectedAiEditProvider.value.label} API key`,
);
const apiKeyVaultCurrentCredentialScope = computed(() => apiKeyVaultContext.value.kind);
const apiKeyVaultCurrentCredentialProviderId = computed(() =>
  apiKeyVaultContext.value.kind === 'transcription' ? transcriptionProviderId.value : aiEditProviderId.value,
);
const apiKeyVaultCurrentApiKey = computed(() =>
  apiKeyVaultContext.value.kind === 'transcription' ? transcriptionApiKey.value : aiEditApiKey.value,
);
const apiKeyVaultCurrentCredentialMetadata = computed<Record<string, string>>(() => {
  const metadata: Record<string, string> = {
    providerLabel:
      apiKeyVaultContext.value.kind === 'transcription'
        ? selectedTranscriptionProvider.value.capabilities.label
        : selectedAiEditProvider.value.label,
  };
  if (apiKeyVaultContext.value.kind === 'transcription') {
    return metadata;
  }

  metadata.baseUrl = aiEditBaseUrl.value;
  metadata.model = aiEditModel.value;
  return metadata;
});
const apiKeyVaultTitle = computed(() =>
  apiKeyVaultContext.value.kind === 'transcription' ? 'Transcription API key vault' : 'LLM API key vault',
);
const apiKeyVaultDescription = computed(() =>
  apiKeyVaultContext.value.kind === 'transcription'
    ? 'Save transcription provider keys locally so you can reuse them without pasting them again.'
    : 'Save Chat Completions provider keys locally so AI editing and clipping can reuse them.',
);
const fastAiClipMakerRunRecords = computed(() => getFastModeRuns(project.value));
const selectedFastAiClipMakerRunRecords = computed(() => {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return [];
  }

  return fastAiClipMakerRunRecords.value.filter(
    (run) => run.transcriptId === transcript.id && run.sourceAssetId === transcript.sourceAssetId,
  );
});
const activeFastAiClipMakerRun = computed(() => {
  const activeRunId = getActiveFastModeRunId(project.value);
  const matchingRuns = selectedFastAiClipMakerRunRecords.value;
  return (
    matchingRuns.find((run) => run.id === activeRunId) ??
    [...matchingRuns].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ??
    null
  );
});
const acceptedFastAiClipMakerCandidates = computed(() =>
  activeFastAiClipMakerRun.value?.candidates.filter((candidate) => candidate.reviewState === 'accepted') ?? [],
);
const activeFastAiClipMakerProposal = computed<AiClipValidatedProposal | null>(() => {
  const run = activeFastAiClipMakerRun.value;
  if (!run) {
    return null;
  }

  const clips = run.candidates.map(toFastAiClipResolvedCandidate);
  return {
    proposal: {
      transcriptId: run.transcriptId,
      sourceAssetId: run.sourceAssetId,
      clips: run.candidates.map((candidate) => ({
        id: candidate.id,
        title: candidate.title,
        summary: candidate.summary,
        reason: candidate.reason,
        platform: candidate.platform,
        aspectRatio: candidate.aspectRatio,
        durationSeconds: candidate.durationSeconds,
        sourceRanges: candidate.sourceRanges.map((range) => ({
          approximateStart: range.start,
          approximateEnd: range.end,
          reason: range.reason,
          confidence: range.confidence,
        })),
      })),
      warnings: run.warnings,
    },
    clips,
    warnings: run.warnings ?? [],
    rawText: '',
  };
});
const fastAiClipMakerCandidateStatuses = computed<Record<string, FastModeCandidateReviewState>>(() =>
  Object.fromEntries((activeFastAiClipMakerRun.value?.candidates ?? []).map((candidate) => [candidate.id, candidate.reviewState])),
);
const hasFastAiClipMakerCandidates = computed(() => (activeFastAiClipMakerRun.value?.candidates.length ?? 0) > 0);
const guidedFastAiClipMakerContextKey = computed(() => `${project.value.id}:${selectedTranscriptionAsset.value?.id ?? 'none'}`);
const hasGuidedFastAiEditorReviewContent = computed(() => Boolean(aiEditProposal.value || selectedTranscriptSelections.value.length > 0));
const guidedFastAiEditorContextKey = computed(() => `${String(route.name)}:${project.value.id}:${selectedTranscriptionAsset.value?.id ?? 'none'}`);
const guidedFastModeTitle = computed(() => (isGuidedFastAiEditor.value ? 'Fast AI Editor' : 'Fast AI Clip Maker'));
const guidedFastAiClipMakerSteps = computed<readonly GuidedFastAiClipMakerStepView[]>(() => [
  {
    id: 'transcription',
    label: 'Source',
    summary: hasCompletedSelectedTranscript.value
      ? `${selectedTranscript.value?.words.length ?? 0} transcript words`
      : isTranscribing.value
        ? `${transcriptionProgress.value?.phase ?? 'Transcribing'} ${transcriptionProgressPercent.value}%`
        : 'Import and transcribe',
    available: true,
    complete: hasCompletedSelectedTranscript.value,
  },
  {
    id: 'generation',
    label: 'Generate',
    summary: isFastAiClipMakerRunning.value
      ? fastAiClipMakerPhase.value
      : hasFastAiClipMakerCandidates.value
        ? `${activeFastAiClipMakerRun.value?.candidates.length ?? 0} candidates`
        : 'AI clip settings',
    available: hasCompletedSelectedTranscript.value,
    complete: hasFastAiClipMakerCandidates.value,
  },
  {
    id: 'review',
    label: 'Review',
    summary: hasFastAiClipMakerCandidates.value
      ? `${acceptedFastAiClipMakerCandidates.value.length} accepted`
      : 'Export candidates',
    available: hasFastAiClipMakerCandidates.value,
    complete: acceptedFastAiClipMakerCandidates.value.length > 0,
  },
]);
const guidedFastAiEditorSteps = computed<readonly GuidedFastAiEditorStepView[]>(() => [
  {
    id: 'transcription',
    label: 'Source',
    summary: hasCompletedSelectedTranscript.value
      ? `${selectedTranscript.value?.words.length ?? 0} transcript words`
      : isTranscribing.value
        ? `${transcriptionProgress.value?.phase ?? 'Transcribing'} ${transcriptionProgressPercent.value}%`
        : 'Import and transcribe',
    available: true,
    complete: hasCompletedSelectedTranscript.value,
  },
  {
    id: 'edit',
    label: 'Edit',
    summary: isAiEditing.value ? 'Generating edit proposal' : aiEditProposal.value ? `${aiEditProposal.value.ranges.length} proposed ranges` : 'AI edit settings',
    available: hasCompletedSelectedTranscript.value,
    complete: Boolean(aiEditProposal.value),
  },
  {
    id: 'review',
    label: 'Review',
    summary: selectedTranscriptSelections.value.length > 0
      ? `${selectedTranscriptSelections.value.length} highlights`
      : aiEditProposal.value
        ? 'Proposal ready'
        : 'Preview and apply',
    available: hasGuidedFastAiEditorReviewContent.value,
    complete: selectedTranscriptSelections.value.length > 0,
  },
]);

const activeVideo = computed(() => {
  snapshot.value.revision;

  const active = engine
    .findActiveClips(playheadTime.value)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort((a, b) => videoLayerForTrack(b.track.id) - videoLayerForTrack(a.track.id) || b.clip.start - a.clip.start)[0];

  return active ?? null;
});

const activeVisualLayers = computed(() => {
  snapshot.value.revision;

  const layers = visualLayersAt(playheadTime.value);
  if (layers.length > 0 || !isPlaying.value) {
    return layers;
  }

  const bridgedTime = previewBoundaryBridgeTime(playheadTime.value);
  return bridgedTime === null ? layers : visualLayersAt(bridgedTime);
});

const aiClipPreviewCandidate = computed(() => {
  const candidateId = aiClipPreviewCandidateId.value;
  if (!candidateId) {
    return null;
  }

  return aiClipProposal.value?.clips.find((candidate) => candidate.id === candidateId) ?? null;
});

const fastAiClipPreviewCandidateRecord = computed(() => {
  const candidateId = aiClipPreviewCandidateId.value;
  const run = activeFastAiClipMakerRun.value;
  if (!candidateId || !run || aiClipPreviewSource.value !== 'fast-ai-clip-maker') {
    return null;
  }

  return run.candidates.find((candidate) => candidate.id === candidateId && candidate.reviewState !== 'deleted') ?? null;
});

const fastAiClipPreviewProject = computed(() => {
  const run = activeFastAiClipMakerRun.value;
  const candidate = fastAiClipPreviewCandidateRecord.value;
  if (!run || !candidate) {
    return null;
  }

  try {
    return buildFastAiClipCandidateExportProject({
      run,
      candidate,
      output: currentFastAiClipMakerOutputRequest(),
      generatedAt: new Date(0).toISOString(),
    }).project;
  } catch {
    return null;
  }
});

const aiClipPreviewProject = computed(() => {
  const fastPreviewProject = fastAiClipPreviewProject.value;
  if (fastPreviewProject) {
    return fastPreviewProject;
  }

  const candidate = aiClipPreviewCandidate.value;
  const transcript = selectedTranscript.value;
  const asset = selectedTranscriptionAsset.value;
  if (!candidate || !transcript || !asset || asset.kind === 'image') {
    return null;
  }

  try {
    return buildAiClipExportProject({
      project: project.value,
      source: asset.id,
      transcriptId: transcript.id,
      candidate,
      generatedAt: new Date(0).toISOString(),
    }).project;
  } catch {
    return null;
  }
});

const aiClipPreviewDuration = computed(() => (aiClipPreviewProject.value ? computeTimelineDuration(aiClipPreviewProject.value) : 0));
const aiClipPreviewAspectRatio = computed(() => {
  const previewProject = aiClipPreviewProject.value;
  const settings = previewProject?.timeline.settings ?? timeline.value.settings;
  return settings.width / settings.height;
});
const aiClipPreviewLayers = computed(() => {
  const previewProject = aiClipPreviewProject.value;
  if (!previewProject) {
    return [];
  }

  return visualLayersForProject(previewProject, aiClipPreviewTime.value, `ai-clip-preview:${aiClipPreviewCandidateId.value ?? 'candidate'}`);
});
const aiClipPreviewCurrentTimecode = computed(() => formatTimecode(secondsToFrames(aiClipPreviewTime.value, fps.value), fps.value));
const aiClipPreviewTotalTimecode = computed(() =>
  formatTimecode(Math.max(1, secondsToFrames(aiClipPreviewDuration.value, fps.value)), fps.value),
);
const canPlayAiClipPreview = computed(() => aiClipPreviewDuration.value > 0 && aiClipPreviewProject.value !== null);
const clipsPreviewModeActive = computed(() => aiClipPreviewProject.value !== null);
const aiClipPreviewCaptions = computed<PreviewCaption[]>(() => {
  const previewProject = aiClipPreviewProject.value;
  if (!previewProject) {
    return [];
  }

  return captionCuesForProject(previewProject, aiClipPreviewTime.value);
});

watch(
  () => clipsSectionVisible.value,
  (visible) => {
    if (visible) {
      restoreSavedAiClipProposalForSelection();
    } else {
      clearAiClipPreview();
    }
  },
);

watch(
  () => guidedFastAiClipMakerContextKey.value,
  () => {
    if (isGuidedFastAiClipMaker.value) {
      guidedFastAiClipMakerStep.value = defaultGuidedFastAiClipMakerStep();
      if (guidedFastAiClipMakerStep.value === 'review') {
        ensureGuidedFastAiClipMakerReviewPreview();
      }
    }
  },
  { immediate: true },
);

watch(
  [() => guidedFastAiClipMakerStep.value, () => hasCompletedSelectedTranscript.value, () => hasFastAiClipMakerCandidates.value],
  () => {
    if (!isGuidedFastAiClipMaker.value) {
      return;
    }

    if (guidedFastAiClipMakerStep.value === 'generation' && !hasCompletedSelectedTranscript.value) {
      guidedFastAiClipMakerStep.value = 'transcription';
      return;
    }

    if (guidedFastAiClipMakerStep.value === 'review' && !hasFastAiClipMakerCandidates.value) {
      guidedFastAiClipMakerStep.value = hasCompletedSelectedTranscript.value ? 'generation' : 'transcription';
      return;
    }

    if (guidedFastAiClipMakerStep.value === 'review') {
      ensureGuidedFastAiClipMakerReviewPreview();
    }
  },
  { flush: 'post' },
);

watch(
  () => guidedFastAiEditorContextKey.value,
  () => {
    if (isGuidedFastAiEditor.value) {
      guidedFastAiEditorStep.value = defaultGuidedFastAiEditorStep();
    }
  },
  { immediate: true },
);

watch(
  [() => guidedFastAiEditorStep.value, () => hasCompletedSelectedTranscript.value, () => hasGuidedFastAiEditorReviewContent.value],
  () => {
    if (!isGuidedFastAiEditor.value) {
      return;
    }

    if (guidedFastAiEditorStep.value === 'edit' && !hasCompletedSelectedTranscript.value) {
      guidedFastAiEditorStep.value = 'transcription';
      return;
    }

    if (guidedFastAiEditorStep.value === 'review' && !hasGuidedFastAiEditorReviewContent.value) {
      guidedFastAiEditorStep.value = hasCompletedSelectedTranscript.value ? 'edit' : 'transcription';
    }
  },
  { flush: 'post' },
);

watch(
  [
    () => aiEditProviderId.value,
    () => aiEditBaseUrl.value,
    () => aiEditModel.value,
    () => aiEditApiKeys.value,
    () => aiEditPrompt.value,
    () => aiClipPrompt.value,
    () => aiEditTemperature.value,
    () => aiEditMaxCompletionTokens.value,
    () => aiEditContextWindowTokens.value,
    () => aiEditJsonMode.value,
  ],
  () => {
    writeAiLlmSessionSettings({
      providerId: aiEditProviderId.value,
      baseUrl: aiEditBaseUrl.value,
      model: aiEditModel.value,
      apiKeys: aiEditApiKeys.value,
      prompt: aiEditPrompt.value,
      clipPrompt: aiClipPrompt.value,
      temperature: normalizeAiEditTemperature(aiEditTemperature.value),
      maxCompletionTokens: normalizeAiEditMaxCompletionTokens(aiEditMaxCompletionTokens.value),
      contextWindowTokens: normalizeAiEditContextWindowTokens(aiEditContextWindowTokens.value),
      jsonMode: aiEditJsonMode.value,
    });
  },
  { deep: true, immediate: true },
);

watch(
  [() => transcriptionProviderId.value, () => transcriptionApiKey.value, () => apiKeyVaultUnlocked.value],
  () => {
    scheduleTranscriptionApiKeyVaultAutosave();
  },
  { flush: 'post' },
);

const activeCaptionCues = computed<PreviewCaption[]>(() => {
  return captionCuesForProject(project.value, playheadTime.value);
});

function captionCuesForProject(sourceProject: EditorProject, time: number): PreviewCaption[] {
  const tracksById = sourceProject.captionTracks ?? {};
  const orderedIds = sourceProject.captionTrackOrder ?? Object.keys(tracksById);
  const captions: PreviewCaption[] = [];

  for (const trackId of orderedIds) {
    const track = tracksById[trackId];
    if (!track || track.hidden) {
      continue;
    }

    for (const cue of track.cues) {
      if (cue.hidden || cue.start > time || cue.end <= time || !cue.text.trim()) {
        continue;
      }

      captions.push({
        id: `${track.id}:${cue.id}`,
        trackId: track.id,
        trackName: track.name,
        text: cue.text,
      });
    }
  }

  return captions;
}

function visualLayersAt(time: number) {
  return visualLayersForProject(project.value, time, 'timeline');
}

function visualLayersForProject(sourceProject: EditorProject, time: number, mediaElementPrefix: string) {
  const layers = findActiveClips(sourceProject, time)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort((a, b) => b.trackIndex - a.trackIndex || a.clip.start - b.clip.start)
    .map((active) => {
      const asset = toViewAsset(sourceProject.mediaAssets[active.clip.assetId]);
      const clip = toViewClipForProject(active.clip, sourceProject);
      return asset && clip
        ? {
            id: active.clip.id,
            mediaElementId: `${mediaElementPrefix}:${active.track.id}:${active.clip.assetId}`,
            asset,
            clip,
            sourceSeconds: active.sourceTime,
          }
        : null;
    })
    .filter((layer): layer is { id: string; mediaElementId: string; asset: EditorAsset; clip: EditorClip; sourceSeconds: number } => Boolean(layer));

  const mediaElementCounts = new Map<string, number>();
  for (const layer of layers) {
    mediaElementCounts.set(layer.mediaElementId, (mediaElementCounts.get(layer.mediaElementId) ?? 0) + 1);
  }

  return layers.map((layer) =>
    mediaElementCounts.get(layer.mediaElementId) === 1
      ? layer
      : {
          ...layer,
          mediaElementId: `${layer.mediaElementId}:${layer.id}`,
        },
  );
}

function previewBoundaryBridgeTime(time: number) {
  const tolerance = Math.min(PREVIEW_BOUNDARY_BRIDGE_SECONDS, 1 / fps.value);
  let nearestIncomingStart = Number.POSITIVE_INFINITY;
  let nearestOutgoingEnd = Number.NEGATIVE_INFINITY;

  for (const track of timeline.value.tracks) {
    if (track.kind !== 'video' || track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      const clipEnd = clip.start + clip.duration;
      const distanceToStart = clip.start - time;
      const distanceFromEnd = time - clipEnd;

      if (distanceToStart > 0 && distanceToStart <= tolerance) {
        nearestIncomingStart = Math.min(nearestIncomingStart, clip.start);
      }

      if (distanceFromEnd >= 0 && distanceFromEnd <= tolerance) {
        nearestOutgoingEnd = Math.max(nearestOutgoingEnd, clipEnd);
      }
    }
  }

  if (Number.isFinite(nearestIncomingStart)) {
    return nearestIncomingStart;
  }

  if (Number.isFinite(nearestOutgoingEnd)) {
    return Math.max(0, nearestOutgoingEnd - 0.001);
  }

  return null;
}

const currentTimecode = computed(() => formatTimecode(currentFrame.value, fps.value));
const totalTimecode = computed(() => formatTimecode(totalFrames.value, fps.value));
const isExporting = computed(() => exportController.value !== null);
const canPlayTimeline = computed(() => snapshot.value.duration > 0 && (!transcriptPreEditPreviewActive.value || transcriptPreEditSpans.value.length > 0));
const selectedExportFormat = computed(
  () => EXPORT_FORMAT_OPTIONS.find((option) => option.id === exportSettings.value.format) ?? EXPORT_FORMAT_OPTIONS[0],
);
const selectedExportSize = computed(() => {
  const preset = EXPORT_SIZE_OPTIONS.find((option) => option.id === exportSettings.value.sizePreset) ?? EXPORT_SIZE_OPTIONS[0];
  return {
    width: preset.width ?? timeline.value.settings.width,
    height: preset.height ?? timeline.value.settings.height,
  };
});
const selectedAiClipExportFormat = computed(
  () => EXPORT_FORMAT_OPTIONS.find((option) => option.id === aiClipExportSettings.value.format) ?? EXPORT_FORMAT_OPTIONS[0],
);
const selectedAiClipExportSize = computed(() => {
  const preset = EXPORT_SIZE_OPTIONS.find((option) => option.id === aiClipExportSettings.value.sizePreset) ?? EXPORT_SIZE_OPTIONS[0];
  return {
    width: preset.width ?? timeline.value.settings.width,
    height: preset.height ?? timeline.value.settings.height,
  };
});
const exportDownloadName = computed(() => `dexter-frame-export.${selectedExportFormat.value.extension}`);
const projectStatusLabel = computed(() =>
  hasUnsavedChanges.value && projectStatus.value !== 'Unsaved changes'
    ? `${projectStatus.value} - Unsaved changes`
    : projectStatus.value,
);

function importFromFileInput(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files) {
    void importFiles(input.files);
  }
  input.value = '';
}

function importTranscriptFromFileInput(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  if (file) {
    void importTranscriptFile(file);
  }
  input.value = '';
}

function defaultGuidedFastAiClipMakerStep(): GuidedFastAiClipMakerStepId {
  if (hasFastAiClipMakerCandidates.value) {
    return 'review';
  }

  return hasCompletedSelectedTranscript.value ? 'generation' : 'transcription';
}

function defaultGuidedFastAiEditorStep(): GuidedFastAiEditorStepId {
  if (hasGuidedFastAiEditorReviewContent.value) {
    return 'review';
  }

  return hasCompletedSelectedTranscript.value ? 'edit' : 'transcription';
}

function goToGuidedFastAiClipMakerStep(stepId: GuidedFastAiClipMakerStepId) {
  if (stepId === 'generation' && !hasCompletedSelectedTranscript.value) {
    projectStatus.value = 'Complete transcription before AI settings';
    guidedFastAiClipMakerStep.value = 'transcription';
    return;
  }

  if (stepId === 'review' && !hasFastAiClipMakerCandidates.value) {
    projectStatus.value = 'Generate clips before review';
    guidedFastAiClipMakerStep.value = hasCompletedSelectedTranscript.value ? 'generation' : 'transcription';
    return;
  }

  guidedFastAiClipMakerStep.value = stepId;
  if (stepId === 'review') {
    ensureGuidedFastAiClipMakerReviewPreview();
  }
}

function goToGuidedFastAiEditorStep(stepId: GuidedFastAiEditorStepId) {
  if (stepId === 'edit' && !hasCompletedSelectedTranscript.value) {
    projectStatus.value = 'Complete transcription before AI editing';
    guidedFastAiEditorStep.value = 'transcription';
    return;
  }

  if (stepId === 'review' && !hasGuidedFastAiEditorReviewContent.value) {
    projectStatus.value = 'Generate or use edit highlights before review';
    guidedFastAiEditorStep.value = hasCompletedSelectedTranscript.value ? 'edit' : 'transcription';
    return;
  }

  guidedFastAiEditorStep.value = stepId;
}

async function continueGuidedTranscriptionStep() {
  if (hasCompletedSelectedTranscript.value) {
    if (isGuidedFastAiEditor.value) {
      goToGuidedFastAiEditorStep('edit');
    } else {
      goToGuidedFastAiClipMakerStep('generation');
    }
    return;
  }

  const transcript = await startTranscription();
  await nextTick();
  if (transcript?.status === 'completed' || hasCompletedSelectedTranscript.value) {
    if (isGuidedFastAiEditor.value) {
      goToGuidedFastAiEditorStep('edit');
    } else {
      goToGuidedFastAiClipMakerStep('generation');
    }
  }
}

async function generateGuidedFastAiClips() {
  if (!hasCompletedSelectedTranscript.value) {
    goToGuidedFastAiClipMakerStep('transcription');
    return;
  }

  await startFastAiClipMakerRun();
  await nextTick();
  if (hasFastAiClipMakerCandidates.value) {
    goToGuidedFastAiClipMakerStep('review');
  }
}

async function generateGuidedFastAiEditorProposal() {
  if (!hasCompletedSelectedTranscript.value) {
    goToGuidedFastAiEditorStep('transcription');
    return;
  }

  await startAiEditProposal();
  await nextTick();
  if (aiEditProposal.value) {
    goToGuidedFastAiEditorStep('review');
  }
}

async function useGuidedFastAiEditorProposal() {
  const highlightedCount = useAiEditProposal();
  if (highlightedCount > 0) {
    await persistCurrentProjectToBrowser('AI edit highlights saved');
    await nextTick();
    goToGuidedFastAiEditorStep('review');
  }
}

async function applyGuidedFastAiEditorEdit() {
  const timelineChanged = applyTranscriptPreEdit();
  if (timelineChanged) {
    await persistCurrentProjectToBrowser('AI edit applied');
  }
}

async function clearGuidedFastAiEditorHighlights() {
  const highlightsCleared = clearSelectedTranscriptSelections();
  if (highlightsCleared) {
    await persistCurrentProjectToBrowser('AI edit highlights cleared');
  }
}

function ensureGuidedFastAiClipMakerReviewPreview() {
  const run = activeFastAiClipMakerRun.value;
  if (!run) {
    return;
  }

  const currentCandidate = run.candidates.find((candidate) => candidate.id === aiClipPreviewCandidateId.value && candidate.reviewState !== 'deleted');
  if (aiClipPreviewSource.value === 'fast-ai-clip-maker' && currentCandidate) {
    return;
  }

  const candidate = run.candidates.find((item) => item.reviewState === 'accepted') ?? run.candidates.find((item) => item.reviewState !== 'deleted');
  if (candidate) {
    previewFastAiClipMakerCandidate({ runId: run.id, candidateId: candidate.id });
  }
}

async function importFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList);
  for (const file of files) {
    try {
      await importFile(file);
    } catch (error) {
      projectStatus.value = `Could not import ${file.name}: ${mediaImportErrorMessage(error)}`;
    }
  }
}

async function importFile(file: File) {
  const kind = file.type.startsWith('audio') ? 'audio' : file.type.startsWith('image') ? 'image' : 'video';
  const url = URL.createObjectURL(file);
  objectUrls.add(url);

  projectStatus.value = `Importing ${file.name}`;
  try {
    const [metadata, mediaHash] = await Promise.all([readMediaMetadata(url, kind), computeMediaHashOffMainThread(file)]);
    const asset = engine.addMediaAsset({
      kind,
      name: file.name,
      src: url,
      duration: metadata.duration,
      intrinsicWidth: metadata.width,
      intrinsicHeight: metadata.height,
      metadata: {
        mediaHash,
        size: file.size,
        type: file.type,
        localObjectUrl: true,
      },
    });

    const viewAsset = toViewAsset(asset);
    assetFiles.set(asset.id, file);
    resetTranscriptEditPreview();
    clearActiveAiEditProposalState();
    clearActiveAiClipProposalState();
    selectedMediaAssetId.value = asset.id;
    if (viewAsset && (kind === 'video' || kind === 'audio')) {
      addClipForAsset(viewAsset);
      if (isDraftProject.value) {
        await persistCurrentProjectToBrowser('Saved in browser');
      }
      await promptForReusableTranscriptAfterMediaImport(viewAsset, file, mediaHash);
    }
  } catch (error) {
    objectUrls.delete(url);
    URL.revokeObjectURL(url);
    throw error;
  }
}

function addClipForAsset(asset: EditorAsset) {
  const trackId = asset.kind === 'audio' ? AUDIO_PRIMARY_TRACK_ID : VIDEO_PRIMARY_TRACK_ID;
  const start = appendStartForTrack(trackId);

  const clip = engine.addClip({
    assetId: asset.id,
    trackId,
    name: asset.name,
    start,
    duration: Math.max(asset.duration || 5, 1 / fps.value),
    sourceStart: 0,
  });

  engine.selectClip(clip.id);
  engine.setPlayheadTime(clip.start);
  selectedMediaAssetId.value = asset.id;
}

function selectMediaAsset(asset: EditorAsset) {
  if (selectedMediaAssetId.value !== asset.id) {
    resetTranscriptEditPreview();
  }
  selectedMediaAssetId.value = asset.id;
  restoreSavedAiEditProposalForSelection();
  syncAiClipStateForPanelVisibility();
}

function selectClip(clipId: string) {
  const clip = findEngineClip(clipId);
  if (clip) {
    if (selectedMediaAssetId.value !== clip.assetId) {
      resetTranscriptEditPreview();
    }
    selectedMediaAssetId.value = clip.assetId;
    restoreSavedAiEditProposalForSelection();
  }
  engine.selectClip(clipId);
  syncAiClipStateForPanelVisibility();
}

function seek(frame: number) {
  engine.setPlayheadTime(framesToSeconds(clamp(Math.round(frame), 0, totalFrames.value), fps.value));
  if (isPlaying.value) {
    startTransportClock();
  }
}

function updatePlaybackState(nextValue: boolean) {
  if (nextValue && !canPlayTimeline.value) {
    return;
  }

  if (nextValue) {
    stopAiClipPreviewPlayback();
  }

  if (nextValue && transcriptPreEditPreviewActive.value) {
    const previewStart = transcriptPreEditStartForTime(playheadTime.value);
    if (previewStart === null) {
      return;
    }
    engine.setPlayheadTime(previewStart);
  }

  isPlaying.value = nextValue;
  timelineAudio.sync(playheadTime.value, nextValue);
  if (nextValue) {
    startTransportClock();
    return;
  }

  stopTransportClock();
}

function updateFromPreview(sourceSeconds: number) {
  if (isPlaying.value) {
    return;
  }

  const active = activeVideo.value;
  if (!active) {
    return;
  }

  const sourceEnd = active.clip.sourceStart + active.clip.duration;
  if (sourceSeconds >= sourceEnd) {
    engine.setPlayheadTime(active.clip.start + active.clip.duration);
    isPlaying.value = false;
    timelineAudio.stop();
    stopTransportClock();
    return;
  }

  const nextTime = active.clip.start + sourceSeconds - active.clip.sourceStart;
  engine.setPlayheadTime(clamp(nextTime, active.clip.start, active.clip.start + active.clip.duration));
}

function previewAiClipCandidateRange(payload: { candidateId: string; sourceTime?: number; start?: number; end?: number }) {
  const candidate = aiClipProposal.value?.clips.find((clip) => clip.id === payload.candidateId);
  if (!candidate) {
    return;
  }

  const sourceTime = payload.sourceTime ?? payload.start ?? candidate.sourceRanges[0]?.start ?? 0;
  updatePlaybackState(false);
  stopTransportClock();
  timelineAudio.stop();
  aiClipPreviewCandidateId.value = candidate.id;
  aiClipPreviewSource.value = 'ai-clip';
  aiClipPreviewTime.value = localAiClipPreviewTimeForSource(candidate, sourceTime);
  updateAiClipPreviewPlaybackState(true);
  projectStatus.value = `Previewing ${candidate.title}`;
}

function updateAiClipPreviewPlaybackState(nextValue: boolean) {
  if (nextValue && !canPlayAiClipPreview.value) {
    return;
  }

  isAiClipPreviewPlaying.value = nextValue;
  if (nextValue) {
    startAiClipPreviewClock();
    return;
  }

  stopAiClipPreviewClock();
}

function updateAiClipPreviewFromSource(sourceSeconds: number) {
  if (isAiClipPreviewPlaying.value) {
    return;
  }

  const previewProject = aiClipPreviewProject.value;
  if (!previewProject) {
    return;
  }

  const active = findActiveClips(previewProject, aiClipPreviewTime.value)
    .filter(({ track }) => track.kind === 'video' && !track.hidden && !track.muted)
    .sort((a, b) => b.trackIndex - a.trackIndex || a.clip.start - b.clip.start)[0];
  if (!active) {
    return;
  }

  const sourceEnd = active.clip.sourceStart + active.clip.duration;
  if (sourceSeconds >= sourceEnd) {
    aiClipPreviewTime.value = clamp(active.clip.start + active.clip.duration, 0, aiClipPreviewDuration.value);
    updateAiClipPreviewPlaybackState(false);
    return;
  }

  const nextTime = active.clip.start + sourceSeconds - active.clip.sourceStart;
  aiClipPreviewTime.value = clamp(nextTime, active.clip.start, active.clip.start + active.clip.duration);
}

function stopAiClipPreviewPlayback() {
  isAiClipPreviewPlaying.value = false;
  stopAiClipPreviewClock();
}

function clearAiClipPreview() {
  stopAiClipPreviewPlayback();
  aiClipPreviewCandidateId.value = null;
  aiClipPreviewSource.value = null;
  aiClipPreviewTime.value = 0;
}

function syncAiClipStateForPanelVisibility() {
  if (clipsSectionVisible.value) {
    restoreSavedAiClipProposalForSelection();
    return;
  }

  clearAiClipPreview();
}

function moveClip(payload: { clipId: string; startFrame: number; trackId?: string }) {
  try {
    engine.moveClip(payload.clipId, {
      start: framesToSeconds(payload.startFrame, fps.value),
      trackId: payload.trackId,
    });
  } catch {
    // Dragging across incompatible tracks should not interrupt editing.
  }
}

function trimClip(payload: { clipId: string; edge: 'start' | 'end'; frame: number }) {
  const clip = findEngineClip(payload.clipId);
  if (!clip) {
    return;
  }

  const requestedTime = framesToSeconds(payload.frame, fps.value);
  const minDuration = Math.min(MIN_INTERACTIVE_CLIP_SECONDS, Math.max(1 / fps.value, clip.duration / 2));

  try {
    if (payload.edge === 'start') {
      const earliestStart = Math.max(0, clip.start - clip.sourceStart);
      const latestStart = clip.start + clip.duration - minDuration;
      engine.trimClip(payload.clipId, {
        start: clamp(requestedTime, earliestStart, latestStart),
        minDuration,
      });
      return;
    }

    const assetDuration = project.value.mediaAssets[clip.assetId]?.duration;
    const sourceEndLimit = assetDuration ?? clip.sourceStart + clip.duration;
    const earliestEnd = clip.start + minDuration;
    const latestEnd = clip.start + Math.max(minDuration, sourceEndLimit - clip.sourceStart);
    engine.trimClip(payload.clipId, {
      end: clamp(requestedTime, earliestEnd, latestEnd),
      minDuration,
    });
  } catch {
    // Pointer trimming can generate transient invalid values at drag extremes.
  }
}

function splitSelectedClip() {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  const clip = findEngineClip(clipId);
  const splitTime = playheadTime.value;
  if (!clip || splitTime <= clip.start + 0.5 || splitTime >= clip.start + clip.duration - 0.5) {
    return;
  }

  const [, rightClip] = engine.splitClip({ clipId, time: splitTime, minDuration: 0.5 });
  engine.selectClip(rightClip.id);
}

function updateSelectedTransform(transform: TransformState) {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  try {
    engine.setClipTransform(clipId, {
      x: transform.x,
      y: transform.y,
      scaleX: transform.scale,
      scaleY: transform.scale,
      rotation: transform.rotation,
    });
    engine.setClipCrop(clipId, {
      top: transform.cropTop,
      right: transform.cropRight,
      bottom: transform.cropBottom,
      left: transform.cropLeft,
    });
  } catch {
    // Inspector sliders can briefly emit invalid crop combinations while dragging.
  }
}

function updateSelectedAudio(payload: { volume: number; muted: boolean }) {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  engine.setClipVolume(clipId, payload.volume);
  engine.setClipMuted(clipId, payload.muted);
}

function removeSelectedClip() {
  const clipId = selectedClipId.value;
  if (!clipId) {
    return;
  }

  engine.removeClip(clipId);
}

function newTimelineLayer() {
  const firstVideoTrackIndex = timeline.value.tracks.findIndex((track) => track.kind === 'video');
  const track = engine.addTrack({
    kind: 'video',
    name: nextVideoLayerName(),
    index: firstVideoTrackIndex === -1 ? timeline.value.tracks.length : firstVideoTrackIndex,
  });

  projectStatus.value = `Added layer ${track.name}`;
}

function nextVideoLayerName() {
  const existingNames = new Set(timeline.value.tracks.filter((track) => track.kind === 'video').map((track) => track.name));
  let index = existingNames.size + 1;
  while (existingNames.has(`V${index}`)) {
    index += 1;
  }

  return `V${index}`;
}

function deleteSelectedLayer() {
  const clipId = selectedClipId.value;
  if (!clipId) {
    projectStatus.value = 'Select a clip to delete its layer';
    return;
  }

  const track = findEngineTrackForClip(clipId);
  if (!track) {
    projectStatus.value = 'Selected clip layer not found';
    return;
  }

  if (track.clips.length > 0 && !window.confirm(`Delete layer "${track.name}" and its ${track.clips.length} clip(s)?`)) {
    return;
  }

  try {
    const removedTrack = engine.removeTrack(track.id);
    projectStatus.value = `Deleted layer ${removedTrack.name}`;
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

async function openProjects() {
  if (hasUnsavedChanges.value && !window.confirm('Leave this project with unsaved changes?')) {
    return;
  }

  await router.push({ name: 'projects' });
}

async function newProject() {
  await openProjects();
}

async function openFullEditor() {
  if (isDraftProject.value) {
    projectStatus.value = 'Import a video or audio source before opening this project in the full editor';
    return;
  }

  await router.push({ name: 'project', params: { id: project.value.id } });
}

async function saveProject() {
  await persistCurrentProjectToBrowser('Saved in browser');
}

async function persistCurrentProjectToBrowser(status: string): Promise<boolean> {
  if (isDraftProject.value && !hasVideoOrAudioSourceAsset(project.value)) {
    projectStatus.value = 'Import a video or audio source before saving this project';
    return false;
  }

  const wasDraftProject = isDraftProject.value;
  try {
    const coverImageDataUrl = await generateCoverForProjectSave(project.value);
    await saveProjectToBrowser(project.value, assetFiles, { coverImageDataUrl });
    isDraftProject.value = false;
    markProjectClean(status);
    if (wasDraftProject) {
      await replaceDraftRouteWithPersistedProject();
    }
    return true;
  } catch (error) {
    projectStatus.value = errorMessage(error);
    return false;
  }
}

async function loadSavedProject(projectId?: ProjectId, options: { confirmDiscard?: boolean } = {}) {
  try {
    if (options.confirmDiscard !== false && hasUnsavedChanges.value && !window.confirm('Discard unsaved changes and open a saved project?')) {
      return;
    }

    const loadedProject = await loadProjectFromBrowser(projectId);
    if (!loadedProject) {
      projectStatus.value = 'No saved project';
      return;
    }

    resetEditorSessionForProjectChange();

    const mediaAssets = { ...loadedProject.project.mediaAssets };
    for (const persistedAsset of loadedProject.assets) {
      const asset = mediaAssets[persistedAsset.assetId];
      if (!asset) {
        continue;
      }

      const objectUrl = URL.createObjectURL(persistedAsset.blob);
      objectUrls.add(objectUrl);
      assetFiles.set(persistedAsset.assetId, persistedAsset.blob);
      mediaAssets[persistedAsset.assetId] = {
        ...asset,
        src: objectUrl,
        metadata: {
          ...asset.metadata,
          size: persistedAsset.blob.size,
          type: persistedAsset.type,
          localObjectUrl: true,
        },
      };
    }

    engine.replaceProject({
      ...loadedProject.project,
      mediaAssets,
    });
    applyWorkspacePreset(workspacePresetFromMetadata(loadedProject.project.metadata));
    resetTranscriptEditPreview();
    clearActiveAiClipProposalState();
    selectedMediaAssetId.value = selectedClip.value?.assetId ?? loadedProject.project.mediaAssetOrder[0] ?? null;
    restoreSavedAiEditProposalForSelection();
    syncAiClipStateForPanelVisibility();
    isDraftProject.value = false;
    markProjectClean('Loaded from browser');
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function createDraftProjectFromRoute(options: { confirmDiscard?: boolean } = {}) {
  if (options.confirmDiscard !== false && hasUnsavedChanges.value && !window.confirm('Discard unsaved changes and start a new project?')) {
    return;
  }

  resetEditorSessionForProjectChange();
  const workspaceType = draftWorkspaceTypeFromRoute();
  const draftProject = createDefaultEditorProject({
    name: `${workspaceTypeLabel(workspaceType)} Project`,
    workspaceType,
  });

  engine.replaceProject(draftProject);
  applyWorkspacePreset(workspacePresetFromMetadata(draftProject.metadata));
  resetTranscriptEditPreview();
  clearActiveAiClipProposalState();
  clearActiveAiEditProposalState();
  selectedMediaAssetId.value = null;
  isDraftProject.value = true;
  markProjectClean('Unsaved');
}

function resetEditorSessionForProjectChange() {
  stopTransportClock();
  stopAiClipPreviewPlayback();
  timelineAudio.stop();
  isPlaying.value = false;
  for (const url of objectUrls) {
    URL.revokeObjectURL(url);
  }
  objectUrls.clear();
  assetFiles.clear();
}

async function replaceDraftRouteWithPersistedProject() {
  const routeName = routeNameForWorkspaceType(projectWorkspaceTypeFromMetadata(project.value.metadata));
  const routeSyncKeyToIgnore = `${routeName}:${project.value.id}:`;
  ignoredRouteSyncKey = routeSyncKeyToIgnore;
  try {
    await router.replace({ name: routeName, params: { id: project.value.id } });
  } catch (error) {
    if (ignoredRouteSyncKey === routeSyncKeyToIgnore) {
      ignoredRouteSyncKey = null;
    }
    throw error;
  }
}

function hasVideoOrAudioSourceAsset(sourceProject: EditorProject) {
  return sourceProject.mediaAssetOrder.some((assetId) => {
    const asset = sourceProject.mediaAssets[assetId];
    return asset?.kind === 'video' || asset?.kind === 'audio';
  });
}

function routeProjectId(): ProjectId | undefined {
  const id = route.params.id;
  return typeof id === 'string' && id.trim() ? id : undefined;
}

function isNewProjectRoute() {
  return route.name === 'project-new' || route.name === 'fast-ai-clip-maker-new' || route.name === 'fast-ai-editor-new';
}

async function syncProjectFromRoute(options: { confirmDiscard?: boolean } = {}) {
  if (isNewProjectRoute()) {
    createDraftProjectFromRoute(options);
    return;
  }

  const projectId = routeProjectId();
  if (projectId) {
    await loadSavedProject(projectId, options);
  }
}

function routeSyncKey() {
  const workspaceType = route.query['workspace-type'];
  const workspaceTypeValue = Array.isArray(workspaceType) ? workspaceType.join(',') : workspaceType ?? '';
  return `${String(route.name)}:${routeProjectId() ?? ''}:${workspaceTypeValue}`;
}

function draftWorkspaceTypeFromRoute(): ProjectWorkspaceType {
  if (route.name === 'fast-ai-clip-maker-new') {
    return 'fast ai clip maker';
  }

  if (route.name === 'fast-ai-editor-new') {
    return 'fast ai editor';
  }

  const workspaceType = route.query['workspace-type'];
  const workspaceTypeValue = Array.isArray(workspaceType) ? workspaceType[0] : workspaceType;
  return isStandardProjectWorkspaceType(workspaceTypeValue) ? workspaceTypeValue : 'editing';
}

function projectWorkspaceTypeFromMetadata(metadata: Readonly<Record<string, unknown>> | undefined): ProjectWorkspaceType | undefined {
  const workspaceType = metadata?.workspaceType;
  if (isProjectWorkspaceType(workspaceType)) {
    return workspaceType;
  }

  switch (metadata?.workspacePreset) {
    case 'fast-ai-clip-maker':
      return 'fast ai clip maker';
    case 'fast-ai-editor':
      return 'fast ai editor';
    default:
      return undefined;
  }
}

function isStandardProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return value === 'editing' || value === 'ai editing' || value === 'captions' || value === 'clipping';
}

function isProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return (
    value === 'editing' ||
    value === 'ai editing' ||
    value === 'captions' ||
    value === 'clipping' ||
    value === 'fast ai clip maker' ||
    value === 'fast ai editor'
  );
}

function workspaceTypeLabel(workspaceType: ProjectWorkspaceType) {
  switch (workspaceType) {
    case 'ai editing':
      return 'AI Editing';
    case 'captions':
      return 'Captions';
    case 'clipping':
      return 'Clipping';
    case 'fast ai clip maker':
      return 'Fast AI Clip Maker';
    case 'fast ai editor':
      return 'Fast AI Editor';
    case 'editing':
    default:
      return 'Editing';
  }
}

function routeNameForWorkspaceType(workspaceType: ProjectWorkspaceType | undefined) {
  switch (workspaceType) {
    case 'fast ai clip maker':
      return 'fast-ai-clip-maker';
    case 'fast ai editor':
      return 'fast-ai-editor';
    default:
      return 'project';
  }
}

function openExportDialog() {
  exportOpen.value = true;
  exportError.value = null;
}

function closeExportDialog() {
  if (isExporting.value) {
    return;
  }

  exportOpen.value = false;
}

function updateExportSettings(settings: ExportSettings) {
  const previousSettings = exportSettings.value;
  exportSettings.value =
    settings.format !== previousSettings.format
      ? {
          ...settings,
          quality: settings.format === 'mp4-high-quality' ? 'high' : 'draft',
          fps: 30,
          bitrate:
            settings.format === 'mp4-high-quality'
              ? EXPORT_QUALITY_BITRATES.high
              : EXPORT_QUALITY_BITRATES.draft,
        }
      : settings.quality === previousSettings.quality
        ? settings
        : {
            ...settings,
            bitrate: EXPORT_QUALITY_BITRATES[settings.quality],
          };
  if (!isExporting.value) {
    resetExportResult();
  }
}

function updateAiClipExportSettings(settings: ExportSettings) {
  const previousSettings = aiClipExportSettings.value;
  aiClipExportSettings.value =
    settings.format !== previousSettings.format
      ? {
          ...settings,
          quality: settings.format === 'mp4-high-quality' ? 'high' : 'draft',
          fps: 30,
          bitrate:
            settings.format === 'mp4-high-quality'
              ? EXPORT_QUALITY_BITRATES.high
              : EXPORT_QUALITY_BITRATES.draft,
        }
      : settings.quality === previousSettings.quality
        ? settings
        : {
            ...settings,
            bitrate: EXPORT_QUALITY_BITRATES[settings.quality],
          };
  if (!isAiClipExporting.value) {
    resetAiClipExportProgress();
  }
}

async function startExport() {
  if (isExporting.value || snapshot.value.duration <= 0) {
    return;
  }

  resetExportResult();
  isPlaying.value = false;
  timelineAudio.stop();
  stopTransportClock();
  exportPhase.value = 'Preparing';
  const controller = new AbortController();
  exportController.value = controller;
  const exportDimensions = selectedExportSize.value;
  const exportFormat = selectedExportFormat.value;

  try {
    const result = await exportFormat.exporter.export(project.value, {
      width: exportDimensions.width,
      height: exportDimensions.height,
      fps: exportSettings.value.fps,
      bitrate: exportSettings.value.bitrate,
      videoBitrate: exportSettings.value.bitrate,
      mimeType: exportFormat.mimeType,
      signal: controller.signal,
      onProgress: updateExportProgress,
    });

    exportUrl.value = URL.createObjectURL(result.blob);
    exportSize.value = result.blob.size;
    exportAudioIncluded.value = result.audioIncluded;
    exportProgress.value = 1;
    exportPhase.value = 'Ready';
  } catch (error) {
    exportError.value = error instanceof DOMException && error.name === 'AbortError' ? 'Export cancelled.' : errorMessage(error);
    exportPhase.value = 'Stopped';
  } finally {
    exportController.value = null;
  }
}

function cancelExport() {
  exportController.value?.abort();
}

function updateTranscriptionProvider(providerId: TranscriptionProviderId) {
  transcriptionProviderId.value = providerId;
  transcriptionProgress.value = null;
  transcriptionError.value = null;

  const provider = getTranscriptionProvider(providerId).capabilities;
  if (!provider.supportsSpeakerDiarization) {
    transcriptionSpeakerDiarization.value = false;
    transcriptionExpectedSpeakers.value = null;
  }
  if (!provider.supportsPrompt) {
    transcriptionPrompt.value = '';
  }

  if (apiKeyVaultSession.isUnlocked()) {
    void loadTranscriptionApiKeyFromVault(providerId);
  }
}

function updateTranscriptionApiKey(apiKey: string) {
  transcriptionApiKeys.value = {
    ...transcriptionApiKeys.value,
    [transcriptionProviderId.value]: apiKey,
  };
}

function updateAiEditProvider(providerId: ChatCompletionsProviderId | string) {
  const preset = getChatCompletionsProviderPreset(providerId);
  const modelPreset = findChatCompletionsModelPreset(preset.id, preset.defaultModel);
  aiEditProviderId.value = preset.id;
  aiEditBaseUrl.value = preset.baseUrl;
  aiEditModel.value = preset.defaultModel;
  aiEditContextWindowTokens.value = modelPreset?.contextWindowTokens ?? preset.defaultContextWindowTokens ?? null;
  aiEditMaxCompletionTokens.value = defaultAiEditMaxCompletionTokens(preset, modelPreset);
  aiEditError.value = null;
  aiClipError.value = null;
  fastAiClipMakerError.value = null;
  if (apiKeyVaultSession.isUnlocked()) {
    void loadAiEditApiKeyFromVault(preset.id);
  }
}

function updateAiEditModel(model: string) {
  aiEditModel.value = model;
  const modelPreset = findChatCompletionsModelPreset(aiEditProviderId.value, model);
  if (!modelPreset) {
    return;
  }

  aiEditBaseUrl.value = selectedAiEditProvider.value.baseUrl;
  aiEditContextWindowTokens.value = modelPreset.contextWindowTokens ?? selectedAiEditProvider.value.defaultContextWindowTokens ?? null;
  aiEditMaxCompletionTokens.value = defaultAiEditMaxCompletionTokens(selectedAiEditProvider.value, modelPreset);
}

function updateAiEditApiKey(apiKey: string) {
  aiEditApiKeys.value = {
    ...aiEditApiKeys.value,
    [aiEditProviderId.value]: apiKey,
  };
}

function defaultAiEditMaxCompletionTokens(
  provider: ReturnType<typeof getChatCompletionsProviderPreset>,
  modelPreset?: ChatCompletionsModelPreset,
) {
  const defaultMaxCompletionTokens =
    modelPreset?.defaultMaxCompletionTokens ?? provider.defaultMaxCompletionTokens ?? AI_EDIT_DEFAULT_MAX_COMPLETION_TOKENS;
  const normalized = normalizeAiEditMaxCompletionTokens(defaultMaxCompletionTokens);
  return modelPreset?.maxOutputTokens ? Math.min(normalized, modelPreset.maxOutputTokens) : normalized;
}

async function refreshApiKeyVaultStatus() {
  try {
    const status = await apiKeyVaultSession.getStatus();
    apiKeyVaultHasVault.value = status.exists;
    apiKeyVaultUnlocked.value = status.unlocked;
    apiKeyVaultCredentials.value = status.credentials;
  } catch (error) {
    apiKeyVaultError.value = errorMessage(error);
  }
}

async function openApiKeyVault(kind: ApiKeyVaultContext['kind']) {
  apiKeyVaultContext.value = { kind };
  apiKeyVaultError.value = null;
  apiKeyVaultOpen.value = true;
  await refreshApiKeyVaultStatus();
}

async function createVault(password: string) {
  await runApiKeyVaultAction(async () => {
    await apiKeyVaultSession.create(password);
  });
}

async function unlockVault(password: string) {
  await runApiKeyVaultAction(async () => {
    await apiKeyVaultSession.unlock(password);
    await loadAiEditApiKeyFromVault(aiEditProviderId.value);
    await loadTranscriptionApiKeyFromVault(transcriptionProviderId.value);
  });
}

async function lockVault() {
  apiKeyVaultSession.lock();
  await refreshApiKeyVaultStatus();
}

async function clearVault() {
  if (!window.confirm('Clear all locally saved API keys? This cannot be undone.')) {
    return;
  }

  await runApiKeyVaultAction(async () => {
    await apiKeyVaultSession.clearVault();
  });
}

async function saveCurrentApiKeyToVault(credential: ApiKeyVaultCredentialTarget) {
  await runApiKeyVaultAction(async () => {
    const apiKey = apiKeyVaultCurrentApiKey.value;
    await apiKeyVaultSession.saveCredential({
      ...credential,
      apiKey,
    });
    if (credential.scope === 'transcription') {
      const providerId =
        credential.providerId === 'openai-whisper' || credential.providerId === 'assemblyai'
          ? credential.providerId
          : transcriptionProviderId.value;
      lastSavedTranscriptionApiKeyVaultFingerprint = transcriptionApiKeyVaultFingerprint(providerId, apiKey);
      transcriptionApiKeyVaultSaveStatus.value = 'Saved to vault.';
    }
    projectStatus.value = 'API key saved to local vault';
  });
}

async function saveCurrentAiEditApiKeyToVault() {
  apiKeyVaultContext.value = { kind: 'llm' };
  await saveCurrentApiKeyToVault(currentAiEditVaultCredentialTarget());
}

async function saveCurrentTranscriptionApiKeyToVault() {
  apiKeyVaultContext.value = { kind: 'transcription' };
  await saveCurrentApiKeyToVault(currentTranscriptionVaultCredentialTarget());
  lastSavedTranscriptionApiKeyVaultFingerprint = transcriptionApiKeyVaultFingerprint();
  transcriptionApiKeyVaultSaveStatus.value = 'Saved to vault.';
}

async function loadAiEditApiKeyFromVault(providerId: ChatCompletionsProviderId | string) {
  if (!apiKeyVaultSession.isUnlocked()) {
    return;
  }

  try {
    const credential = await apiKeyVaultSession.loadCredential(`llm:${providerId}`);
    if (credential.scope !== 'llm') {
      return;
    }
    aiEditApiKeys.value = {
      ...aiEditApiKeys.value,
      [providerId]: credential.apiKey,
    };
  } catch {
    // Missing provider keys are normal; do not surface a vault error for auto-load.
  }
}

async function loadTranscriptionApiKeyFromVault(providerId: TranscriptionProviderId) {
  if (!apiKeyVaultSession.isUnlocked()) {
    return;
  }

  try {
    const credential = await apiKeyVaultSession.loadCredential(`transcription:${providerId}`);
    if (credential.scope !== 'transcription') {
      return;
    }
    transcriptionApiKeys.value = {
      ...transcriptionApiKeys.value,
      [providerId]: credential.apiKey,
    };
    lastSavedTranscriptionApiKeyVaultFingerprint = transcriptionApiKeyVaultFingerprint(providerId, credential.apiKey);
    transcriptionApiKeyVaultSaveStatus.value = 'Loaded from vault.';
  } catch {
    // Missing provider keys are normal; do not surface a vault error for auto-load.
  }
}

function currentAiEditVaultCredentialTarget(): ApiKeyVaultCredentialTarget {
  return {
    id: `llm:${aiEditProviderId.value}`,
    label: `${selectedAiEditProvider.value.label} API key`,
    scope: 'llm',
    providerId: aiEditProviderId.value,
    metadata: {
      providerLabel: selectedAiEditProvider.value.label,
      baseUrl: aiEditBaseUrl.value,
      model: aiEditModel.value,
    },
  };
}

function currentTranscriptionVaultCredentialTarget(): ApiKeyVaultCredentialTarget {
  return {
    id: `transcription:${transcriptionProviderId.value}`,
    label: `${selectedTranscriptionProvider.value.capabilities.label} API key`,
    scope: 'transcription',
    providerId: transcriptionProviderId.value,
    metadata: {
      providerLabel: selectedTranscriptionProvider.value.capabilities.label,
    },
  };
}

function transcriptionApiKeyVaultFingerprint(providerId = transcriptionProviderId.value, apiKey = transcriptionApiKey.value) {
  return `${providerId}\n${apiKey.trim()}`;
}

function scheduleTranscriptionApiKeyVaultAutosave() {
  if (transcriptionApiKeyVaultAutosaveTimer !== null) {
    clearTimeout(transcriptionApiKeyVaultAutosaveTimer);
    transcriptionApiKeyVaultAutosaveTimer = null;
  }

  if (!apiKeyVaultSession.isUnlocked() || !transcriptionApiKey.value.trim()) {
    transcriptionApiKeyVaultSaveStatus.value = null;
    return;
  }

  const fingerprint = transcriptionApiKeyVaultFingerprint();
  if (fingerprint === lastSavedTranscriptionApiKeyVaultFingerprint) {
    transcriptionApiKeyVaultSaveStatus.value = 'Saved to vault.';
    return;
  }

  transcriptionApiKeyVaultSaveStatus.value = 'Autosaving to vault...';
  transcriptionApiKeyVaultAutosaveTimer = setTimeout(() => {
    transcriptionApiKeyVaultAutosaveTimer = null;
    void saveTranscriptionApiKeyToVaultSilently(fingerprint);
  }, API_KEY_VAULT_AUTOSAVE_DELAY_MS);
}

async function saveTranscriptionApiKeyToVaultSilently(expectedFingerprint: string) {
  if (!apiKeyVaultSession.isUnlocked() || !transcriptionApiKey.value.trim()) {
    transcriptionApiKeyVaultSaveStatus.value = null;
    return;
  }
  if (transcriptionApiKeyVaultFingerprint() !== expectedFingerprint) {
    scheduleTranscriptionApiKeyVaultAutosave();
    return;
  }

  try {
    await apiKeyVaultSession.saveCredential({
      ...currentTranscriptionVaultCredentialTarget(),
      apiKey: transcriptionApiKey.value,
    });
    lastSavedTranscriptionApiKeyVaultFingerprint = expectedFingerprint;
    transcriptionApiKeyVaultSaveStatus.value = 'Saved to vault.';
    projectStatus.value = 'Transcription API key saved to local vault';
    await refreshApiKeyVaultStatus();
  } catch (error) {
    transcriptionApiKeyVaultSaveStatus.value = 'Vault autosave failed.';
    apiKeyVaultError.value = errorMessage(error);
  }
}

async function useSavedApiKey(id: ApiKeyVaultCredentialId) {
  await runApiKeyVaultAction(async () => {
    const credential = await apiKeyVaultSession.loadCredential(id);
    if (credential.scope === 'transcription') {
      if (credential.providerId === 'openai-whisper' || credential.providerId === 'assemblyai') {
        updateTranscriptionProvider(credential.providerId);
      }
      updateTranscriptionApiKey(credential.apiKey);
      lastSavedTranscriptionApiKeyVaultFingerprint = transcriptionApiKeyVaultFingerprint(transcriptionProviderId.value, credential.apiKey);
      transcriptionApiKeyVaultSaveStatus.value = 'Loaded from vault.';
    } else if (credential.scope === 'llm') {
      updateAiEditProvider(credential.providerId ?? aiEditProviderId.value);
      updateAiEditApiKey(credential.apiKey);
      const baseUrl = typeof credential.metadata?.baseUrl === 'string' ? credential.metadata.baseUrl : '';
      const model = typeof credential.metadata?.model === 'string' ? credential.metadata.model : '';
      if (baseUrl) {
        aiEditBaseUrl.value = baseUrl;
      }
      if (model) {
        updateAiEditModel(model);
      }
    } else if (apiKeyVaultContext.value.kind === 'transcription') {
      updateTranscriptionApiKey(credential.apiKey);
      lastSavedTranscriptionApiKeyVaultFingerprint = transcriptionApiKeyVaultFingerprint(transcriptionProviderId.value, credential.apiKey);
      transcriptionApiKeyVaultSaveStatus.value = 'Loaded from vault.';
    } else {
      updateAiEditApiKey(credential.apiKey);
    }
    projectStatus.value = 'API key loaded from local vault';
  });
}

async function deleteSavedApiKey(id: ApiKeyVaultCredentialId) {
  await runApiKeyVaultAction(async () => {
    await apiKeyVaultSession.deleteCredential(id);
    projectStatus.value = 'Saved API key deleted';
  });
}

async function runApiKeyVaultAction(action: () => Promise<void>) {
  apiKeyVaultBusy.value = true;
  apiKeyVaultError.value = null;
  try {
    await action();
    await refreshApiKeyVaultStatus();
  } catch (error) {
    apiKeyVaultError.value = errorMessage(error);
  } finally {
    apiKeyVaultBusy.value = false;
  }
}

async function startTranscription(options: StartTranscriptionOptions = {}): Promise<TranscriptDocument | null> {
  if (isTranscribing.value) {
    return null;
  }

  const asset = selectedTranscriptionAsset.value;
  if (!asset || asset.kind === 'image') {
    transcriptionError.value = 'Select a video or audio asset.';
    return null;
  }

  const file = assetFiles.get(asset.id);
  if (!file) {
    transcriptionError.value = 'The original media blob is not available in this browser session.';
    return null;
  }

  let mediaHash: string;
  try {
    mediaHash = await ensureMediaHashForAsset(asset, file);
  } catch (error) {
    transcriptionError.value = errorMessage(error);
    return null;
  }

  let reuseChoice: TranscriptReuseChoice;
  try {
    reuseChoice = await promptForReusableTranscript(asset, file, mediaHash);
  } catch (error) {
    projectStatus.value = `Transcript reuse skipped: ${errorMessage(error)}`;
    reuseChoice = 'transcribe';
  }
  if (reuseChoice === null) {
    return null;
  }
  if (reuseChoice !== 'transcribe') {
    return reuseCachedTranscriptForAsset(reuseChoice, asset, file, mediaHash, 'Reused cached transcript');
  }

  if (!transcriptionApiKey.value.trim()) {
    transcriptionError.value = `${selectedTranscriptionProvider.value.capabilities.label} requires an API key.`;
    return null;
  }

  transcriptionError.value = null;
  transcriptionProgress.value = {
    jobId: createBrowserJobId('transcription'),
    phase: 'validating',
    progress: 0,
  };
  const jobId = transcriptionProgress.value.jobId;
  const controller = new AbortController();
  if (options.signal?.aborted) {
    transcriptionProgress.value = { jobId, phase: 'cancelled', progress: 0 };
    return null;
  }
  const abortTranscription = () => controller.abort();
  options.signal?.addEventListener('abort', abortTranscription, { once: true });
  transcriptionController.value = controller;
  updatePlaybackState(false);

  try {
    const transcriptionCapabilities = selectedTranscriptionProvider.value.capabilities;
    const wavChunking =
      transcriptionCapabilities.id === 'openai-whisper'
        ? {
            maxChunkBytes: Math.min(
              transcriptionCapabilities.maxUploadBytes ?? OPENAI_WHISPER_WAV_CHUNK_TARGET_BYTES,
              OPENAI_WHISPER_WAV_CHUNK_TARGET_BYTES,
            ),
            overlapSeconds: OPENAI_WHISPER_WAV_CHUNK_OVERLAP_SECONDS,
          }
        : undefined;
    const audioUpload = await prepareTranscriptionAudioUpload(
      {
        jobId,
        sourceAssetName: asset.name,
        sourceKind: asset.kind === 'audio' ? 'audio' : 'video',
        source: file,
        sourceDuration: asset.duration,
      },
      {
        signal: controller.signal,
        progressStart: 0.02,
        progressEnd: TRANSCRIPTION_AUDIO_PREPARATION_PROGRESS_END,
        wavChunking,
        onProgress: updateTranscriptionProgress,
      },
    );
    const providerTranscript = await transcribeWithProviderOffMain(
      selectedTranscriptionProvider.value.capabilities.id,
      {
        jobId,
        sourceAssetId: asset.id,
        sourceAssetName: asset.name,
        sourceDuration: asset.duration,
        file: audioUpload.file,
        chunks: audioUpload.chunks,
        apiKey: transcriptionApiKey.value,
        language: transcriptionLanguage.value.trim() || undefined,
        prompt: transcriptionPrompt.value.trim() || undefined,
        speakerDiarization: transcriptionSpeakerDiarization.value,
        expectedSpeakers: transcriptionExpectedSpeakers.value ?? undefined,
      },
      {
        signal: controller.signal,
        onProgress: (progress) => {
          updateTranscriptionProgress(mapProviderTranscriptionProgress(progress));
        },
      },
    );
    const transcript = withTranscriptStorageMetadata(providerTranscript, asset, file, mediaHash);

    await saveTranscriptDocumentForSelectedAsset(transcript, 'Transcription saved');
    transcriptionProgress.value = {
      jobId: transcript.id,
      phase: 'completed',
      progress: 1,
    };
    transcriptSearchQuery.value = '';
    clearActiveAiEditProposalState();
    clearActiveAiClipProposalState();
    return transcript;
  } catch (error) {
    transcriptionError.value = transcriptionErrorMessage(error);
    transcriptionProgress.value =
      error instanceof TranscriptionError && error.code === 'cancelled'
        ? { jobId: transcriptionProgress.value?.jobId ?? jobId, phase: 'cancelled', progress: transcriptionProgress.value?.progress ?? 0 }
        : { jobId: transcriptionProgress.value?.jobId ?? 'transcription', phase: 'failed', progress: transcriptionProgress.value?.progress ?? 0 };
    return null;
  } finally {
    options.signal?.removeEventListener('abort', abortTranscription);
    transcriptionController.value = null;
  }
}

function cancelTranscription() {
  transcriptionController.value?.abort();
}

async function promptForReusableTranscriptAfterMediaImport(
  asset: EditorAsset,
  file: File | Blob,
  mediaHash: string,
): Promise<TranscriptDocument | null> {
  if (asset.kind === 'image') {
    return null;
  }

  try {
    const reuseChoice = await promptForReusableTranscript(asset, file, mediaHash, 'import');
    if (reuseChoice === null || reuseChoice === 'transcribe') {
      return null;
    }

    return reuseCachedTranscriptForAsset(reuseChoice, asset, file, mediaHash, 'Reused cached transcript');
  } catch (error) {
    projectStatus.value = `Transcript reuse skipped: ${errorMessage(error)}`;
    return null;
  }
}

async function ensureMediaHashForAsset(asset: EditorAsset, file: File | Blob): Promise<string> {
  const existingHash = readAssetMediaHash(asset);
  if (existingHash) {
    return existingHash;
  }

  projectStatus.value = 'Fingerprinting media';
  const mediaHash = await computeMediaHashOffMainThread(file);
  const sourceAsset = project.value.mediaAssets[asset.id];
  if (!sourceAsset) {
    return mediaHash;
  }

  engine.replaceProject({
    ...project.value,
    mediaAssets: {
      ...project.value.mediaAssets,
      [asset.id]: {
        ...sourceAsset,
        metadata: {
          ...sourceAsset.metadata,
          mediaHash,
        },
      },
    },
    updatedAt: new Date().toISOString(),
  });
  return mediaHash;
}

function readAssetMediaHash(asset: EditorAsset | MediaAsset): string | undefined {
  const metadata = 'metadata' in asset ? asset.metadata : project.value.mediaAssets[asset.id]?.metadata;
  const mediaHash = metadata?.mediaHash;
  return typeof mediaHash === 'string' && mediaHash.trim() ? mediaHash : undefined;
}

async function promptForReusableTranscript(
  asset: EditorAsset,
  file: File | Blob,
  mediaHash: string,
  mode: TranscriptReusePromptMode = 'transcription',
): Promise<TranscriptReuseChoice> {
  const candidates = await listTranscriptCacheCandidates({ mediaHash });
  const usableCandidates = candidates.filter(
    (candidate) =>
      candidate.sourceAssetId !== selectedTranscript.value?.sourceAssetId ||
      candidate.id !== selectedTranscript.value?.id ||
      candidate.providerId !== selectedTranscript.value?.providerId,
  );

  if (usableCandidates.length === 0) {
    return 'transcribe';
  }

  transcriptReuseCandidates.value = usableCandidates;
  transcriptReusePromptMode.value = mode;
  projectStatus.value = `Found ${usableCandidates.length} reusable transcript${usableCandidates.length === 1 ? '' : 's'}`;
  return new Promise<TranscriptReuseChoice>((resolve) => {
    transcriptReuseResolver.value = resolve;
  }).finally(() => {
    if (assetFiles.get(asset.id) === file) {
      transcriptReuseCandidates.value = [];
      transcriptReuseResolver.value = null;
      transcriptReusePromptMode.value = 'transcription';
    }
  });
}

async function reuseCachedTranscriptForAsset(
  sourceTranscript: TranscriptDocument,
  asset: EditorAsset,
  file: File | Blob,
  mediaHash: string,
  status: string,
): Promise<TranscriptDocument> {
  const clonedTranscript = await cloneCachedTranscriptOffMain(sourceTranscript, {
    sourceAssetId: asset.id,
    sourceAssetName: asset.name,
    sourceDuration: asset.duration,
    mediaHash,
    sourceFileSize: file.size,
    sourceFileType: file.type,
  });
  await saveTranscriptDocumentForAsset(clonedTranscript, asset.id, status, { cache: false });
  transcriptionProgress.value = {
    jobId: clonedTranscript.id,
    phase: 'completed',
    progress: 1,
  };
  transcriptionError.value = null;
  transcriptSearchQuery.value = '';
  clearActiveAiEditProposalState();
  clearActiveAiClipProposalState();
  return clonedTranscript;
}

function resolveTranscriptReuse(choice: TranscriptReuseChoice) {
  const resolver = transcriptReuseResolver.value;
  transcriptReuseResolver.value = null;
  transcriptReuseCandidates.value = [];
  resolver?.(choice);
}

function resolveTranscriptReuseById(transcriptId: string) {
  const candidates = transcriptReuseCandidates.value as readonly TranscriptDocument[];
  resolveTranscriptReuse(candidates.find((transcript) => transcript.id === transcriptId) ?? null);
}

function withTranscriptStorageMetadata(
  transcript: TranscriptDocument,
  asset: EditorAsset,
  file: File | Blob,
  mediaHash: string,
): TranscriptDocument {
  return {
    ...transcript,
    metadata: {
      ...transcript.metadata,
      mediaHash,
      originalSourceAssetId: transcript.metadata?.originalSourceAssetId ?? asset.id,
      originalSourceAssetName: transcript.metadata?.originalSourceAssetName ?? asset.name,
      originalSourceDuration: transcript.metadata?.originalSourceDuration ?? asset.duration,
      sourceFileSize: file.size,
      sourceFileType: file.type,
      transcriptionProviderId: transcript.providerId,
      transcriptionModelId: transcript.modelId,
      transcriptionOptions: {
        language: transcriptionLanguage.value.trim() || null,
        prompt: transcriptionPrompt.value.trim() || null,
        speakerDiarization: transcriptionSpeakerDiarization.value,
        expectedSpeakers: transcriptionExpectedSpeakers.value,
      },
    },
  };
}

async function saveTranscriptDocumentForSelectedAsset(transcript: TranscriptDocument, status: string) {
  await saveTranscriptDocumentForAsset(transcript, transcript.sourceAssetId, status);
}

async function saveTranscriptDocumentForAsset(
  transcript: TranscriptDocument,
  assetId: string,
  status: string,
  options: { readonly cache?: boolean } = {},
) {
  const existingTranscript = findTranscriptForAsset(assetId);
  if (existingTranscript) {
    engine.replaceTranscript({ existingTranscriptId: existingTranscript.id, transcript });
  } else {
    engine.addTranscript({ transcript });
  }

  if (options.cache !== false && transcript.status === 'completed') {
    try {
      await saveTranscriptToCache(transcript);
    } catch (error) {
      projectStatus.value = `Transcript cache skipped: ${errorMessage(error)}`;
    }
  }

  await persistCurrentProjectToBrowser(status);
}

function findTranscriptForAsset(assetId: string): TranscriptDocument | null {
  const transcripts = project.value.transcripts ?? {};
  return (
    (project.value.transcriptOrder ?? Object.keys(transcripts))
      .map((transcriptId) => transcripts[transcriptId])
      .find((transcript): transcript is TranscriptDocument => Boolean(transcript && transcript.sourceAssetId === assetId)) ?? null
  );
}

async function importTranscriptFile(file: File) {
  const asset = selectedTranscriptionAsset.value;
  if (!asset || asset.kind === 'image') {
    transcriptionError.value = 'Select a video or audio asset before importing a transcript.';
    return;
  }

  const sourceFile = assetFiles.get(asset.id);
  const mediaHash = sourceFile ? await ensureMediaHashForAsset(asset, sourceFile) : readAssetMediaHash(asset);
  try {
    const transcript = await parseTranscriptImportFileOffMain(file, {
      sourceAssetId: asset.id,
      sourceAssetName: asset.name,
      sourceDuration: asset.duration,
      mediaHash,
      sourceFileSize: sourceFile?.size,
      sourceFileType: sourceFile?.type,
    });
    await saveTranscriptDocumentForSelectedAsset(transcript, 'Imported transcript saved');
    transcriptionProgress.value = {
      jobId: transcript.id,
      phase: 'completed',
      progress: 1,
    };
    transcriptionError.value = null;
    transcriptSearchQuery.value = '';
    clearActiveAiEditProposalState();
    clearActiveAiClipProposalState();
  } catch (error) {
    transcriptionError.value = errorMessage(error);
  }
}

function deleteSelectedTranscript() {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return;
  }

  resetTranscriptEditPreview();
  clearActiveAiEditProposalState();
  clearActiveAiClipProposalState();
  engine.removeTranscript(transcript.id);
  transcriptionProgress.value = null;
  transcriptionError.value = null;
  transcriptSearchQuery.value = '';
}

function previewTranscriptSelection(selection: TranscriptSelectionDraft | null) {
  if (!selection || !selectedTranscript.value || selection.transcriptId !== selectedTranscript.value.id) {
    transcriptDraftSelection.value = null;
    return;
  }

  transcriptDraftSelection.value = normalizedTranscriptSelectionDraft(selection);
}

function commitTranscriptSelection(selection: TranscriptSelectionDraft) {
  const transcript = selectedTranscript.value;
  if (!transcript || selection.transcriptId !== transcript.id || selection.assetId !== transcript.sourceAssetId) {
    return;
  }

  const normalized = normalizedTranscriptSelectionDraft(selection);
  if (normalized.end - normalized.start <= 1 / fps.value) {
    transcriptDraftSelection.value = null;
    return;
  }

  try {
    engine.addTranscriptSelection({
      transcriptId: transcript.id,
      sourceAssetId: transcript.sourceAssetId,
      start: normalized.start,
      end: normalized.end,
      label: normalized.label,
    });
    transcriptDraftSelection.value = null;
    projectStatus.value = 'Transcript range highlighted';
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function removeTranscriptSelection(selectionId: string) {
  try {
    engine.removeTranscriptSelection(selectionId);
    if (selectedTranscriptSelections.value.length <= 1) {
      transcriptPreEditPreviewActive.value = false;
    }
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function clearSelectedTranscriptSelections() {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return false;
  }

  const hadSelections = selectedTranscriptSelections.value.length > 0;
  try {
    engine.clearTranscriptSelections({ transcriptId: transcript.id });
    resetTranscriptEditPreview();
    return hadSelections;
  } catch (error) {
    projectStatus.value = errorMessage(error);
    return false;
  }
}

async function startAiEditProposal() {
  if (isAiEditing.value) {
    return;
  }

  const transcript = selectedTranscript.value;
  if (!transcript) {
    aiEditError.value = 'Transcribe the selected asset before AI editing.';
    return;
  }

  aiEditError.value = null;
  aiEditProposal.value = null;
  aiEditProposalRecordId.value = null;
  const controller = new AbortController();
  aiEditController.value = controller;
  updatePlaybackState(false);

  try {
    const proposal = await createChatCompletionsAiEditProposal(
      {
        transcript,
        userPrompt: aiEditPrompt.value,
        settings: {
          providerId: aiEditProviderId.value,
          apiKey: aiEditApiKey.value,
          baseUrl: aiEditBaseUrl.value,
          model: aiEditModel.value,
          temperature: normalizedAiEditTemperature.value,
          maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
          jsonMode: aiEditJsonMode.value,
          tokenParameterMode: selectedAiEditProvider.value.tokenParameterMode,
        },
        chunking: {
          enabled: true,
          contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
        },
      },
      {
        signal: controller.signal,
      },
    );
    await persistAiEditProposal(proposal);
    const chunkSummary =
      proposal.mode === 'chunked' && proposal.preflight
        ? ` from ${proposal.preflight.chunks.length} chunks`
        : '';
    projectStatus.value = `AI edit proposed and saved ${proposal.ranges.length} ranges${chunkSummary}`;
    if (isGuidedFastAiEditor.value) {
      goToGuidedFastAiEditorStep('review');
    }
  } catch (error) {
    aiEditError.value = aiEditingErrorMessage(error);
  } finally {
    aiEditController.value = null;
  }
}

function cancelAiEditProposal() {
  aiEditController.value?.abort();
}

function useAiEditProposal() {
  const transcript = selectedTranscript.value;
  const proposal = aiEditProposal.value;
  if (!transcript || !proposal || proposal.ranges.length === 0) {
    return 0;
  }

  try {
    resetTranscriptEditPreview();
    const generatedAt = new Date().toISOString();
    const selections = engine.replaceTranscriptSelections({
      transcriptId: transcript.id,
      sourceAssetId: transcript.sourceAssetId,
      ranges: proposal.ranges.map((range) => ({
        start: range.start,
        end: range.end,
        label: range.label,
        metadata: {
          source: 'ai-edit',
          proposalTitle: proposal.proposal.title,
          proposalSummary: proposal.proposal.summary,
          reason: range.reason,
          confidence: range.confidence,
          model: aiEditModel.value.trim(),
          generatedAt,
        },
      })),
    });
    projectStatus.value = `AI edit highlighted ${selections.length} ranges`;
    return selections.length;
  } catch (error) {
    aiEditError.value = errorMessage(error);
    return 0;
  }
}

function clearActiveAiEditProposalState() {
  aiEditProposal.value = null;
  aiEditProposalRecordId.value = null;
  aiEditError.value = null;
}

async function clearAiEditProposal() {
  const proposalId = aiEditProposalRecordId.value ?? activeSavedAiEditProposalId(project.value);
  clearActiveAiEditProposalState();

  if (!proposalId) {
    return;
  }

  try {
    replaceProjectWithAiEditProposalRecords(
      savedAiEditProposalRecords.value.filter((record) => record.id !== proposalId),
      null,
    );
    await persistCurrentProjectToBrowser('AI edit proposal deleted');
    restoreSavedAiEditProposalForSelection();
  } catch (error) {
    aiEditError.value = errorMessage(error);
  }
}

function restoreSavedAiEditProposalForSelection() {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    clearActiveAiEditProposalState();
    return;
  }

  const activeId = activeSavedAiEditProposalId(project.value);
  const matchingRecords = selectedAiEditProposalRecords.value;
  const selectedRecord =
    matchingRecords.find((record) => record.id === activeId) ??
    [...matchingRecords].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ??
    null;

  aiEditError.value = null;
  aiEditProposal.value = selectedRecord?.proposal ?? null;
  aiEditProposalRecordId.value = selectedRecord?.id ?? null;
}

function clearActiveAiClipProposalState() {
  aiClipProposal.value = null;
  aiClipProposalRecordId.value = null;
  aiClipError.value = null;
  clearAiClipPreview();
  clearAiClipExportResults();
}

function restoreSavedAiClipProposalForSelection() {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    clearActiveAiClipProposalState();
    return;
  }

  const activeId = activeSavedAiClipProposalId(project.value);
  const matchingRecords = selectedAiClipProposalRecords.value;
  const selectedRecord =
    matchingRecords.find((record) => record.id === activeId) ??
    [...matchingRecords].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ??
    null;

  clearAiClipPreview();
  clearAiClipExportResults();
  aiClipError.value = null;
  aiClipProposal.value = selectedRecord?.proposal ?? null;
  aiClipProposalRecordId.value = selectedRecord?.id ?? null;
}

function currentAiClipCompletionSettings(): AiClipCompletionSettings {
  return {
    providerId: aiEditProviderId.value,
    apiKey: aiEditApiKey.value,
    baseUrl: aiEditBaseUrl.value,
    model: aiEditModel.value,
    temperature: normalizedAiEditTemperature.value,
    maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
    jsonMode: aiEditJsonMode.value,
    tokenParameterMode: selectedAiEditProvider.value.tokenParameterMode,
  };
}

function validateAiClipGenerationInputs(userPrompt: string, settings: AiClipCompletionSettings) {
  if (!settings.apiKey.trim()) {
    return 'AI clipping requires an API key.';
  }

  if (!settings.model.trim()) {
    return 'Choose a Chat Completions model before running AI clipping.';
  }

  if (!userPrompt.trim()) {
    return 'Write a clipping prompt before running AI clipping.';
  }

  return null;
}

async function resolveAiClipChunkingOptions(input: {
  readonly flow: AiClipChunkingConfirmationFlow;
  readonly transcript: TranscriptDocument;
  readonly userPrompt: string;
  readonly settings: AiClipCompletionSettings;
}): Promise<AiClipChunkingResolution> {
  const defaultChunking: AiClipChunkingOptions = {
    enabled: true,
    dedup: false,
    contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
  };
  const preflight = await preflightAiClipProposalOffMainThread({
    transcript: input.transcript,
    userPrompt: input.userPrompt,
    settings: input.settings,
    chunking: defaultChunking,
  });

  if (!preflight.requiresChunking) {
    return {
      chunking: defaultChunking,
      preflight,
    };
  }

  if (preflight.chunks.length === 0) {
    return {
      blocked: true,
      error:
        'This transcript is too long for the selected model and cannot be split into safe AI clipping chunks. Use a model with a larger context window, reduce max completion tokens, or shorten the transcript.',
    };
  }

  const dedupPreflight = preflight.canDedup ? withAiClipDedupPreflight(preflight) : null;
  const decision = await requestAiClipChunkingConfirmation({
    flow: input.flow,
    preflight,
    dedupPreflight,
  });

  if (decision === 'cancel') {
    return null;
  }

  return {
    chunking: {
      enabled: true,
      dedup: decision === 'with-dedup' && preflight.canDedup,
      contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
    },
    preflight: decision === 'with-dedup' && dedupPreflight ? dedupPreflight : preflight,
  };
}

function withAiClipDedupPreflight(preflight: AiClipPreflightResult): AiClipPreflightResult {
  return {
    ...preflight,
    dedupRequested: true,
    estimatedDedupCalls: preflight.canDedup ? 1 : 0,
    estimatedTotalCalls: preflight.estimatedGenerationCalls + (preflight.canDedup ? 1 : 0),
  };
}

function isBlockedAiClipChunkingResolution(
  resolution: AiClipChunkingResolution,
): resolution is AiClipChunkingBlockedResolution {
  return Boolean(resolution && 'blocked' in resolution);
}

function requestAiClipChunkingConfirmation(state: AiClipChunkingConfirmationState): Promise<AiClipChunkingDecision> {
  resolveAiClipChunkingConfirmation('cancel');
  aiClipChunkingConfirmation.value = state;

  return new Promise((resolve) => {
    aiClipChunkingConfirmationResolver = resolve;
  });
}

function resolveAiClipChunkingConfirmation(decision: AiClipChunkingDecision) {
  const resolver = aiClipChunkingConfirmationResolver;
  aiClipChunkingConfirmation.value = null;
  aiClipChunkingConfirmationResolver = null;
  resolver?.(decision);
}

async function startAiClipProposal() {
  if (isAiClipping.value) {
    return;
  }

  const transcript = selectedTranscript.value;
  if (!transcript) {
    aiClipError.value = 'Transcribe the selected asset before AI clipping.';
    return;
  }
  if (transcript.status !== 'completed') {
    aiClipError.value = 'Wait for the selected transcript to finish before AI clipping.';
    return;
  }

  const prompt = aiClipPrompt.value;
  const settings = currentAiClipCompletionSettings();
  const validationError = validateAiClipGenerationInputs(prompt, settings);
  if (validationError) {
    aiClipError.value = validationError;
    return;
  }

  aiClipError.value = null;
  const chunkingResolution = await resolveAiClipChunkingOptions({
    flow: 'ai-clip',
    transcript,
    userPrompt: prompt,
    settings,
  });
  if (!chunkingResolution) {
    return;
  }
  if (isBlockedAiClipChunkingResolution(chunkingResolution)) {
    aiClipError.value = chunkingResolution.error;
    return;
  }

  clearActiveAiClipProposalState();
  clearAiClipExportResults();
  const controller = new AbortController();
  aiClipController.value = controller;
  updatePlaybackState(false);

  try {
    const proposal = await createChatCompletionsAiClipProposal(
      {
        transcript,
        userPrompt: prompt,
        settings,
        chunking: chunkingResolution.chunking,
      },
      {
        signal: controller.signal,
        preflight: chunkingResolution.preflight,
      },
    );
    await persistAiClipProposal(proposal);
    projectStatus.value = `AI clips proposed and saved ${proposal.clips.length} candidates`;
  } catch (error) {
    aiClipError.value = aiClippingErrorMessage(error);
  } finally {
    aiClipController.value = null;
  }
}

function cancelAiClipProposal() {
  if (aiClipChunkingConfirmation.value?.flow === 'ai-clip') {
    resolveAiClipChunkingConfirmation('cancel');
  }
  aiClipController.value?.abort();
}

async function clearAiClipProposal() {
  const proposalId = aiClipProposalRecordId.value;
  clearActiveAiClipProposalState();

  if (!proposalId) {
    return;
  }

  try {
    replaceProjectWithAiClipProposalRecords(
      savedAiClipProposalRecords.value.filter((record) => record.id !== proposalId),
      null,
    );
    await persistCurrentProjectToBrowser('AI clip proposal deleted');
    restoreSavedAiClipProposalForSelection();
  } catch (error) {
    aiClipError.value = errorMessage(error);
  }
}

async function startFastAiClipMakerRun(request: FastAiClipMakerGenerateRequest = {}) {
  if (isFastAiClipMakerRunning.value) {
    return;
  }

  const controller = new AbortController();
  fastAiClipMakerController.value = controller;
  fastAiClipMakerError.value = null;
  fastAiClipMakerPhase.value = 'Preparing transcript';
  updatePlaybackState(false);

  try {
    const transcript = await ensureCompletedTranscriptForFastAiClipMaker(controller.signal);
    throwIfAborted(controller.signal);
    const sourceAsset = project.value.mediaAssets[transcript.sourceAssetId];
    if (!sourceAsset || sourceAsset.kind === 'image') {
      throw new Error('Fast AI Clip Maker requires a video or audio source asset.');
    }

    const prompt = request.prompt?.trim() || aiClipPrompt.value.trim();
    const settings = currentAiClipCompletionSettings();
    const validationError = validateAiClipGenerationInputs(prompt, settings);
    if (validationError) {
      fastAiClipMakerError.value = validationError;
      fastAiClipMakerPhase.value = 'Stopped';
      return;
    }

    fastAiClipMakerPhase.value = 'Checking transcript length';
    const chunkingResolution = await resolveAiClipChunkingOptions({
      flow: 'fast-ai-clip-maker',
      transcript,
      userPrompt: prompt,
      settings,
    });
    if (!chunkingResolution) {
      fastAiClipMakerPhase.value = 'Ready';
      return;
    }
    if (isBlockedAiClipChunkingResolution(chunkingResolution)) {
      fastAiClipMakerError.value = chunkingResolution.error;
      fastAiClipMakerPhase.value = 'Stopped';
      return;
    }
    throwIfAborted(controller.signal);

    fastAiClipMakerPhase.value = 'Generating candidates';
    const proposal = await createChatCompletionsAiClipProposal(
      {
        transcript,
        userPrompt: prompt,
        settings,
        chunking: chunkingResolution.chunking,
      },
      {
        signal: controller.signal,
        preflight: chunkingResolution.preflight,
      },
    );
    throwIfAborted(controller.signal);

    fastAiClipMakerPhase.value = 'Saving run';
    const run = createFastAiClipMakerRunRecordFromProposal({
      proposal,
      transcript,
      sourceAsset,
      prompt,
      output: request.output,
      initialReviewState: request.initialReviewState,
    });
    replaceProjectWithFastModeRun(run);
    await persistCurrentProjectToBrowser('Fast AI Clip Maker run saved');
    throwIfAborted(controller.signal);

    fastAiClipMakerPhase.value = 'Generating captions';
    await ensureFastAiClipMakerCaptionTrack(transcript, run);
    await persistCurrentProjectToBrowser('Fast AI Clip Maker captions saved');
    fastAiClipMakerPhase.value = 'Review';
    projectStatus.value = `Fast AI Clip Maker generated ${run.candidates.length} candidates`;
  } catch (error) {
    fastAiClipMakerError.value =
      error instanceof DOMException && error.name === 'AbortError'
        ? 'Fast AI Clip Maker cancelled.'
        : errorMessage(error);
    fastAiClipMakerPhase.value = 'Stopped';
  } finally {
    if (fastAiClipMakerController.value === controller) {
      fastAiClipMakerController.value = null;
    }
  }
}

function cancelFastAiClipMakerRun() {
  if (aiClipChunkingConfirmation.value?.flow === 'fast-ai-clip-maker') {
    resolveAiClipChunkingConfirmation('cancel');
  }
  fastAiClipMakerController.value?.abort();
  cancelTranscription();
}

async function setActiveFastAiClipMakerRun(runId: string | null) {
  try {
    engine.replaceProject(setActiveFastModeRunId(project.value, runId));
    clearAiClipPreview();
    await persistCurrentProjectToBrowser(runId ? 'Fast AI Clip Maker run selected' : 'Fast AI Clip Maker run cleared');
  } catch (error) {
    fastAiClipMakerError.value = errorMessage(error);
  }
}

async function clearFastAiClipMakerRun(runId?: string) {
  const run = resolveFastAiClipMakerRun(runId);
  if (!run) {
    return;
  }

  try {
    const remainingRuns = fastAiClipMakerRunRecords.value.filter((item) => item.id !== run.id);
    engine.replaceProject(
      replaceFastModeRuns(project.value, remainingRuns, {
        activeRunId: remainingRuns[0]?.id ?? null,
      }),
    );
    clearAiClipPreview();
    await persistCurrentProjectToBrowser('Fast AI Clip Maker run deleted');
  } catch (error) {
    fastAiClipMakerError.value = errorMessage(error);
  }
}

async function updateFastAiClipMakerCandidateReviewState(payload: FastAiClipMakerCandidateReviewPayload) {
  const run = resolveFastAiClipMakerRun(payload.runId);
  if (!run) {
    fastAiClipMakerError.value = 'Select a Fast AI Clip Maker run.';
    return;
  }

  try {
    engine.replaceProject(updateFastModeCandidateReviewState(project.value, run.id, payload.candidateId, payload.reviewState));
    if (payload.reviewState === 'deleted' && aiClipPreviewCandidateId.value === payload.candidateId) {
      clearAiClipPreview();
    }
    await persistCurrentProjectToBrowser(`Fast AI Clip Maker candidate ${payload.reviewState}`);
  } catch (error) {
    fastAiClipMakerError.value = errorMessage(error);
  }
}

async function acceptFastAiClipMakerCandidate(payload: FastAiClipMakerCandidateRequest) {
  await updateFastAiClipMakerCandidateReviewState({
    ...payload,
    reviewState: 'accepted',
  });
}

async function deleteFastAiClipMakerCandidate(payload: FastAiClipMakerCandidateRequest) {
  await updateFastAiClipMakerCandidateReviewState({
    ...payload,
    reviewState: 'deleted',
  });
}

async function restoreFastAiClipMakerCandidate(payload: FastAiClipMakerCandidateRequest) {
  await updateFastAiClipMakerCandidateReviewState({
    ...payload,
    reviewState: 'pending',
  });
}

function previewFastAiClipMakerCandidate(payload: FastAiClipMakerCandidateRequest & { sourceTime?: number }) {
  const run = resolveFastAiClipMakerRun(payload.runId);
  const candidate = run?.candidates.find((item) => item.id === payload.candidateId && item.reviewState !== 'deleted') ?? null;
  if (!run || !candidate) {
    fastAiClipMakerError.value = 'Select a Fast AI Clip Maker candidate to preview.';
    return;
  }

  updatePlaybackState(false);
  stopTransportClock();
  timelineAudio.stop();
  aiClipPreviewCandidateId.value = candidate.id;
  aiClipPreviewSource.value = 'fast-ai-clip-maker';
  aiClipPreviewTime.value = localAiClipPreviewTimeForSource(toFastAiClipResolvedCandidate(candidate), payload.sourceTime ?? candidate.sourceRanges[0]?.start ?? 0);
  updateAiClipPreviewPlaybackState(true);
  projectStatus.value = `Previewing ${candidate.title}`;
}

async function createFastAiClipMakerProject(payload: FastAiClipMakerCandidateRequest) {
  if (isAiClipCreatingProject.value) {
    return;
  }

  const run = resolveFastAiClipMakerRun(payload.runId);
  const candidate = run?.candidates.find((item) => item.id === payload.candidateId && item.reviewState === 'accepted') ?? null;
  if (!run || !candidate) {
    fastAiClipMakerError.value = 'Accept a Fast AI Clip Maker candidate before creating a project.';
    return;
  }

  const sourceBlob = assetFiles.get(run.sourceAssetId);
  if (!sourceBlob) {
    fastAiClipMakerError.value = 'The original media blob is not available in this browser session.';
    return;
  }

  const controller = new AbortController();
  aiClipCreateProjectController.value = controller;
  fastAiClipMakerError.value = null;

  try {
    const result = buildFastAiClipCandidateExportProject({
      run,
      candidate,
      output: currentFastAiClipMakerOutputRequest(),
      generatedAt: new Date().toISOString(),
    });
    if (controller.signal.aborted) {
      return;
    }

    const coverImageDataUrl = await generateCoverForProjectSave(result.project);
    await saveProjectToBrowser(result.project, new Map([[result.sourceAsset.id, sourceBlob]]), { coverImageDataUrl });
    projectStatus.value = `Created project ${result.project.name}`;
  } catch (error) {
    fastAiClipMakerError.value = errorMessage(error);
  } finally {
    aiClipCreateProjectController.value = null;
  }
}

async function createAiClipProject(candidateId: string) {
  if (isAiClipCreatingProject.value) {
    return;
  }

  const candidate = aiClipProposal.value?.clips.find((clip) => clip.id === candidateId);
  const transcript = selectedTranscript.value;
  const asset = selectedTranscriptionAsset.value;
  if (!candidate || !transcript || !asset || asset.kind === 'image') {
    aiClipError.value = 'Select a saved AI clip candidate before creating a project.';
    return;
  }

  const sourceBlob = assetFiles.get(asset.id);
  if (!sourceBlob) {
    aiClipError.value = 'The original media blob is not available in this browser session.';
    return;
  }

  const controller = new AbortController();
  aiClipCreateProjectController.value = controller;
  aiClipError.value = null;

  try {
    const result = buildAiClipExportProject({
      project: project.value,
      source: asset.id,
      transcriptId: transcript.id,
      candidate,
      generatedAt: new Date().toISOString(),
    });
    if (controller.signal.aborted) {
      return;
    }

    const coverImageDataUrl = await generateCoverForProjectSave(result.project);
    await saveProjectToBrowser(result.project, new Map([[result.sourceAsset.id, sourceBlob]]), { coverImageDataUrl });
    projectStatus.value = `Created project ${result.project.name}`;
  } catch (error) {
    aiClipError.value = errorMessage(error);
  } finally {
    aiClipCreateProjectController.value = null;
  }
}

async function generateCoverForProjectSave(sourceProject: EditorProject) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 3500);

  try {
    return await generateProjectCoverDataUrl(sourceProject, { signal: controller.signal });
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function startAiClipCandidateExport(candidateId: string) {
  const candidate = aiClipProposal.value?.clips.find((clip) => clip.id === candidateId);
  if (candidate) {
    await exportAiClipCandidates([candidate]);
  }
}

async function startAllAiClipCandidateExports() {
  const candidates = aiClipProposal.value?.clips ?? [];
  if (candidates.length > 0) {
    await exportAiClipCandidates(candidates);
  }
}

async function exportFastAiClipMakerCandidates(request: FastAiClipMakerExportRequest = {}) {
  const run = resolveFastAiClipMakerRun(request.runId);
  if (!run) {
    aiClipExportError.value = 'Select a Fast AI Clip Maker run before exporting.';
    return;
  }

  const candidates =
    request.candidateId !== undefined
      ? run.candidates.filter((candidate) =>
          candidate.id === request.candidateId &&
          (request.acceptedOnly === false ? candidate.reviewState !== 'deleted' : candidate.reviewState === 'accepted'),
        )
      : run.candidates.filter((candidate) =>
          request.acceptedOnly === false ? candidate.reviewState !== 'deleted' : candidate.reviewState === 'accepted',
        );

  if (candidates.length === 0) {
    aiClipExportError.value =
      request.candidateId !== undefined
        ? 'Accept the selected Fast AI Clip Maker candidate before exporting.'
        : 'Accept at least one Fast AI Clip Maker candidate before exporting.';
    return;
  }

  await exportFastAiClipCandidateRecords(run, candidates);
}

async function exportAiClipCandidates(candidates: readonly AiClipResolvedCandidate[]) {
  if (isAiClipExporting.value) {
    return;
  }

  const transcript = selectedTranscript.value;
  const asset = selectedTranscriptionAsset.value;
  if (!transcript || !asset || asset.kind === 'image') {
    aiClipExportError.value = 'Select a transcribed video or audio asset before exporting AI clips.';
    return;
  }
  if (transcript.status !== 'completed') {
    aiClipExportError.value = 'Wait for the selected transcript to finish before exporting AI clips.';
    return;
  }

  clearAiClipExportResults();
  resetAiClipExportProgress();
  updatePlaybackState(false);
  timelineAudio.stop();
  stopTransportClock();

  const controller = new AbortController();
  aiClipExportController.value = controller;
  const exportDimensions = selectedAiClipExportSize.value;
  const exportFormat = selectedAiClipExportFormat.value;
  const generatedAt = new Date().toISOString();

  try {
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      aiClipExportCandidateId.value = candidate.id;
      aiClipExportPhase.value = `Preparing ${candidate.title}`;

      const exportProject = buildAiClipExportProject({
        project: project.value,
        source: asset.id,
        transcriptId: transcript.id,
        candidate,
        generatedAt,
      });

      const result = await exportFormat.exporter.export(exportProject.project, {
        width: exportDimensions.width,
        height: exportDimensions.height,
        fps: aiClipExportSettings.value.fps,
        bitrate: aiClipExportSettings.value.bitrate,
        videoBitrate: aiClipExportSettings.value.bitrate,
        mimeType: exportFormat.mimeType,
        signal: controller.signal,
        onProgress: (progress) => updateAiClipExportProgress(progress, index, candidates.length, candidate.title),
      });

      const url = URL.createObjectURL(result.blob);
      aiClipExportResults.value = [
        ...aiClipExportResults.value,
        {
          candidateId: candidate.id,
          title: candidate.title,
          downloadName: `${exportProject.filenameStem}.${exportFormat.extension}`,
          url,
          size: result.blob.size,
          duration: result.duration,
          width: result.width,
          height: result.height,
          audioIncluded: result.audioIncluded,
        },
      ];
      aiClipExportProgress.value = (index + 1) / candidates.length;
      aiClipExportPhase.value = `Finished ${index + 1}/${candidates.length}`;
    }

    aiClipExportProgress.value = 1;
    aiClipExportPhase.value = 'Ready';
    projectStatus.value = `Exported ${candidates.length} AI clip${candidates.length === 1 ? '' : 's'}`;
  } catch (error) {
    aiClipExportError.value = error instanceof DOMException && error.name === 'AbortError' ? 'AI clip export cancelled.' : errorMessage(error);
    aiClipExportPhase.value = 'Stopped';
  } finally {
    aiClipExportController.value = null;
    aiClipExportCandidateId.value = null;
  }
}

async function exportFastAiClipCandidateRecords(run: FastModeRunRecord, candidates: readonly FastModeCandidateRecord[]) {
  if (isAiClipExporting.value) {
    return;
  }

  const transcript = project.value.transcripts[run.transcriptId];
  const asset = project.value.mediaAssets[run.sourceAssetId];
  if (!transcript || !asset || asset.kind === 'image') {
    aiClipExportError.value = 'Select a transcribed video or audio asset before exporting fast clips.';
    return;
  }
  if (transcript.status !== 'completed') {
    aiClipExportError.value = 'Wait for the selected transcript to finish before exporting fast clips.';
    return;
  }

  clearAiClipExportResults();
  resetAiClipExportProgress();
  updatePlaybackState(false);
  timelineAudio.stop();
  stopTransportClock();

  const controller = new AbortController();
  aiClipExportController.value = controller;
  const exportFormat = selectedAiClipExportFormat.value;
  const generatedAt = new Date().toISOString();

  try {
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      aiClipExportCandidateId.value = candidate.id;
      aiClipExportPhase.value = `Preparing ${candidate.title}`;

      const exportProject = buildFastAiClipCandidateExportProject({
        run,
        candidate,
        output: currentFastAiClipMakerOutputRequest(),
        generatedAt,
      });
      const exportDimensions = {
        width: exportProject.project.timeline.settings.width,
        height: exportProject.project.timeline.settings.height,
      };

      const result = await exportFormat.exporter.export(exportProject.project, {
        width: exportDimensions.width,
        height: exportDimensions.height,
        fps: aiClipExportSettings.value.fps,
        bitrate: aiClipExportSettings.value.bitrate,
        videoBitrate: aiClipExportSettings.value.bitrate,
        mimeType: exportFormat.mimeType,
        signal: controller.signal,
        onProgress: (progress) => updateAiClipExportProgress(progress, index, candidates.length, candidate.title),
      });

      const url = URL.createObjectURL(result.blob);
      aiClipExportResults.value = [
        ...aiClipExportResults.value,
        {
          candidateId: candidate.id,
          title: candidate.title,
          downloadName: `${exportProject.filenameStem}.${exportFormat.extension}`,
          url,
          size: result.blob.size,
          duration: result.duration,
          width: result.width,
          height: result.height,
          audioIncluded: result.audioIncluded,
        },
      ];
      aiClipExportProgress.value = (index + 1) / candidates.length;
      aiClipExportPhase.value = `Finished ${index + 1}/${candidates.length}`;
    }

    aiClipExportProgress.value = 1;
    aiClipExportPhase.value = 'Ready';
    projectStatus.value = `Exported ${candidates.length} fast AI clip${candidates.length === 1 ? '' : 's'}`;
  } catch (error) {
    aiClipExportError.value = error instanceof DOMException && error.name === 'AbortError' ? 'Fast AI clip export cancelled.' : errorMessage(error);
    aiClipExportPhase.value = 'Stopped';
  } finally {
    aiClipExportController.value = null;
    aiClipExportCandidateId.value = null;
  }
}

function cancelAiClipExport() {
  aiClipExportController.value?.abort();
}

function updateAiClipExportProgress(progress: ProjectExportProgress, candidateIndex: number, candidateCount: number, candidateTitle: string) {
  aiClipExportProgress.value = clamp((candidateIndex + progress.progress) / candidateCount, 0, 1);
  const phase = progress.phase === 'finalizing' ? 'Finalizing' : progress.phase === 'preparing' ? 'Preparing' : `Rendering ${progress.frame}/${progress.totalFrames}`;
  aiClipExportPhase.value = `${phase} ${candidateIndex + 1}/${candidateCount}: ${candidateTitle}`;
}

function toggleTranscriptPreEditPreview(enabled: boolean) {
  transcriptDraftSelection.value = null;

  if (!enabled) {
    transcriptPreEditPreviewActive.value = false;
    updatePlaybackState(false);
    return;
  }

  const previewStart = transcriptPreEditStartForTime(playheadTime.value);
  if (previewStart === null) {
    transcriptPreEditPreviewActive.value = false;
    updatePlaybackState(false);
    projectStatus.value = 'Highlighted ranges are not on the timeline';
    return;
  }

  transcriptPreEditPreviewActive.value = true;
  engine.setPlayheadTime(previewStart);
  updatePlaybackState(true);
  projectStatus.value = 'Transcript pre-edit preview';
}

function applyTranscriptPreEdit() {
  const transcript = selectedTranscript.value;
  const asset = selectedTranscriptionAsset.value;
  const ranges = mergeTranscriptRanges(selectedTranscriptSelections.value);
  if (!transcript || !asset || asset.kind === 'image' || ranges.length === 0) {
    return false;
  }

  updatePlaybackState(false);
  transcriptPreEditPreviewActive.value = false;
  transcriptDraftSelection.value = null;

  const matchingClips = timeline.value.tracks
    .flatMap((track) => track.clips.map((clip) => ({ track, clip })))
    .filter(({ clip }) => clip.assetId === asset.id)
    .sort((a, b) => a.clip.start - b.clip.start);
  const targetTrackId = matchingClips[0]?.track.id ?? (asset.kind === 'audio' ? AUDIO_PRIMARY_TRACK_ID : VIDEO_PRIMARY_TRACK_ID);
  const baseStart = matchingClips[0]?.clip.start ?? appendStartForTrack(targetTrackId);
  const templateClip = matchingClips[0]?.clip;
  const removedClipIds = matchingClips.map(({ clip }) => clip.id);
  const addedClipIds: string[] = [];
  const targetDuration = ranges.reduce((total, range) => total + range.end - range.start, 0);
  const targetTrack = timeline.value.tracks.find((track) => track.id === targetTrackId);
  const blockingClip = targetTrack?.clips.find(
    (clip) => !removedClipIds.includes(clip.id) && timeRangesOverlap(clip.start, clip.start + clip.duration, baseStart, baseStart + targetDuration),
  );
  if (blockingClip) {
    projectStatus.value = 'Transcript edit would overlap another clip';
    return false;
  }

  try {
    for (const clipId of removedClipIds) {
      engine.removeClip(clipId);
    }

    let cursor = baseStart;
    for (const range of ranges) {
      const duration = range.end - range.start;
      const clip = engine.addClip({
        assetId: asset.id,
        trackId: targetTrackId,
        name: range.label || `${asset.name} ${formatTimecode(secondsToFrames(range.start, fps.value), fps.value)}`,
        start: cursor,
        duration,
        sourceStart: range.start,
        transform: templateClip?.transform,
        crop: templateClip?.crop,
        audio: templateClip?.audio,
        metadata: {
          transcriptSelectionId: range.id,
          transcriptId: transcript.id,
        },
      });
      addedClipIds.push(clip.id);
      cursor += duration;
    }

    if (addedClipIds[0]) {
      engine.selectClip(addedClipIds[0]);
      engine.setPlayheadTime(baseStart);
    }
    projectStatus.value = `Applied ${ranges.length} transcript ranges`;
    return true;
  } catch (error) {
    projectStatus.value = errorMessage(error);
    return false;
  }
}

function seekTranscriptSource(payload: { assetId: string; sourceTime: number }) {
  const located = findTimelineTimeForSource(payload.assetId, payload.sourceTime);
  if (!located) {
    projectStatus.value = 'Transcript time is not on the timeline';
    return;
  }

  engine.selectClip(located.clipId);
  engine.setPlayheadTime(located.timelineTime);
}

function addTranscriptRangeToTimeline(payload: { assetId: string; start: number; end: number; label: string }) {
  const asset = assets.value.find((item) => item.id === payload.assetId);
  if (!asset || asset.kind === 'image') {
    return;
  }

  const sourceStart = clamp(payload.start, 0, Math.max(0, asset.duration - 1 / fps.value));
  const sourceEnd = clamp(payload.end, sourceStart, asset.duration || payload.end);
  const duration = sourceEnd - sourceStart;
  if (duration <= 1 / fps.value) {
    return;
  }

  const trackId = asset.kind === 'audio' ? AUDIO_PRIMARY_TRACK_ID : VIDEO_PRIMARY_TRACK_ID;
  const clip = engine.addClip({
    assetId: asset.id,
    trackId,
    name: payload.label,
    start: appendStartForTrack(trackId),
    duration,
    sourceStart,
  });
  engine.selectClip(clip.id);
  engine.setPlayheadTime(clip.start);
  selectedMediaAssetId.value = asset.id;
}

async function generateSelectedCaptionTrack() {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return;
  }

  const replacing = selectedCaptionTrack.value !== null;
  try {
    const cues = await createTimelineCaptionCuesOffMain({ project: project.value, transcript });
    const track = engine.generateCaptionTrackFromTranscript({ transcriptId: transcript.id, cues });
    projectStatus.value = `${replacing ? 'Replaced' : 'Generated'} ${track.cues.length} caption cues`;
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function removeSelectedCaptionTrack(captionTrackId?: CaptionTrackId) {
  const trackId = captionTrackId ?? selectedCaptionTrack.value?.id;
  if (!trackId) {
    return;
  }

  try {
    engine.removeCaptionTrack(trackId);
    projectStatus.value = 'Caption track removed';
  } catch (error) {
    projectStatus.value = errorMessage(error);
  }
}

function downloadTranscriptCaptions(format: CaptionDownloadFormat) {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return;
  }

  if (format === 'json') {
    const body = transcriptRawProviderJsonString(transcript);
    if (body === null) {
      projectStatus.value = 'Provider JSON unavailable for this transcript';
      return;
    }

    downloadTextFile(`${safeFileStem(transcript.sourceAssetName)}.json`, 'application/json;charset=utf-8', body);
    projectStatus.value = 'Provider JSON downloaded';
    return;
  }

  const track = selectedCaptionTrack.value;
  const body =
    format === 'vtt'
      ? track
        ? serializeCaptionTrackToWebVtt(track)
        : serializeTranscriptDocumentToWebVtt(transcript)
      : track
        ? serializeCaptionTrackToSrt(track)
        : serializeTranscriptDocumentToSrt(transcript);
  const mimeType = format === 'vtt' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8';
  const stem = safeFileStem(track?.name ?? transcript.sourceAssetName);
  downloadTextFile(`${stem}.${format}`, mimeType, body);
  projectStatus.value = `${format.toUpperCase()} captions downloaded`;
}

function transcriptRawProviderJsonString(transcript: TranscriptDocument): string | null {
  const payload = transcriptRawProviderJsonPayload(transcript);
  return payload === undefined ? null : JSON.stringify(payload, null, 2);
}

function transcriptRawProviderJsonPayload(transcript: TranscriptDocument): TranscriptMetadataValue | undefined {
  const metadata = transcript.metadata;
  if (!metadata) {
    return undefined;
  }

  if (metadata.rawProviderResponse !== undefined) {
    return metadata.rawProviderResponse;
  }

  if (Array.isArray(metadata.rawProviderResponseChunks) && metadata.rawProviderResponseChunks.length > 0) {
    return {
      providerId: transcript.providerId,
      modelId: transcript.modelId,
      sourceAssetName: transcript.sourceAssetName,
      sourceDuration: transcript.sourceDuration,
      chunks: metadata.rawProviderResponseChunks,
    };
  }

  return undefined;
}

function downloadTextFile(downloadName: string, mimeType: string, body: string) {
  const blob = new Blob([body], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function updateExportProgress(progress: ProjectExportProgress) {
  exportProgress.value = progress.progress;
  exportPhase.value = progress.phase === 'finalizing' ? 'Finalizing' : progress.phase === 'preparing' ? 'Preparing' : `Rendering ${progress.frame}/${progress.totalFrames}`;
}

function updateTranscriptionProgress(progress: TranscriptionProgress) {
  transcriptionProgress.value = {
    ...progress,
    progress: Math.max(transcriptionProgress.value?.progress ?? 0, clamp(progress.progress, 0, 1)),
  };
}

function mapProviderTranscriptionProgress(progress: TranscriptionProgress): TranscriptionProgress {
  return {
    ...progress,
    progress: TRANSCRIPTION_AUDIO_PREPARATION_PROGRESS_END + clamp(progress.progress, 0, 1) * (1 - TRANSCRIPTION_AUDIO_PREPARATION_PROGRESS_END),
  };
}

function revokeExportUrl() {
  if (exportUrl.value) {
    URL.revokeObjectURL(exportUrl.value);
    exportUrl.value = null;
  }
}

function revokeAiClipExportUrls() {
  for (const result of aiClipExportResults.value) {
    URL.revokeObjectURL(result.url);
  }
}

function resetExportResult() {
  revokeExportUrl();
  exportProgress.value = 0;
  exportPhase.value = 'Ready';
  exportError.value = null;
  exportSize.value = 0;
  exportAudioIncluded.value = false;
}

function resetAiClipExportProgress() {
  aiClipExportProgress.value = 0;
  aiClipExportPhase.value = 'Ready';
  aiClipExportError.value = null;
  aiClipExportCandidateId.value = null;
}

function clearAiClipExportResults() {
  revokeAiClipExportUrls();
  aiClipExportResults.value = [];
  resetAiClipExportProgress();
}

async function ensureCompletedTranscriptForFastAiClipMaker(signal: AbortSignal): Promise<TranscriptDocument> {
  const existingTranscript = selectedTranscript.value;
  if (existingTranscript?.status === 'completed') {
    return existingTranscript;
  }

  if (isTranscribing.value) {
    throw new Error('Wait for the current transcription to finish before starting Fast AI Clip Maker.');
  }

  const transcript = await startTranscription({ signal });
  throwIfAborted(signal);
  if (transcript?.status === 'completed') {
    return transcript;
  }

  throw new Error(transcriptionError.value ?? 'Fast AI Clip Maker needs a completed transcript.');
}

function createFastAiClipMakerRunRecordFromProposal(input: {
  readonly proposal: AiClipValidatedProposal;
  readonly transcript: TranscriptDocument;
  readonly sourceAsset: MediaAsset;
  readonly prompt: string;
  readonly output?: FastModeOutputRequest;
  readonly initialReviewState?: FastModeCandidateReviewState;
}) {
  const createdAt = new Date().toISOString();
  const output = input.output ?? currentFastAiClipMakerOutputRequest();
  const candidates = input.proposal.clips.map((candidate) =>
    createFastModeCandidateRecord(candidate, {
      sourceAsset: input.sourceAsset,
      output,
      reviewState: input.initialReviewState ?? 'pending',
      createdAt,
      updatedAt: createdAt,
    }),
  );

  return createFastModeRunRecord({
    transcriptId: input.transcript.id,
    sourceAssetId: input.transcript.sourceAssetId,
    sourceAssetName: input.transcript.sourceAssetName,
    prompt: input.prompt,
    provider: aiEditProviderId.value,
    model: aiEditModel.value.trim(),
    baseUrl: aiEditBaseUrl.value.trim(),
    temperature: normalizedAiEditTemperature.value,
    maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
    contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
    jsonMode: aiEditJsonMode.value,
    output,
    candidates,
    warnings: input.proposal.warnings,
    createdAt,
    updatedAt: createdAt,
  });
}

function replaceProjectWithFastModeRun(run: FastModeRunRecord) {
  engine.replaceProject(
    upsertFastModeRun(project.value, run, {
      setActive: true,
      updatedAt: run.updatedAt,
    }),
  );
}

async function ensureFastAiClipMakerCaptionTrack(transcript: TranscriptDocument, run: FastModeRunRecord) {
  const existingTrack = selectedCaptionTrack.value;
  if (existingTrack?.source?.transcriptId === transcript.id && existingTrack.source.sourceAssetId === transcript.sourceAssetId) {
    return existingTrack;
  }

  const cues = await createTimelineCaptionCuesOffMain({ project: project.value, transcript });
  return engine.generateCaptionTrackFromTranscript({
    transcriptId: transcript.id,
    cues,
    name: `${transcript.sourceAssetName} Captions`,
    metadata: {
      source: 'fast-ai-clip-maker',
      fastModeRunId: run.id,
    },
  });
}

function resolveFastAiClipMakerRun(runId?: string) {
  if (runId) {
    return fastAiClipMakerRunRecords.value.find((run) => run.id === runId) ?? null;
  }

  return activeFastAiClipMakerRun.value;
}

function buildFastAiClipCandidateExportProject(input: {
  readonly run: FastModeRunRecord;
  readonly candidate: FastModeCandidateRecord;
  readonly output?: FastModeOutputRequest;
  readonly generatedAt: string;
}) {
  const candidate = toFastAiClipResolvedCandidate(input.candidate);
  const output = fastAiClipOutputForCandidate(input.run, input.candidate, input.output);
  const result = buildAiClipExportProject({
    project: project.value,
    source: input.run.sourceAssetId,
    transcriptId: input.run.transcriptId,
    candidate,
    output: {
      ...output,
      cropMode: 'center-crop',
    },
    captions: {
      include: true,
      trackName: `${input.candidate.title} Captions`,
    },
    generatedAt: input.generatedAt,
  });
    const projectWithFastSettings: EditorProject = {
      ...result.project,
      name: input.candidate.title.trim() || result.project.name,
      metadata: standaloneFastAiClipProjectMetadata(result.project.metadata, input.run.id, input.candidate.id),
    timeline: {
      ...result.project.timeline,
      settings: {
        ...result.project.timeline.settings,
        width: output.width,
        height: output.height,
      },
      tracks: result.project.timeline.tracks.map((track) =>
        track.kind === 'video'
          ? {
              ...track,
              clips: track.clips.map((clip) => ({
                ...clip,
                metadata: {
                  ...(clip.metadata ?? {}),
                  fastModeRunId: input.run.id,
                  fastModeCandidateId: input.candidate.id,
                  fastModeReviewState: input.candidate.reviewState,
                },
              })),
            }
          : track,
      ),
    },
  };

  return {
    ...result,
    project: projectWithFastSettings,
  };
}

function standaloneFastAiClipProjectMetadata(
  sourceMetadata: Readonly<Record<string, unknown>> | undefined,
  runId: string,
  candidateId: string,
): Readonly<Record<string, unknown>> {
  const metadata: Record<string, unknown> = { ...(sourceMetadata ?? {}) };
  delete metadata[FAST_MODE_RUNS_METADATA_KEY];
  delete metadata[FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY];

  return {
    ...metadata,
    fastModeRunId: runId,
    fastModeCandidateId: candidateId,
    fastModeSource: 'fast-ai-clip-maker',
  };
}

function fastAiClipOutputForCandidate(
  run: FastModeRunRecord,
  candidate: FastModeCandidateRecord,
  override?: FastModeOutputRequest,
): Required<Pick<FastModeOutputRequest, 'width' | 'height' | 'aspectRatio'>> {
  if (override?.width !== undefined || override?.height !== undefined || override?.aspectRatio !== undefined) {
    const width = positiveIntegerOrFallback(override.width, FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH);
    const height = positiveIntegerOrFallback(override.height, FAST_MODE_DEFAULT_VERTICAL_OUTPUT_HEIGHT);
    return {
      width,
      height,
      aspectRatio: override.aspectRatio ?? `${width}:${height}`,
    };
  }

  return {
    width: positiveIntegerOrFallback(candidate.verticalCrop.outputWidth, run.output?.width ?? FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH),
    height: positiveIntegerOrFallback(candidate.verticalCrop.outputHeight, run.output?.height ?? FAST_MODE_DEFAULT_VERTICAL_OUTPUT_HEIGHT),
    aspectRatio: candidate.verticalCrop.aspectRatioLabel ?? run.output?.aspectRatioLabel ?? `${candidate.verticalCrop.outputWidth}:${candidate.verticalCrop.outputHeight}`,
  };
}

function toFastAiClipResolvedCandidate(candidate: FastModeCandidateRecord): AiClipResolvedCandidate {
  return {
    id: candidate.id,
    title: candidate.title,
    summary: candidate.summary,
    reason: candidate.reason,
    transcriptId: candidate.transcriptId,
    sourceAssetId: candidate.sourceAssetId,
    platform: candidate.platform,
    aspectRatio: candidate.aspectRatio,
    durationSeconds: candidate.durationSeconds,
    resolvedDuration: candidate.resolvedDuration,
    sourceRanges: candidate.sourceRanges.map((range) => ({
      start: range.start,
      end: range.end,
      label: range.label,
      reason: range.reason,
      confidence: range.confidence,
    })),
  };
}

function currentFastAiClipMakerOutputRequest(): FastModeOutputRequest {
  const output = selectedAiClipExportSize.value;
  return {
    width: output.width,
    height: output.height,
    aspectRatio: `${output.width}:${output.height}`,
  };
}

function positiveIntegerOrFallback(value: number | undefined, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw new DOMException('Operation cancelled.', 'AbortError');
  }
}

async function persistAiClipProposal(proposal: AiClipValidatedProposal) {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return;
  }

  const createdAt = new Date().toISOString();
  const record: SavedAiClipProposalRecord = {
    id: createBrowserJobId('ai_clip_proposal'),
    version: AI_CLIP_METADATA_VERSION,
    transcriptId: transcript.id,
    sourceAssetId: transcript.sourceAssetId,
    sourceAssetName: transcript.sourceAssetName,
    prompt: aiClipPrompt.value,
    providerId: aiEditProviderId.value,
    model: aiEditModel.value.trim(),
    baseUrl: aiEditBaseUrl.value.trim(),
    temperature: normalizedAiEditTemperature.value,
    maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
    contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
    jsonMode: aiEditJsonMode.value,
    createdAt,
    proposal,
  };

  replaceProjectWithAiClipProposalRecords([...savedAiClipProposalRecords.value, record], record.id);
  aiClipProposal.value = proposal;
  aiClipProposalRecordId.value = record.id;
  await persistCurrentProjectToBrowser('AI clip proposal saved');
}

async function persistAiEditProposal(proposal: AiEditValidatedProposal) {
  const transcript = selectedTranscript.value;
  if (!transcript) {
    return;
  }

  const createdAt = new Date().toISOString();
  const record: SavedAiEditProposalRecord = {
    id: createBrowserJobId('ai_edit_proposal'),
    version: AI_EDIT_METADATA_VERSION,
    transcriptId: transcript.id,
    sourceAssetId: transcript.sourceAssetId,
    sourceAssetName: transcript.sourceAssetName,
    prompt: aiEditPrompt.value,
    providerId: aiEditProviderId.value,
    model: aiEditModel.value.trim(),
    baseUrl: aiEditBaseUrl.value.trim(),
    temperature: normalizedAiEditTemperature.value,
    maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
    contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
    jsonMode: aiEditJsonMode.value,
    createdAt,
    proposal,
  };

  replaceProjectWithAiEditProposalRecords([...savedAiEditProposalRecords.value, record], record.id);
  aiEditProposal.value = proposal;
  aiEditProposalRecordId.value = record.id;
  await persistCurrentProjectToBrowser('AI edit proposal saved');
}

function replaceProjectWithAiEditProposalRecords(records: readonly SavedAiEditProposalRecord[], activeProposalId: string | null) {
  const metadata: Record<string, unknown> = {
    ...(project.value.metadata ?? {}),
    [AI_EDIT_METADATA_PROPOSALS_KEY]: records,
  };
  if (activeProposalId === null) {
    delete metadata[AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY];
  } else {
    metadata[AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY] = activeProposalId;
  }

  engine.replaceProject({
    ...project.value,
    metadata,
    updatedAt: new Date().toISOString(),
  });
}

function replaceProjectWithAiClipProposalRecords(records: readonly SavedAiClipProposalRecord[], activeProposalId: string | null) {
  const metadata: Record<string, unknown> = {
    ...(project.value.metadata ?? {}),
    [AI_CLIP_METADATA_PROPOSALS_KEY]: records,
  };
  if (activeProposalId === null) {
    delete metadata[AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY];
  } else {
    metadata[AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY] = activeProposalId;
  }

  engine.replaceProject({
    ...project.value,
    metadata,
    updatedAt: new Date().toISOString(),
  });
}

function savedAiEditProposalsForProject(sourceProject: EditorProject): readonly SavedAiEditProposalRecord[] {
  const value = sourceProject.metadata?.[AI_EDIT_METADATA_PROPOSALS_KEY];
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isSavedAiEditProposalRecord);
}

function activeSavedAiEditProposalId(sourceProject: EditorProject) {
  const value = sourceProject.metadata?.[AI_EDIT_METADATA_ACTIVE_PROPOSAL_KEY];
  return typeof value === 'string' ? value : null;
}

function savedAiClipProposalsForProject(sourceProject: EditorProject): readonly SavedAiClipProposalRecord[] {
  const value = sourceProject.metadata?.[AI_CLIP_METADATA_PROPOSALS_KEY];
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isSavedAiClipProposalRecord);
}

function activeSavedAiClipProposalId(sourceProject: EditorProject) {
  const value = sourceProject.metadata?.[AI_CLIP_METADATA_ACTIVE_PROPOSAL_KEY];
  return typeof value === 'string' ? value : null;
}

function isSavedAiEditProposalRecord(value: unknown): value is SavedAiEditProposalRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Partial<SavedAiEditProposalRecord>;
  return (
    record.version === AI_EDIT_METADATA_VERSION &&
    typeof record.id === 'string' &&
    typeof record.transcriptId === 'string' &&
    typeof record.sourceAssetId === 'string' &&
    typeof record.createdAt === 'string' &&
    isAiEditValidatedProposal(record.proposal)
  );
}

function isSavedAiClipProposalRecord(value: unknown): value is SavedAiClipProposalRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Partial<SavedAiClipProposalRecord>;
  return (
    record.version === AI_CLIP_METADATA_VERSION &&
    typeof record.id === 'string' &&
    typeof record.transcriptId === 'string' &&
    typeof record.sourceAssetId === 'string' &&
    typeof record.createdAt === 'string' &&
    isAiClipValidatedProposal(record.proposal)
  );
}

function isAiEditValidatedProposal(value: unknown): value is AiEditValidatedProposal {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'proposal' in value &&
      Array.isArray((value as { ranges?: unknown }).ranges) &&
      Array.isArray((value as { warnings?: unknown }).warnings),
  );
}

function isAiClipValidatedProposal(value: unknown): value is AiClipValidatedProposal {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'proposal' in value &&
      Array.isArray((value as { clips?: unknown }).clips) &&
      Array.isArray((value as { warnings?: unknown }).warnings),
  );
}

function isDirtyProjectOperation(operation: EditorOperationName) {
  return DIRTY_PROJECT_OPERATIONS.has(operation);
}

function markProjectDirty() {
  hasUnsavedChanges.value = true;
  projectStatus.value = 'Unsaved changes';
}

function markProjectClean(status: string) {
  hasUnsavedChanges.value = false;
  projectStatus.value = status;
}

function handleBeforeUnload(event: BeforeUnloadEvent) {
  if (!hasUnsavedChanges.value) {
    return;
  }

  event.preventDefault();
  event.returnValue = '';
}

function transcriptProviderLabel(providerId: TranscriptDocument['providerId']) {
  if (providerId === 'imported') {
    return 'Imported transcript';
  }

  return getTranscriptionProvider(providerId).capabilities.label;
}

function formatDateTime(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
}

function formatWholeNumber(value: number) {
  return Math.round(value).toLocaleString('en-US');
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Export failed.';
}

function mediaImportErrorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'NotReadableError') {
    return 'the browser could not read the selected file. Keep the file available in its original location and retry.';
  }

  return error instanceof Error ? error.message : 'Import failed.';
}

function transcriptionErrorMessage(error: unknown) {
  if (error instanceof TranscriptionError) {
    return error.message;
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'Transcription cancelled.';
  }

  return error instanceof Error ? error.message : 'Transcription failed.';
}

function aiEditingErrorMessage(error: unknown) {
  if (error instanceof AiEditingError) {
    return error.message;
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'AI edit cancelled.';
  }

  return error instanceof Error ? error.message : 'AI edit failed.';
}

function aiClippingErrorMessage(error: unknown) {
  if (error instanceof AiClippingError) {
    return error.message;
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'AI clipping cancelled.';
  }

  return error instanceof Error ? error.message : 'AI clipping failed.';
}

const normalizedAiEditTemperature = computed(() => normalizeAiEditTemperature(aiEditTemperature.value));
const normalizedAiEditMaxCompletionTokens = computed(() => normalizeAiEditMaxCompletionTokens(aiEditMaxCompletionTokens.value));
const normalizedAiEditContextWindowTokens = computed(() => normalizeAiEditContextWindowTokens(aiEditContextWindowTokens.value));

function normalizeAiEditTemperature(value: number) {
  if (!Number.isFinite(value)) {
    return AI_EDIT_DEFAULT_TEMPERATURE;
  }

  return Math.min(2, Math.max(0, value));
}

function normalizeAiEditMaxCompletionTokens(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return AI_EDIT_DEFAULT_MAX_COMPLETION_TOKENS;
  }

  return Math.min(AI_EDIT_MAX_COMPLETION_TOKENS_LIMIT, Math.max(1, Math.round(value)));
}

function normalizeAiEditContextWindowTokens(value: number | null) {
  if (value === null) {
    return null;
  }

  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  return Math.min(AI_EDIT_CONTEXT_WINDOW_TOKENS_LIMIT, Math.max(1, Math.round(value)));
}

function selectedCompletedTranscriptForAiUsageEstimate(): TranscriptDocument | null {
  const transcript = selectedTranscript.value;
  return transcript?.status === 'completed' ? transcript : null;
}

function cancelAiClipUsageEstimateRefresh() {
  if (aiClipUsageEstimateTimer !== null) {
    clearTimeout(aiClipUsageEstimateTimer);
    aiClipUsageEstimateTimer = null;
  }
  aiClipUsageEstimateController?.abort();
  aiClipUsageEstimateController = null;
}

function cancelAiEditUsageEstimateRefresh() {
  if (aiEditUsageEstimateTimer !== null) {
    clearTimeout(aiEditUsageEstimateTimer);
    aiEditUsageEstimateTimer = null;
  }
  aiEditUsageEstimateController?.abort();
  aiEditUsageEstimateController = null;
}

function scheduleAiClipUsageEstimateRefresh() {
  cancelAiClipUsageEstimateRefresh();
  const transcript = selectedCompletedTranscriptForAiUsageEstimate();
  const userPrompt = aiClipPrompt.value.trim();
  const model = aiEditModel.value.trim();
  aiClipUsageEstimateRequestId += 1;
  const requestId = aiClipUsageEstimateRequestId;

  if (!transcript || !userPrompt || !model) {
    aiClipUsageEstimate.value = null;
    aiClipUsageEstimatePending.value = false;
    aiClipUsageEstimateError.value = null;
    return;
  }

  aiClipUsageEstimatePending.value = true;
  aiClipUsageEstimateError.value = null;
  aiClipUsageEstimateTimer = setTimeout(() => {
    aiClipUsageEstimateTimer = null;
    void refreshAiClipUsageEstimate(requestId, transcript, userPrompt, model);
  }, AI_USAGE_ESTIMATE_DEBOUNCE_MS);
}

function scheduleAiEditUsageEstimateRefresh() {
  cancelAiEditUsageEstimateRefresh();
  const transcript = selectedCompletedTranscriptForAiUsageEstimate();
  const userPrompt = aiEditPrompt.value.trim();
  const model = aiEditModel.value.trim();
  aiEditUsageEstimateRequestId += 1;
  const requestId = aiEditUsageEstimateRequestId;

  if (!transcript || !userPrompt || !model) {
    aiEditUsageEstimate.value = null;
    aiEditUsageEstimatePending.value = false;
    aiEditUsageEstimateError.value = null;
    return;
  }

  aiEditUsageEstimatePending.value = true;
  aiEditUsageEstimateError.value = null;
  aiEditUsageEstimateTimer = setTimeout(() => {
    aiEditUsageEstimateTimer = null;
    void refreshAiEditUsageEstimate(requestId, transcript, userPrompt, model);
  }, AI_USAGE_ESTIMATE_DEBOUNCE_MS);
}

async function refreshAiClipUsageEstimate(
  requestId: number,
  transcript: TranscriptDocument,
  userPrompt: string,
  model: string,
) {
  const controller = new AbortController();
  aiClipUsageEstimateController = controller;

  try {
    const preflight = await preflightAiClipProposalOffMainThread(
      {
        transcript,
        userPrompt,
        settings: {
          providerId: aiEditProviderId.value,
          model,
          maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
        },
        chunking: {
          enabled: true,
          dedup: false,
          contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
        },
      },
      { signal: controller.signal },
    );

    if (requestId !== aiClipUsageEstimateRequestId) {
      return;
    }

    aiClipUsageEstimate.value = createAiUsageEstimateView({
      kind: 'clip',
      preflight,
      provider: selectedAiEditProvider.value,
      modelPreset: selectedAiEditModelPreset.value ?? null,
    });
  } catch (error) {
    if (requestId !== aiClipUsageEstimateRequestId || isAbortError(error)) {
      return;
    }

    aiClipUsageEstimate.value = null;
    aiClipUsageEstimateError.value = aiUsageEstimateErrorMessage(error, 'AI clipping');
  } finally {
    if (requestId === aiClipUsageEstimateRequestId) {
      aiClipUsageEstimatePending.value = false;
      aiClipUsageEstimateController = null;
    }
  }
}

async function refreshAiEditUsageEstimate(
  requestId: number,
  transcript: TranscriptDocument,
  userPrompt: string,
  model: string,
) {
  const controller = new AbortController();
  aiEditUsageEstimateController = controller;

  try {
    const preflight = await preflightAiEditProposalOffMainThread(
      {
        transcript,
        userPrompt,
        settings: {
          providerId: aiEditProviderId.value,
          model,
          maxCompletionTokens: normalizedAiEditMaxCompletionTokens.value,
        },
        chunking: {
          enabled: true,
          contextWindowTokens: normalizedAiEditContextWindowTokens.value ?? undefined,
        },
      },
      { signal: controller.signal },
    );

    if (requestId !== aiEditUsageEstimateRequestId) {
      return;
    }

    aiEditUsageEstimate.value = createAiUsageEstimateView({
      kind: 'edit',
      preflight,
      provider: selectedAiEditProvider.value,
      modelPreset: selectedAiEditModelPreset.value ?? null,
    });
  } catch (error) {
    if (requestId !== aiEditUsageEstimateRequestId || isAbortError(error)) {
      return;
    }

    aiEditUsageEstimate.value = null;
    aiEditUsageEstimateError.value = aiUsageEstimateErrorMessage(error, 'AI editing');
  } finally {
    if (requestId === aiEditUsageEstimateRequestId) {
      aiEditUsageEstimatePending.value = false;
      aiEditUsageEstimateController = null;
    }
  }
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError';
}

function aiUsageEstimateErrorMessage(error: unknown, label: string) {
  return error instanceof Error ? error.message : `${label} usage estimate failed.`;
}

watch(
  [
    () => selectedTranscript.value,
    () => aiClipPrompt.value,
    () => aiEditProviderId.value,
    () => aiEditModel.value,
    () => normalizedAiEditMaxCompletionTokens.value,
    () => normalizedAiEditContextWindowTokens.value,
  ],
  scheduleAiClipUsageEstimateRefresh,
  { flush: 'post', immediate: true },
);

watch(
  [
    () => selectedTranscript.value,
    () => aiEditPrompt.value,
    () => aiEditProviderId.value,
    () => aiEditModel.value,
    () => normalizedAiEditMaxCompletionTokens.value,
    () => normalizedAiEditContextWindowTokens.value,
  ],
  scheduleAiEditUsageEstimateRefresh,
  { flush: 'post', immediate: true },
);

function appendStartForTrack(trackId: string) {
  const track = timeline.value.tracks.find((item) => item.id === trackId);
  return track ? track.clips.reduce((max, clip) => Math.max(max, clip.start + clip.duration), track.clips.length > 0 ? 1 : 0) : 0;
}

function resetTranscriptEditPreview() {
  transcriptDraftSelection.value = null;
  transcriptPreEditPreviewActive.value = false;
}

function normalizedTranscriptSelectionDraft(selection: TranscriptSelectionDraft): TranscriptSelectionDraft {
  const transcript = selectedTranscript.value;
  const sourceDuration = selectedTranscriptionAsset.value?.duration ?? transcript?.sourceDuration ?? Math.max(selection.start, selection.end);
  const start = clamp(Math.min(selection.start, selection.end), 0, sourceDuration);
  const end = clamp(Math.max(selection.start, selection.end), start, sourceDuration);

  return {
    transcriptId: selection.transcriptId,
    assetId: selection.assetId,
    start,
    end,
    label: selection.label.trim() || `${formatTimecode(secondsToFrames(start, fps.value), fps.value)} selection`,
  };
}

function transcriptRangeToTimelineHighlight(range: TranscriptSelectionRange | TranscriptSelectionDraft, active: boolean): TimelineSourceHighlight {
  const assetId = 'assetId' in range ? range.assetId : range.sourceAssetId;
  return {
    id: active ? `draft:${range.transcriptId}:${range.start}:${range.end}` : 'id' in range ? range.id : `selection:${range.transcriptId}:${range.start}:${range.end}`,
    assetId,
    startFrame: secondsToFrames(range.start, fps.value),
    endFrame: secondsToFrames(range.end, fps.value),
    active,
  };
}

function timelineSpansForTranscriptRanges(ranges: readonly TranscriptSelectionRange[]) {
  const spans: { readonly start: number; readonly end: number }[] = [];

  for (const range of mergeTranscriptRanges(ranges)) {
    for (const track of timeline.value.tracks) {
      for (const clip of track.clips) {
        if (clip.assetId !== range.sourceAssetId) {
          continue;
        }

        const clipSourceStart = clip.sourceStart;
        const clipSourceEnd = clip.sourceStart + clip.duration;
        const sourceStart = Math.max(range.start, clipSourceStart);
        const sourceEnd = Math.min(range.end, clipSourceEnd);
        if (sourceEnd <= sourceStart) {
          continue;
        }

        spans.push({
          start: clip.start + sourceStart - clip.sourceStart,
          end: clip.start + sourceEnd - clip.sourceStart,
        });
      }
    }
  }

  return mergeTimeSpans(spans);
}

function transcriptPreEditStartForTime(time: number) {
  const spans = transcriptPreEditSpans.value;
  if (spans.length === 0) {
    return null;
  }

  const currentSpan = spans.find((span) => time >= span.start && time < span.end);
  if (currentSpan) {
    return time;
  }

  return spans.find((span) => span.start >= time)?.start ?? spans[0].start;
}

function advanceTranscriptPreEditTime(time: number, delta: number) {
  let nextTime = time + Math.max(0, delta);
  const spans = transcriptPreEditSpans.value;
  if (spans.length === 0) {
    return { time: nextTime, ended: true };
  }

  let spanIndex = spans.findIndex((span) => time >= span.start && time < span.end);
  if (spanIndex === -1) {
    const start = transcriptPreEditStartForTime(time);
    if (start === null) {
      return { time: nextTime, ended: true };
    }
    nextTime = start + Math.max(0, delta);
    spanIndex = spans.findIndex((span) => nextTime >= span.start && nextTime < span.end);
    if (spanIndex === -1) {
      spanIndex = spans.findIndex((span) => span.start >= start);
    }
  }

  while (spanIndex >= 0 && spanIndex < spans.length) {
    const span = spans[spanIndex];
    if (nextTime < span.end) {
      return { time: Math.max(span.start, nextTime), ended: false };
    }

    const overflow = nextTime - span.end;
    const nextSpan = spans[spanIndex + 1];
    if (!nextSpan) {
      return { time: span.end, ended: true };
    }

    nextTime = nextSpan.start + overflow;
    spanIndex += 1;
  }

  return { time: spans[spans.length - 1].end, ended: true };
}

function mergeTranscriptRanges(ranges: readonly TranscriptSelectionRange[]) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TranscriptSelectionRange[] = [];

  for (const range of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous || previous.sourceAssetId !== range.sourceAssetId || range.start > previous.end + 1 / fps.value) {
      merged.push(range);
      continue;
    }

    merged[merged.length - 1] = {
      ...previous,
      end: Math.max(previous.end, range.end),
      label: previous.label && range.label ? `${previous.label} ${range.label}` : previous.label ?? range.label,
    };
  }

  return merged;
}

function mergeTimeSpans(spans: readonly { readonly start: number; readonly end: number }[]) {
  const sorted = [...spans].filter((span) => span.end > span.start).sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number }[] = [];

  for (const span of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous || span.start > previous.end + 1 / fps.value) {
      merged.push({ start: span.start, end: span.end });
      continue;
    }

    previous.end = Math.max(previous.end, span.end);
  }

  return merged;
}

function timeRangesOverlap(startA: number, endA: number, startB: number, endB: number) {
  return startA < endB && endA > startB;
}

function findTimelineTimeForSource(assetId: string, sourceTime: number) {
  for (const track of timeline.value.tracks) {
    for (const clip of track.clips) {
      if (clip.assetId !== assetId) {
        continue;
      }

      const sourceEnd = clip.sourceStart + clip.duration;
      if (sourceTime >= clip.sourceStart && sourceTime <= sourceEnd) {
        return {
          clipId: clip.id,
          timelineTime: clip.start + sourceTime - clip.sourceStart,
        };
      }
    }
  }

  return null;
}

function localAiClipPreviewTimeForSource(candidate: AiClipResolvedCandidate, sourceTime: number) {
  let cursor = 0;

  for (const range of candidate.sourceRanges) {
    const rangeDuration = Math.max(0, range.end - range.start);
    if (sourceTime >= range.start && sourceTime <= range.end) {
      return cursor + clamp(sourceTime, range.start, range.end) - range.start;
    }
    cursor += rangeDuration;
  }

  return 0;
}

function safeFileStem(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'transcript';
}

function createBrowserJobId(prefix: string) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now().toString(36)}`;
}

function startTransportClock() {
  stopTransportClock();
  let previousTickAt = performance.now();

  const tick = (now: number) => {
    const delta = Math.max(0, (now - previousTickAt) / 1000);
    previousTickAt = now;
    const duration = snapshot.value.duration;
    const advanced = transcriptPreEditPreviewActive.value
      ? advanceTranscriptPreEditTime(playheadTime.value, delta)
      : { time: Math.min(duration, playheadTime.value + delta), ended: false };
    const nextTime = Math.min(duration, advanced.time);
    engine.setPlayheadTime(nextTime);

    if (advanced.ended || nextTime >= duration) {
      isPlaying.value = false;
      timelineAudio.stop();
      transportFrameId = null;
      return;
    }

    transportFrameId = requestAnimationFrame(tick);
  };

  transportFrameId = requestAnimationFrame(tick);
}

function stopTransportClock() {
  if (transportFrameId !== null) {
    cancelAnimationFrame(transportFrameId);
    transportFrameId = null;
  }
}

function startAiClipPreviewClock() {
  stopAiClipPreviewClock();
  let previousTickAt = performance.now();

  const tick = (now: number) => {
    const delta = Math.max(0, (now - previousTickAt) / 1000);
    previousTickAt = now;
    const duration = aiClipPreviewDuration.value;
    const nextTime = Math.min(duration, aiClipPreviewTime.value + delta);
    aiClipPreviewTime.value = nextTime;

    if (nextTime >= duration) {
      isAiClipPreviewPlaying.value = false;
      aiClipPreviewFrameId = null;
      return;
    }

    aiClipPreviewFrameId = requestAnimationFrame(tick);
  };

  aiClipPreviewFrameId = requestAnimationFrame(tick);
}

function stopAiClipPreviewClock() {
  if (aiClipPreviewFrameId !== null) {
    cancelAnimationFrame(aiClipPreviewFrameId);
    aiClipPreviewFrameId = null;
  }
}

function toViewAsset(asset: MediaAsset | undefined): EditorAsset | null {
  if (!asset) {
    return null;
  }

  const viewAsset: EditorAsset = {
    id: asset.id,
    name: asset.name,
    kind: asset.kind,
    url: asset.src,
    duration: asset.duration ?? 0,
    size: typeof asset.metadata?.size === 'number' ? asset.metadata.size : 0,
  };

  if (asset.intrinsicWidth !== undefined) {
    viewAsset.width = asset.intrinsicWidth;
  }

  if (asset.intrinsicHeight !== undefined) {
    viewAsset.height = asset.intrinsicHeight;
  }

  return viewAsset;
}

function toViewTrack(track: TimelineTrack): EditorTrack {
  return {
    id: track.id,
    name: track.name,
    kind: track.kind,
    muted: track.muted,
    solo: false,
    clips: track.clips.map(toViewClip).filter((clip): clip is EditorClip => Boolean(clip)),
  };
}

function toViewCaptionTrack(track: CaptionTrack): EditorCaptionTrack {
  return {
    id: track.id,
    name: track.name,
    language: track.language,
    editable: track.editable,
    hidden: track.hidden,
    cueCount: track.cues.length,
    sourceTranscriptId: track.source?.transcriptId,
    sourceAssetId: track.source?.sourceAssetId,
    cues: track.cues.map((cue) => ({
      id: cue.id,
      startFrame: secondsToFrames(cue.start, fps.value),
      endFrame: Math.max(secondsToFrames(cue.start, fps.value) + 1, secondsToFrames(cue.end, fps.value)),
      text: cue.text,
      hidden: cue.hidden,
    })),
  };
}

function toViewClip(clip: TimelineClip | undefined): EditorClip | null {
  if (!clip) {
    return null;
  }

  return toViewClipForProject(clip, project.value);
}

function toViewClipForProject(clip: TimelineClip, sourceProject: EditorProject): EditorClip {
  const track = sourceProject.timeline.tracks.find((item) => item.id === clip.trackId);
  const kind = track?.kind ?? 'video';

  return {
    id: clip.id,
    assetId: clip.assetId,
    trackId: clip.trackId,
    kind,
    name: clip.name ?? sourceProject.mediaAssets[clip.assetId]?.name ?? 'Untitled clip',
    startFrame: secondsToFrames(clip.start, fps.value),
    durationFrames: secondsToFrames(clip.duration, fps.value),
    sourceStartFrame: secondsToFrames(clip.sourceStart, fps.value),
    layer: videoLayerForTrack(clip.trackId),
    volume: clip.audio.volume,
    muted: clip.audio.muted,
    transform: {
      scale: (clip.transform.scaleX + clip.transform.scaleY) / 2,
      x: clip.transform.x,
      y: clip.transform.y,
      rotation: clip.transform.rotation,
      cropTop: clip.crop.top,
      cropRight: clip.crop.right,
      cropBottom: clip.crop.bottom,
      cropLeft: clip.crop.left,
    },
  };
}

function findEngineClip(clipId: string) {
  for (const track of timeline.value.tracks) {
    const clip = track.clips.find((item) => item.id === clipId);
    if (clip) {
      return clip;
    }
  }

  return undefined;
}

function findEngineTrackForClip(clipId: string) {
  return timeline.value.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
}

async function readMediaMetadata(url: string, kind: EditorAsset['kind']) {
  if (kind === 'image') {
    return new Promise<{ duration: number; width?: number; height?: number }>((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ duration: 5, width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ duration: 5 });
      image.src = url;
    });
  }

  return new Promise<{ duration: number; width?: number; height?: number }>((resolve) => {
    const media = document.createElement(kind === 'audio' ? 'audio' : 'video');
    media.preload = 'metadata';
    media.onloadedmetadata = () =>
      resolve({
        duration: Number.isFinite(media.duration) ? media.duration : 5,
        width: kind === 'video' ? (media as HTMLVideoElement).videoWidth : undefined,
        height: kind === 'video' ? (media as HTMLVideoElement).videoHeight : undefined,
      });
    media.onerror = () => resolve({ duration: 5 });
    media.src = url;
    media.load();
  });
}

function videoLayerForTrack(trackId: string) {
  return trackId === VIDEO_OVERLAY_TRACK_ID ? 2 : trackId === VIDEO_PRIMARY_TRACK_ID ? 1 : 0;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function workspaceSectionLabel(sectionId: WorkspaceSectionId) {
  return WORKSPACE_SECTIONS.find((section) => section.id === sectionId)?.label ?? sectionId;
}

function isWorkspaceSectionVisible(sectionId: WorkspaceSectionId) {
  return workspaceLayout.value.some((panel) => panel.id === sectionId && panel.visible);
}

function toggleWorkspaceSection(sectionId: WorkspaceSectionId, visible: boolean) {
  workspaceLayout.value = workspaceLayout.value.map((panel) => (panel.id === sectionId ? { ...panel, visible } : panel));
}

function revealWorkspaceSection(sectionId: WorkspaceSectionId) {
  workspaceLayout.value = workspaceLayout.value.map((panel) => (panel.id === sectionId ? { ...panel, visible: true } : panel));
  projectStatus.value = `${workspaceSectionLabel(sectionId)} panel opened`;
}

function applyWorkspacePreset(presetId: WorkspacePresetId) {
  workspaceLayout.value = createWorkspaceLayoutForPreset(presetId);
}

function moveWorkspacePanel(sectionId: WorkspaceSectionId, direction: -1 | 1) {
  const visiblePanels = workspaceLayout.value
    .map((panel, index) => ({ panel, index }))
    .filter(({ panel }) => panel.visible);
  const visibleIndex = visiblePanels.findIndex(({ panel }) => panel.id === sectionId);
  const target = visiblePanels[visibleIndex + direction];
  if (visibleIndex === -1 || !target) {
    return;
  }

  const sourceIndex = visiblePanels[visibleIndex].index;
  const targetIndex = target.index;
  const nextLayout = [...workspaceLayout.value];
  nextLayout[sourceIndex] = workspaceLayout.value[targetIndex];
  nextLayout[targetIndex] = workspaceLayout.value[sourceIndex];
  workspaceLayout.value = nextLayout;
}

function resizeWorkspacePanel(sectionId: WorkspaceSectionId, delta: number) {
  workspaceLayout.value = workspaceLayout.value.map((panel) =>
    panel.id === sectionId ? { ...panel, size: clamp(panel.size + delta, 0.6, 3.2) } : panel,
  );
}

function canMoveWorkspacePanel(sectionId: WorkspaceSectionId, direction: -1 | 1) {
  const visibleIndex = visibleWorkspacePanels.value.findIndex((panel) => panel.id === sectionId);
  return visibleIndex >= 0 && visibleIndex + direction >= 0 && visibleIndex + direction < visibleWorkspacePanels.value.length;
}

function workspaceRowStyle(row: WorkspaceLayoutRow): CSSProperties {
  if (!row.timeline) {
    return {};
  }

  const panel = row.sections[0];
  return {
    flexBasis: `${Math.round(170 + (panel?.size ?? 1) * 90)}px`,
  };
}

function workspacePanelStyle(panel: WorkspacePanelState): CSSProperties {
  if (panel.id === 'timeline') {
    return {};
  }

  return {
    flex: `${panel.size} ${panel.size} 0`,
  };
}

defineExpose({
  fastAiClipMaker: {
    runs: fastAiClipMakerRunRecords,
    selectedRuns: selectedFastAiClipMakerRunRecords,
    activeRun: activeFastAiClipMakerRun,
    activeProposal: activeFastAiClipMakerProposal,
    candidateStatuses: fastAiClipMakerCandidateStatuses,
    acceptedCandidates: acceptedFastAiClipMakerCandidates,
    isRunning: isFastAiClipMakerRunning,
    phase: fastAiClipMakerPhase,
    error: fastAiClipMakerError,
    start: startFastAiClipMakerRun,
    cancel: cancelFastAiClipMakerRun,
    setActiveRun: setActiveFastAiClipMakerRun,
    clearRun: clearFastAiClipMakerRun,
    updateCandidateReviewState: updateFastAiClipMakerCandidateReviewState,
    acceptCandidate: acceptFastAiClipMakerCandidate,
    deleteCandidate: deleteFastAiClipMakerCandidate,
    restoreCandidate: restoreFastAiClipMakerCandidate,
    previewCandidate: previewFastAiClipMakerCandidate,
    createProject: createFastAiClipMakerProject,
    exportCandidates: exportFastAiClipMakerCandidates,
  },
});

watch(
  routeSyncKey,
  (nextRouteKey, previousRouteKey) => {
    if (nextRouteKey === previousRouteKey) {
      return;
    }

    if (ignoredRouteSyncKey === nextRouteKey) {
      ignoredRouteSyncKey = null;
      return;
    }

    void syncProjectFromRoute();
  },
);

onMounted(() => {
  window.addEventListener('beforeunload', handleBeforeUnload);
  void refreshApiKeyVaultStatus().then(() => {
    if (apiKeyVaultSession.isUnlocked()) {
      void loadAiEditApiKeyFromVault(aiEditProviderId.value);
      void loadTranscriptionApiKeyFromVault(transcriptionProviderId.value);
    }
  });
  void syncProjectFromRoute({ confirmDiscard: false });
});

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload);
  unsubscribe();
  cancelExport();
  cancelTranscription();
  cancelAiEditProposal();
  cancelAiClipProposal();
  cancelFastAiClipMakerRun();
  cancelAiClipUsageEstimateRefresh();
  cancelAiEditUsageEstimateRefresh();
  resolveAiClipChunkingConfirmation('cancel');
  cancelAiClipExport();
  resolveTranscriptReuse(null);
  revokeExportUrl();
  revokeAiClipExportUrls();
  timelineAudio.destroy();
  if (transcriptionApiKeyVaultAutosaveTimer !== null) {
    clearTimeout(transcriptionApiKeyVaultAutosaveTimer);
  }
  for (const url of objectUrls) {
    URL.revokeObjectURL(url);
  }
});
</script>

<template>
  <div class="app-frame">
    <TopAppBar
      v-if="!isGuidedFastMode"
      :project-name="project.name"
      :can-export="tracks.some((track) => track.clips.length > 0)"
      :workspace-sections="WORKSPACE_SECTIONS"
      :visible-sections="visibleWorkspaceSectionIds"
      :workspace-presets="WORKSPACE_PRESETS"
      @new-project="newProject"
      @open-projects="openProjects"
      @split="splitSelectedClip"
      @delete="removeSelectedClip"
      @new-layer="newTimelineLayer"
      @delete-layer="deleteSelectedLayer"
      @export="openExportDialog"
      @save="saveProject"
      @load="loadSavedProject"
      @toggle-section="toggleWorkspaceSection"
      @apply-preset="applyWorkspacePreset"
    />

    <header v-if="isGuidedFastMode" class="guided-fast-header">
      <div class="guided-fast-title">
        <span>Dexter Frame</span>
        <h1>{{ guidedFastModeTitle }}</h1>
        <strong>{{ project.name }}</strong>
      </div>

      <div class="guided-fast-actions">
        <button class="secondary-action compact" type="button" @click="openProjects">
          <ArrowLeft :size="15" />
          <span>Projects</span>
        </button>
        <button class="secondary-action compact" type="button" @click="openFullEditor">
          <ExternalLink :size="15" />
          <span>Full Editor</span>
        </button>
        <button class="primary-action guided-save-action" type="button" @click="saveProject">
          <Save :size="15" />
          <span>Save</span>
        </button>
      </div>
    </header>

    <main
      v-if="isGuidedFastMode"
      class="guided-fast-workspace"
      @dragenter.prevent="dragActive = true"
      @dragover.prevent="dragActive = true"
      @dragleave.prevent="dragActive = false"
      @drop.prevent="
        dragActive = false;
        importFiles($event.dataTransfer?.files ?? []);
      "
    >
      <div v-if="dragActive" class="drop-overlay">
        <span>Drop media to import</span>
      </div>

      <section class="guided-fast-shell" :aria-label="`${guidedFastModeTitle} wizard`">
        <nav class="guided-fast-stepper" :aria-label="`${guidedFastModeTitle} steps`">
          <template v-if="isGuidedFastAiClipMaker">
            <button
              v-for="(step, index) in guidedFastAiClipMakerSteps"
              :key="step.id"
              class="guided-step-tab"
              :class="{ active: guidedFastAiClipMakerStep === step.id, complete: step.complete }"
              type="button"
              :disabled="!step.available"
              @click="goToGuidedFastAiClipMakerStep(step.id)"
            >
              <span class="guided-step-number">{{ index + 1 }}</span>
              <span class="guided-step-copy">
                <strong>{{ step.label }}</strong>
                <small>{{ step.summary }}</small>
              </span>
            </button>
          </template>
          <template v-else>
            <button
              v-for="(step, index) in guidedFastAiEditorSteps"
              :key="step.id"
              class="guided-step-tab"
              :class="{ active: guidedFastAiEditorStep === step.id, complete: step.complete }"
              type="button"
              :disabled="!step.available"
              @click="goToGuidedFastAiEditorStep(step.id)"
            >
              <span class="guided-step-number">{{ index + 1 }}</span>
              <span class="guided-step-copy">
                <strong>{{ step.label }}</strong>
                <small>{{ step.summary }}</small>
              </span>
            </button>
          </template>
        </nav>

        <section
          v-if="
            (isGuidedFastAiClipMaker && guidedFastAiClipMakerStep === 'transcription') ||
            (isGuidedFastAiEditor && guidedFastAiEditorStep === 'transcription')
          "
          class="guided-fast-step guided-fast-step-source"
        >
          <section class="panel guided-source-panel" aria-label="Source and transcription">
            <header class="panel-header">
              <h2>Step 1: Source and transcription</h2>
              <span class="selection-count">{{ assets.length }} files</span>
            </header>

            <label class="guided-import-target">
              <Upload :size="18" />
              <span>Import video or audio</span>
              <input type="file" multiple accept="video/*,audio/*" @change="importFromFileInput" />
            </label>

            <div v-if="assets.length > 0" class="guided-source-list">
              <button
                v-for="asset in assets"
                :key="asset.id"
                class="guided-source-card"
                :class="{ selected: asset.id === selectedTranscriptionAsset?.id }"
                type="button"
                @click="selectMediaAsset(asset)"
              >
                <span class="guided-source-thumb">
                  <video v-if="asset.kind === 'video'" :src="asset.url" muted preload="metadata" />
                  <FileAudio2 v-else-if="asset.kind === 'audio'" :size="24" />
                  <ImageIcon v-else :size="24" />
                </span>
                <span class="guided-source-meta">
                  <strong>{{ asset.name }}</strong>
                  <small>{{ asset.kind }} · {{ formatDuration(asset.duration) }} · {{ formatBytes(asset.size) }}</small>
                </span>
              </button>
            </div>

            <div v-else class="empty-state guided-source-empty">
              <Film :size="22" />
              <p>No source selected.</p>
            </div>

            <section v-if="selectedTranscriptionAsset" ref="guidedTranscriptionCard" class="guided-transcription-card" aria-label="Transcription settings">
              <div class="section-title">
                <h3>Transcription settings</h3>
                <span class="selection-count">{{ selectedTranscript?.status ?? 'Needed' }}</span>
              </div>

              <dl class="meta-list guided-source-summary">
                <div>
                  <dt>Source</dt>
                  <dd>{{ selectedTranscriptionAsset.name }}</dd>
                </div>
                <div v-if="selectedTranscript">
                  <dt>Transcript</dt>
                  <dd>{{ selectedTranscript.words.length }} words · {{ selectedTranscript.modelId }}</dd>
                </div>
              </dl>

              <div v-if="selectedTranscriptionAsset.kind === 'image'" class="inspector-empty guided-step-message">
                <p>Select a video or audio source to transcribe.</p>
              </div>

              <template v-else>
                <div class="guided-transcription-fields">
                  <label class="export-field compact">
                    <span>Provider</span>
                    <select :value="transcriptionProviderId" :disabled="isTranscribing" @change="updateTranscriptionProvider(($event.target as HTMLSelectElement).value as TranscriptionProviderId)">
                      <option v-for="provider in transcriptionProviderOptions" :key="provider.id" :value="provider.id">
                        {{ provider.label }}
                      </option>
                    </select>
                  </label>

                  <label class="export-field compact">
                    <span>Model</span>
                    <input class="text-control" type="text" :value="selectedTranscriptionModelLabel" disabled />
                  </label>

                  <label class="export-field compact">
                    <span>API key</span>
                    <input
                      class="text-control"
                      type="password"
                      autocomplete="off"
                      spellcheck="false"
                      :value="transcriptionApiKey"
                      :disabled="isTranscribing"
                      @input="updateTranscriptionApiKey(($event.target as HTMLInputElement).value)"
                    />
                  </label>

                  <button class="secondary-action compact transcription-vault-action" type="button" :disabled="isTranscribing" @click="openApiKeyVault('transcription')">
                    <KeyRound :size="14" />
                    <span>Vault</span>
                  </button>

                  <button
                    v-if="apiKeyVaultUnlocked"
                    class="secondary-action compact transcription-vault-action"
                    type="button"
                    title="Save current transcription key to vault"
                    :disabled="isTranscribing || !canSaveTranscriptionApiKeyToVault"
                    @click="saveCurrentTranscriptionApiKeyToVault"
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
                      :value="transcriptionLanguage"
                      :disabled="isTranscribing"
                      @input="transcriptionLanguage = ($event.target as HTMLInputElement).value"
                    />
                  </label>

                  <label v-if="selectedTranscriptionProvider.capabilities.supportsPrompt" class="export-field compact full">
                    <span>Prompt</span>
                    <textarea
                      class="text-control textarea-control"
                      rows="3"
                      :value="transcriptionPrompt"
                      :disabled="isTranscribing"
                      @input="transcriptionPrompt = ($event.target as HTMLTextAreaElement).value"
                    />
                  </label>
                </div>

                <p class="transcription-disclosure">
                  Remote transcription sends this media to {{ selectedTranscriptionProvider.capabilities.label }}. Keys stay session-only unless you save them to the local vault.
                  <span v-if="transcriptionApiKeyVaultSaveStatus"> {{ transcriptionApiKeyVaultSaveStatus }}</span>
                </p>

                <div class="guided-transcription-actions">
                  <button class="primary-action export-start" type="button" :disabled="!canUseGuidedTranscriptionPrimaryAction" @click="continueGuidedTranscriptionStep">
                    <Loader2 v-if="isTranscribing" class="spin" :size="15" />
                    <FileText v-else :size="15" />
                    <span>{{ guidedTranscriptionPrimaryLabel }}</span>
                  </button>
                  <button v-if="isTranscribing" class="icon-button danger" type="button" title="Cancel transcription" @click="cancelTranscription">
                    <Square :size="16" />
                  </button>
                  <label class="secondary-action compact transcript-import-action" :class="{ disabled: isTranscribing }">
                    <Upload :size="14" />
                    <span>Import transcript</span>
                    <input type="file" accept=".vtt,.srt,.json,text/vtt,application/json,text/plain" :disabled="isTranscribing" @change="importTranscriptFromFileInput" />
                  </label>
                </div>
              </template>

              <div v-if="transcriptionProgress || transcriptionError" class="guided-transcription-progress">
                <p v-if="transcriptionProgress" class="progress-label">
                  <span>{{ transcriptionProgress.phase }}</span>
                  <strong>{{ transcriptionProgressPercent }}%</strong>
                </p>
                <div v-if="transcriptionProgress" class="linear-progress">
                  <span :style="{ width: `${transcriptionProgressPercent}%` }" />
                </div>
                <p v-if="transcriptionError" class="export-error">{{ transcriptionError }}</p>
              </div>
            </section>
          </section>
        </section>

        <section v-else-if="isGuidedFastAiClipMaker && guidedFastAiClipMakerStep === 'generation'" class="guided-fast-step guided-fast-step-generation">
          <FastAiClipMakerPanel
            class="guided-fast-controls"
            mode="guided-generation"
            :asset="selectedTranscriptionAsset"
            :transcript="selectedTranscript"
            :is-transcribing="isTranscribing"
            :transcription-progress="transcriptionProgress?.progress ?? null"
            :transcription-phase="transcriptionProgress?.phase ?? null"
            :ai-edit-provider-id="aiEditProviderId"
            :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
            :ai-edit-base-url="aiEditBaseUrl"
            :ai-edit-model="aiEditModel"
            :ai-edit-api-key="aiEditApiKey"
            :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
            :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
            :ai-clip-prompt="aiClipPrompt"
            :ai-edit-temperature="normalizedAiEditTemperature"
            :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
            :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
            :ai-edit-json-mode="aiEditJsonMode"
            :ai-clip-proposal="activeFastAiClipMakerProposal"
            :ai-usage-estimate="aiClipUsageEstimate"
            :is-ai-usage-estimate-pending="aiClipUsageEstimatePending"
            :ai-usage-estimate-error="aiClipUsageEstimateError"
            :candidate-statuses="fastAiClipMakerCandidateStatuses"
            :is-ai-clipping="isFastAiClipMakerRunning"
            :ai-clip-phase="fastAiClipMakerPhase"
            :ai-clip-error="fastAiClipMakerError"
            :export-settings="aiClipExportSettings"
            :export-format-options="EXPORT_FORMAT_OPTIONS"
            :export-size-options="EXPORT_SIZE_OPTIONS"
            :export-quality-options="EXPORT_QUALITY_OPTIONS"
            :export-fps-options="EXPORT_FPS_OPTIONS"
            :export-bitrate-options="EXPORT_BITRATE_OPTIONS"
            :export-resolved-width="selectedAiClipExportSize.width"
            :export-resolved-height="selectedAiClipExportSize.height"
            :is-exporting="isAiClipExporting"
            :export-progress="aiClipExportProgress"
            :export-phase="aiClipExportPhase"
            :export-error="aiClipExportError"
            :export-results="aiClipExportResults"
            :export-candidate-id="aiClipExportCandidateId"
            :preview-candidate-id="aiClipPreviewSource === 'fast-ai-clip-maker' ? aiClipPreviewCandidateId : null"
            @update:ai-edit-provider-id="updateAiEditProvider"
            @update:ai-edit-base-url="aiEditBaseUrl = $event"
            @update:ai-edit-model="updateAiEditModel"
            @update:ai-edit-api-key="updateAiEditApiKey"
            @update:ai-clip-prompt="aiClipPrompt = $event"
            @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
            @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
            @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
            @update:ai-edit-json-mode="aiEditJsonMode = $event"
            @update:export-settings="updateAiClipExportSettings"
            @request-transcription="goToGuidedFastAiClipMakerStep('transcription')"
            @start-ai-clip="generateGuidedFastAiClips"
            @cancel-ai-clip="cancelFastAiClipMakerRun"
            @clear-ai-clip-proposal="clearFastAiClipMakerRun()"
            @preview-ai-clip-candidate="previewFastAiClipMakerCandidate({ candidateId: $event.candidateId, sourceTime: $event.start })"
            @accept-ai-clip-candidate="acceptFastAiClipMakerCandidate({ candidateId: $event })"
            @delete-ai-clip-candidate="deleteFastAiClipMakerCandidate({ candidateId: $event })"
            @restore-ai-clip-candidate="restoreFastAiClipMakerCandidate({ candidateId: $event })"
            @create-ai-clip-project="createFastAiClipMakerProject({ candidateId: $event })"
            @export-ai-clip-candidate="exportFastAiClipMakerCandidates({ candidateId: $event })"
            @export-all-ai-clip-candidates="exportFastAiClipMakerCandidates()"
            @cancel-ai-clip-export="cancelAiClipExport"
            @clear-ai-clip-export-results="clearAiClipExportResults"
            @open-api-key-vault="openApiKeyVault('llm')"
            @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
            @seek="seekTranscriptSource"
          />
        </section>

        <section v-else-if="isGuidedFastAiClipMaker" class="guided-fast-step guided-review-layout">
          <PreviewMonitor
            class="guided-preview-panel"
            :layers="clipsPreviewModeActive ? aiClipPreviewLayers : activeVisualLayers"
            :active-captions="clipsPreviewModeActive ? aiClipPreviewCaptions : activeCaptionCues"
            :aspect-ratio="clipsPreviewModeActive ? aiClipPreviewAspectRatio : timeline.settings.width / timeline.settings.height"
            :current-timecode="clipsPreviewModeActive ? aiClipPreviewCurrentTimecode : currentTimecode"
            :total-timecode="clipsPreviewModeActive ? aiClipPreviewTotalTimecode : totalTimecode"
            :is-playing="clipsPreviewModeActive ? isAiClipPreviewPlaying : isPlaying"
            :can-play="clipsPreviewModeActive ? canPlayAiClipPreview : canPlayTimeline"
            @seek-source="clipsPreviewModeActive ? updateAiClipPreviewFromSource($event) : updateFromPreview($event)"
            @playback-change="clipsPreviewModeActive ? updateAiClipPreviewPlaybackState($event) : updatePlaybackState($event)"
          />

          <FastAiClipMakerPanel
            class="guided-fast-controls"
            mode="guided-review"
            :asset="selectedTranscriptionAsset"
            :transcript="selectedTranscript"
            :is-transcribing="isTranscribing"
            :transcription-progress="transcriptionProgress?.progress ?? null"
            :transcription-phase="transcriptionProgress?.phase ?? null"
            :ai-edit-provider-id="aiEditProviderId"
            :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
            :ai-edit-base-url="aiEditBaseUrl"
            :ai-edit-model="aiEditModel"
            :ai-edit-api-key="aiEditApiKey"
            :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
            :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
            :ai-clip-prompt="aiClipPrompt"
            :ai-edit-temperature="normalizedAiEditTemperature"
            :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
            :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
            :ai-edit-json-mode="aiEditJsonMode"
            :ai-clip-proposal="activeFastAiClipMakerProposal"
            :ai-usage-estimate="aiClipUsageEstimate"
            :is-ai-usage-estimate-pending="aiClipUsageEstimatePending"
            :ai-usage-estimate-error="aiClipUsageEstimateError"
            :candidate-statuses="fastAiClipMakerCandidateStatuses"
            :is-ai-clipping="isFastAiClipMakerRunning"
            :ai-clip-phase="fastAiClipMakerPhase"
            :ai-clip-error="fastAiClipMakerError"
            :export-settings="aiClipExportSettings"
            :export-format-options="EXPORT_FORMAT_OPTIONS"
            :export-size-options="EXPORT_SIZE_OPTIONS"
            :export-quality-options="EXPORT_QUALITY_OPTIONS"
            :export-fps-options="EXPORT_FPS_OPTIONS"
            :export-bitrate-options="EXPORT_BITRATE_OPTIONS"
            :export-resolved-width="selectedAiClipExportSize.width"
            :export-resolved-height="selectedAiClipExportSize.height"
            :is-exporting="isAiClipExporting"
            :export-progress="aiClipExportProgress"
            :export-phase="aiClipExportPhase"
            :export-error="aiClipExportError"
            :export-results="aiClipExportResults"
            :export-candidate-id="aiClipExportCandidateId"
            :preview-candidate-id="aiClipPreviewSource === 'fast-ai-clip-maker' ? aiClipPreviewCandidateId : null"
            @update:ai-edit-provider-id="updateAiEditProvider"
            @update:ai-edit-base-url="aiEditBaseUrl = $event"
            @update:ai-edit-model="updateAiEditModel"
            @update:ai-edit-api-key="updateAiEditApiKey"
            @update:ai-clip-prompt="aiClipPrompt = $event"
            @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
            @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
            @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
            @update:ai-edit-json-mode="aiEditJsonMode = $event"
            @update:export-settings="updateAiClipExportSettings"
            @request-transcription="goToGuidedFastAiClipMakerStep('transcription')"
            @start-ai-clip="generateGuidedFastAiClips"
            @cancel-ai-clip="cancelFastAiClipMakerRun"
            @clear-ai-clip-proposal="clearFastAiClipMakerRun()"
            @preview-ai-clip-candidate="previewFastAiClipMakerCandidate({ candidateId: $event.candidateId, sourceTime: $event.start })"
            @accept-ai-clip-candidate="acceptFastAiClipMakerCandidate({ candidateId: $event })"
            @delete-ai-clip-candidate="deleteFastAiClipMakerCandidate({ candidateId: $event })"
            @restore-ai-clip-candidate="restoreFastAiClipMakerCandidate({ candidateId: $event })"
            @create-ai-clip-project="createFastAiClipMakerProject({ candidateId: $event })"
            @export-ai-clip-candidate="exportFastAiClipMakerCandidates({ candidateId: $event })"
            @export-all-ai-clip-candidates="exportFastAiClipMakerCandidates()"
            @cancel-ai-clip-export="cancelAiClipExport"
            @clear-ai-clip-export-results="clearAiClipExportResults"
            @open-api-key-vault="openApiKeyVault('llm')"
            @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
            @seek="seekTranscriptSource"
          />
        </section>

        <section v-else-if="isGuidedFastAiEditor && guidedFastAiEditorStep === 'edit'" class="guided-fast-step guided-fast-step-edit">
          <FastAiEditorPanel
            class="guided-fast-controls"
            mode="guided-edit"
            :asset="selectedTranscriptionAsset"
            :transcript="selectedTranscript"
            :selection-ranges="selectedTranscriptSelections"
            :pre-edit-preview-active="transcriptPreEditPreviewActive"
            :ai-edit-provider-id="aiEditProviderId"
            :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
            :ai-edit-base-url="aiEditBaseUrl"
            :ai-edit-model="aiEditModel"
            :ai-edit-api-key="aiEditApiKey"
            :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
            :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
            :ai-edit-prompt="aiEditPrompt"
            :ai-edit-temperature="normalizedAiEditTemperature"
            :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
            :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
            :ai-edit-json-mode="aiEditJsonMode"
            :ai-edit-proposal="aiEditProposal"
            :ai-usage-estimate="aiEditUsageEstimate"
            :is-ai-usage-estimate-pending="aiEditUsageEstimatePending"
            :ai-usage-estimate-error="aiEditUsageEstimateError"
            :is-ai-editing="isAiEditing"
            :ai-edit-error="aiEditError"
            @request-transcription="goToGuidedFastAiEditorStep('transcription')"
            @update:ai-edit-provider-id="updateAiEditProvider"
            @update:ai-edit-base-url="aiEditBaseUrl = $event"
            @update:ai-edit-model="updateAiEditModel"
            @update:ai-edit-api-key="updateAiEditApiKey"
            @update:ai-edit-prompt="aiEditPrompt = $event"
            @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
            @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
            @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
            @update:ai-edit-json-mode="aiEditJsonMode = $event"
            @start-ai-edit="generateGuidedFastAiEditorProposal"
            @cancel-ai-edit="cancelAiEditProposal"
            @use-ai-edit-proposal="useGuidedFastAiEditorProposal"
            @clear-ai-edit-proposal="clearAiEditProposal"
            @preview-edit="toggleTranscriptPreEditPreview"
            @apply-edit="applyGuidedFastAiEditorEdit"
            @clear-selections="clearGuidedFastAiEditorHighlights"
            @open-api-key-vault="openApiKeyVault('llm')"
            @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
            @seek="seekTranscriptSource"
          />
        </section>

        <section v-else-if="isGuidedFastAiEditor && guidedFastAiEditorStep === 'review'" class="guided-fast-step guided-review-layout">
          <PreviewMonitor
            class="guided-preview-panel"
            :layers="activeVisualLayers"
            :active-captions="activeCaptionCues"
            :aspect-ratio="timeline.settings.width / timeline.settings.height"
            :current-timecode="currentTimecode"
            :total-timecode="totalTimecode"
            :is-playing="isPlaying"
            :can-play="canPlayTimeline"
            @seek-source="updateFromPreview"
            @playback-change="updatePlaybackState"
          />

          <FastAiEditorPanel
            class="guided-fast-controls"
            mode="guided-review"
            :asset="selectedTranscriptionAsset"
            :transcript="selectedTranscript"
            :selection-ranges="selectedTranscriptSelections"
            :pre-edit-preview-active="transcriptPreEditPreviewActive"
            :ai-edit-provider-id="aiEditProviderId"
            :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
            :ai-edit-base-url="aiEditBaseUrl"
            :ai-edit-model="aiEditModel"
            :ai-edit-api-key="aiEditApiKey"
            :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
            :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
            :ai-edit-prompt="aiEditPrompt"
            :ai-edit-temperature="normalizedAiEditTemperature"
            :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
            :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
            :ai-edit-json-mode="aiEditJsonMode"
            :ai-edit-proposal="aiEditProposal"
            :ai-usage-estimate="aiEditUsageEstimate"
            :is-ai-usage-estimate-pending="aiEditUsageEstimatePending"
            :ai-usage-estimate-error="aiEditUsageEstimateError"
            :is-ai-editing="isAiEditing"
            :ai-edit-error="aiEditError"
            @request-transcription="goToGuidedFastAiEditorStep('transcription')"
            @update:ai-edit-provider-id="updateAiEditProvider"
            @update:ai-edit-base-url="aiEditBaseUrl = $event"
            @update:ai-edit-model="updateAiEditModel"
            @update:ai-edit-api-key="updateAiEditApiKey"
            @update:ai-edit-prompt="aiEditPrompt = $event"
            @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
            @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
            @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
            @update:ai-edit-json-mode="aiEditJsonMode = $event"
            @start-ai-edit="generateGuidedFastAiEditorProposal"
            @cancel-ai-edit="cancelAiEditProposal"
            @use-ai-edit-proposal="useGuidedFastAiEditorProposal"
            @clear-ai-edit-proposal="clearAiEditProposal"
            @preview-edit="toggleTranscriptPreEditPreview"
            @apply-edit="applyGuidedFastAiEditorEdit"
            @clear-selections="clearGuidedFastAiEditorHighlights"
            @open-api-key-vault="openApiKeyVault('llm')"
            @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
            @seek="seekTranscriptSource"
          />
        </section>
      </section>

      <footer class="guided-fast-status">
        <span>{{ projectStatusLabel }}</span>
      </footer>
    </main>

    <main
      v-if="!isGuidedFastMode"
      class="editor-workspace"
      @dragenter.prevent="dragActive = true"
      @dragover.prevent="dragActive = true"
      @dragleave.prevent="dragActive = false"
      @drop.prevent="
        dragActive = false;
        importFiles($event.dataTransfer?.files ?? []);
      "
    >
      <div v-if="dragActive" class="drop-overlay">
        <span>Drop media to import</span>
      </div>

      <div class="workspace-layout">
        <div
          v-for="row in workspaceLayoutRows"
          :key="row.key"
          class="workspace-row"
          :class="{ 'is-timeline-row': row.timeline }"
          :style="workspaceRowStyle(row)"
        >
          <WorkspacePanel
            v-for="panel in row.sections"
            :id="panel.id"
            :key="panel.id"
            :title="workspaceSectionLabel(panel.id)"
            :can-move-earlier="canMoveWorkspacePanel(panel.id, -1)"
            :can-move-later="canMoveWorkspacePanel(panel.id, 1)"
            :style="workspacePanelStyle(panel)"
            @move-earlier="moveWorkspacePanel($event, -1)"
            @move-later="moveWorkspacePanel($event, 1)"
            @resize-smaller="resizeWorkspacePanel($event, -0.2)"
            @resize-larger="resizeWorkspacePanel($event, 0.2)"
          >
            <MediaPool
              v-if="panel.id === 'media'"
              :assets="assets"
              :selected-asset-id="selectedTranscriptionAsset?.id ?? null"
              @select-asset="selectMediaAsset"
              @import="importFiles"
              @add-to-timeline="addClipForAsset"
            />

            <PreviewMonitor
              v-else-if="panel.id === 'preview'"
              :layers="clipsPreviewModeActive ? aiClipPreviewLayers : activeVisualLayers"
              :active-captions="clipsPreviewModeActive ? aiClipPreviewCaptions : activeCaptionCues"
              :aspect-ratio="clipsPreviewModeActive ? aiClipPreviewAspectRatio : timeline.settings.width / timeline.settings.height"
              :current-timecode="clipsPreviewModeActive ? aiClipPreviewCurrentTimecode : currentTimecode"
              :total-timecode="clipsPreviewModeActive ? aiClipPreviewTotalTimecode : totalTimecode"
              :is-playing="clipsPreviewModeActive ? isAiClipPreviewPlaying : isPlaying"
              :can-play="clipsPreviewModeActive ? canPlayAiClipPreview : canPlayTimeline"
              @seek-source="clipsPreviewModeActive ? updateAiClipPreviewFromSource($event) : updateFromPreview($event)"
              @playback-change="clipsPreviewModeActive ? updateAiClipPreviewPlaybackState($event) : updatePlaybackState($event)"
            />

            <InspectorPanel
              v-else-if="panel.id === 'inspector'"
              :clip="selectedClip"
              :asset="selectedAsset"
              @update-transform="updateSelectedTransform"
              @update-audio="updateSelectedAudio"
              @delete-clip="removeSelectedClip"
            />

            <TranscriptionPanel
              v-else-if="panel.id === 'transcription'"
              :asset="selectedTranscriptionAsset"
              :transcript="selectedTranscript"
              :providers="transcriptionProviderOptions"
              :provider-id="transcriptionProviderId"
              :api-key="transcriptionApiKey"
              :language="transcriptionLanguage"
              :prompt="transcriptionPrompt"
              :speaker-diarization="transcriptionSpeakerDiarization"
              :expected-speakers="transcriptionExpectedSpeakers"
              :progress="transcriptionProgress"
              :is-transcribing="isTranscribing"
              :error="transcriptionError"
              :is-vault-unlocked="apiKeyVaultUnlocked"
              :can-save-api-key-to-vault="canSaveTranscriptionApiKeyToVault"
              :api-key-vault-save-status="transcriptionApiKeyVaultSaveStatus"
              @update:provider-id="updateTranscriptionProvider"
              @update:api-key="updateTranscriptionApiKey"
              @update:language="transcriptionLanguage = $event"
              @update:prompt="transcriptionPrompt = $event"
              @update:speaker-diarization="transcriptionSpeakerDiarization = $event"
              @update:expected-speakers="transcriptionExpectedSpeakers = $event"
              @start="startTranscription"
              @cancel="cancelTranscription"
              @delete="deleteSelectedTranscript"
              @import-transcript="importTranscriptFile"
              @open-api-key-vault="openApiKeyVault('transcription')"
              @save-api-key-to-vault="saveCurrentTranscriptionApiKeyToVault"
            />

            <TranscriptPanel
              v-else-if="panel.id === 'transcript'"
              :asset="selectedTranscriptionAsset"
              :transcript="selectedTranscript"
              :caption-track="selectedCaptionTrack"
              :search-query="transcriptSearchQuery"
              :selection-ranges="selectedTranscriptSelections"
              :draft-selection="transcriptDraftSelection"
              :pre-edit-preview-active="transcriptPreEditPreviewActive"
              :ai-edit-provider-id="aiEditProviderId"
              :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
              :ai-edit-base-url="aiEditBaseUrl"
              :ai-edit-model="aiEditModel"
              :ai-edit-api-key="aiEditApiKey"
              :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
              :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
              :ai-edit-prompt="aiEditPrompt"
              :ai-edit-temperature="normalizedAiEditTemperature"
              :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
              :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
              :ai-edit-json-mode="aiEditJsonMode"
              :ai-edit-proposal="aiEditProposal"
              :ai-usage-estimate="aiEditUsageEstimate"
              :is-ai-usage-estimate-pending="aiEditUsageEstimatePending"
              :ai-usage-estimate-error="aiEditUsageEstimateError"
              :is-ai-editing="isAiEditing"
              :ai-edit-error="aiEditError"
              @request-transcription="revealWorkspaceSection('transcription')"
              @update:search-query="transcriptSearchQuery = $event"
              @seek="seekTranscriptSource"
              @add-range="addTranscriptRangeToTimeline"
              @preview-selection="previewTranscriptSelection"
              @commit-selection="commitTranscriptSelection"
              @remove-selection="removeTranscriptSelection"
              @clear-selections="clearSelectedTranscriptSelections"
              @preview-edit="toggleTranscriptPreEditPreview"
              @apply-edit="applyTranscriptPreEdit"
              @update:ai-edit-provider-id="updateAiEditProvider"
              @update:ai-edit-base-url="aiEditBaseUrl = $event"
              @update:ai-edit-model="updateAiEditModel"
              @update:ai-edit-api-key="updateAiEditApiKey"
              @update:ai-edit-prompt="aiEditPrompt = $event"
              @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
              @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
              @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
              @update:ai-edit-json-mode="aiEditJsonMode = $event"
              @start-ai-edit="startAiEditProposal"
              @cancel-ai-edit="cancelAiEditProposal"
              @use-ai-edit-proposal="useAiEditProposal"
              @clear-ai-edit-proposal="clearAiEditProposal"
              @open-api-key-vault="openApiKeyVault('llm')"
              @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
              @generate-captions="generateSelectedCaptionTrack"
              @remove-captions="removeSelectedCaptionTrack"
              @download-captions="downloadTranscriptCaptions"
            />

            <ClipsPanel
              v-else-if="panel.id === 'clips'"
              :asset="selectedTranscriptionAsset"
              :transcript="selectedTranscript"
              :ai-edit-provider-id="aiEditProviderId"
              :ai-edit-provider-presets="CHAT_COMPLETIONS_PROVIDER_OPTIONS"
              :ai-edit-base-url="aiEditBaseUrl"
              :ai-edit-model="aiEditModel"
              :ai-edit-api-key="aiEditApiKey"
              :is-ai-edit-vault-unlocked="apiKeyVaultUnlocked"
              :can-save-ai-edit-api-key-to-vault="canSaveAiEditApiKeyToVault"
              :ai-clip-prompt="aiClipPrompt"
              :ai-edit-temperature="normalizedAiEditTemperature"
              :ai-edit-max-completion-tokens="normalizedAiEditMaxCompletionTokens"
              :ai-edit-context-window-tokens="normalizedAiEditContextWindowTokens"
              :ai-edit-json-mode="aiEditJsonMode"
              :ai-clip-proposal="aiClipProposal"
              :ai-usage-estimate="aiClipUsageEstimate"
              :is-ai-usage-estimate-pending="aiClipUsageEstimatePending"
              :ai-usage-estimate-error="aiClipUsageEstimateError"
              :is-ai-clipping="isAiClipping"
              :ai-clip-error="aiClipError"
              :export-settings="aiClipExportSettings"
              :export-format-options="EXPORT_FORMAT_OPTIONS"
              :export-size-options="EXPORT_SIZE_OPTIONS"
              :export-quality-options="EXPORT_QUALITY_OPTIONS"
              :export-fps-options="EXPORT_FPS_OPTIONS"
              :export-bitrate-options="EXPORT_BITRATE_OPTIONS"
              :export-resolved-width="selectedAiClipExportSize.width"
              :export-resolved-height="selectedAiClipExportSize.height"
              :is-exporting="isAiClipExporting"
              :export-progress="aiClipExportProgress"
              :export-phase="aiClipExportPhase"
              :export-error="aiClipExportError"
              :export-results="aiClipExportResults"
              :export-candidate-id="aiClipExportCandidateId"
              :preview-candidate-id="aiClipPreviewCandidateId"
              :saved-proposal-count="savedAiClipProposalCount"
              @update:ai-edit-provider-id="updateAiEditProvider"
              @update:ai-edit-base-url="aiEditBaseUrl = $event"
              @update:ai-edit-model="updateAiEditModel"
              @update:ai-edit-api-key="updateAiEditApiKey"
              @update:ai-clip-prompt="aiClipPrompt = $event"
              @update:ai-edit-temperature="aiEditTemperature = normalizeAiEditTemperature($event)"
              @update:ai-edit-max-completion-tokens="aiEditMaxCompletionTokens = normalizeAiEditMaxCompletionTokens($event)"
              @update:ai-edit-context-window-tokens="aiEditContextWindowTokens = normalizeAiEditContextWindowTokens($event)"
              @update:ai-edit-json-mode="aiEditJsonMode = $event"
              @update:export-settings="updateAiClipExportSettings"
              @start-ai-clip="startAiClipProposal"
              @cancel-ai-clip="cancelAiClipProposal"
              @clear-ai-clip-proposal="clearAiClipProposal"
              @preview-ai-clip-candidate="previewAiClipCandidateRange"
              @create-ai-clip-project="createAiClipProject"
              @export-ai-clip-candidate="startAiClipCandidateExport"
              @export-all-ai-clip-candidates="startAllAiClipCandidateExports"
              @cancel-ai-clip-export="cancelAiClipExport"
              @clear-ai-clip-export-results="clearAiClipExportResults"
              @request-transcription="revealWorkspaceSection('transcription')"
              @open-api-key-vault="openApiKeyVault('llm')"
              @save-ai-edit-api-key-to-vault="saveCurrentAiEditApiKeyToVault"
              @seek="seekTranscriptSource"
            />

            <TimelinePanel
              v-else-if="panel.id === 'timeline'"
              :tracks="tracks"
              :caption-tracks="captionTracks"
              :assets="assets"
              :fps="fps"
              :current-frame="currentFrame"
              :total-frames="totalFrames"
              :selected-clip-id="selectedClipId"
              :active-tool="activeTool"
              :zoom="timelineZoom"
              :source-highlights="transcriptTimelineHighlights"
              @select-clip="selectClip"
              @seek="seek"
              @move-clip="moveClip"
              @trim-clip="trimClip"
              @split="splitSelectedClip"
              @tool-change="activeTool = $event"
              @zoom-change="timelineZoom = $event"
            />
          </WorkspacePanel>
        </div>

        <div v-if="workspaceLayoutRows.length === 0" class="workspace-empty panel">
          <span>No workspace sections visible</span>
        </div>
      </div>

      <StatusBar
        :asset-count="assets.length"
        :clip-count="tracks.reduce((count, track) => count + track.clips.length, 0)"
        :current-timecode="currentTimecode"
        :is-playing="isPlaying"
        :project-status="projectStatusLabel"
      />

      <ExportDialog
        :open="exportOpen"
        :is-exporting="isExporting"
        :progress="exportProgress"
        :phase="exportPhase"
        :duration="snapshot.duration"
        :output-url="exportUrl"
        :output-size="exportSize"
        :audio-included="exportAudioIncluded"
        :error="exportError"
        :settings="exportSettings"
        :format-options="EXPORT_FORMAT_OPTIONS"
        :size-options="EXPORT_SIZE_OPTIONS"
        :quality-options="EXPORT_QUALITY_OPTIONS"
        :fps-options="EXPORT_FPS_OPTIONS"
        :bitrate-options="EXPORT_BITRATE_OPTIONS"
        :resolved-width="selectedExportSize.width"
        :resolved-height="selectedExportSize.height"
        :download-name="exportDownloadName"
        @close="closeExportDialog"
        @start="startExport"
        @cancel="cancelExport"
        @update:settings="updateExportSettings"
      />
    </main>

    <div v-if="aiClipChunkingConfirmation" class="export-backdrop" role="dialog" aria-modal="true" aria-labelledby="ai-clip-chunking-title">
      <section class="transcript-reuse-dialog">
        <header class="export-header">
          <div>
            <p class="export-kicker">
              {{ aiClipChunkingConfirmation.flow === 'fast-ai-clip-maker' ? 'Fast AI Clip Maker' : 'AI Clip Maker' }}
            </p>
            <h2 id="ai-clip-chunking-title">Long transcript needs chunking</h2>
          </div>
        </header>

        <div class="transcript-reuse-body">
          <p>
            This transcript is too long for a single AI request. Dexter Frame will split it into multiple chunks and make
            multiple AI calls. Generation may take longer, provider cost may increase, and duplicate or overlapping clips
            can appear between chunks.
          </p>

          <dl v-if="aiClipChunkingDialogStats" class="meta-list">
            <div>
              <dt>Model</dt>
              <dd>{{ aiClipChunkingDialogStats.model }}</dd>
            </div>
            <div>
              <dt>Chunks</dt>
              <dd>{{ formatWholeNumber(aiClipChunkingDialogStats.chunkCount) }}</dd>
            </div>
            <div>
              <dt>Calls</dt>
              <dd>
                {{ formatWholeNumber(aiClipChunkingDialogStats.noDedupCalls) }} without deduplication,
                {{ formatWholeNumber(aiClipChunkingDialogStats.dedupCalls) }} with AI deduplication
              </dd>
            </div>
            <div>
              <dt>Budget</dt>
              <dd>
                {{ formatWholeNumber(aiClipChunkingDialogStats.estimatedSingleShotInputTokens) }} estimated input tokens,
                {{ formatWholeNumber(aiClipChunkingDialogStats.availableInputTokens) }} available
              </dd>
            </div>
          </dl>

          <p v-if="aiClipChunkingConfirmation.preflight.canDedup">
            AI deduplication adds a compact review pass for overlapping candidates so the final list is less likely to
            contain repeated clips.
          </p>
          <p v-else class="export-error">
            AI deduplication is unavailable for this chunk plan. You can still start without deduplication.
          </p>

          <p v-if="aiClipChunkingConfirmation.preflight.warnings.length > 0" class="export-error">
            {{ aiClipChunkingConfirmation.preflight.warnings.join(' ') }}
          </p>
        </div>

        <footer class="export-actions ai-clip-chunking-actions">
          <button class="secondary-action" type="button" @click="resolveAiClipChunkingConfirmation('cancel')">Cancel</button>
          <div class="export-action-group ai-clip-chunking-action-group">
            <button class="secondary-action" type="button" @click="resolveAiClipChunkingConfirmation('without-dedup')">Start without deduplication</button>
            <button
              class="primary-action"
              type="button"
              :disabled="!aiClipChunkingConfirmation.preflight.canDedup"
              @click="resolveAiClipChunkingConfirmation('with-dedup')"
            >
              Start with AI deduplication
            </button>
          </div>
        </footer>
      </section>
    </div>

    <div v-if="transcriptReuseCandidates.length > 0" class="export-backdrop" role="dialog" aria-modal="true" aria-labelledby="transcript-reuse-title">
      <section class="transcript-reuse-dialog">
        <header class="export-header">
          <div>
            <p class="export-kicker">Reusable transcript</p>
            <h2 id="transcript-reuse-title">A transcript already exists for this media</h2>
          </div>
        </header>

        <div class="transcript-reuse-body">
          <p>
            Dexter Frame found transcript data saved for the same source file fingerprint. Reuse one to avoid sending the
            media to a transcription provider again.
          </p>

          <div class="transcript-reuse-list">
            <article v-for="candidate in transcriptReuseCandidateViews" :key="candidate.transcriptId" class="transcript-reuse-card">
              <div>
                <strong>{{ candidate.providerLabel }}</strong>
                <span>{{ candidate.modelLabel }} · {{ candidate.createdAtLabel }}</span>
                <small>{{ candidate.wordCount }} words · {{ candidate.segmentCount }} segments</small>
              </div>
              <button class="primary-action compact" type="button" @click="resolveTranscriptReuseById(candidate.transcriptId)">
                <FileText :size="15" />
                <span>Reuse</span>
              </button>
            </article>
          </div>
        </div>

        <footer class="export-actions">
          <button class="secondary-action" type="button" @click="resolveTranscriptReuse(null)">Cancel</button>
          <button v-if="transcriptReusePromptMode === 'transcription'" class="secondary-action" type="button" @click="resolveTranscriptReuse('transcribe')">Transcribe again</button>
        </footer>
      </section>
    </div>

    <ApiKeyVaultDialog
      :open="apiKeyVaultOpen"
      :has-vault="apiKeyVaultHasVault"
      :is-unlocked="apiKeyVaultUnlocked"
      :credentials="apiKeyVaultCredentials"
      :current-api-key="apiKeyVaultCurrentApiKey"
      :current-credential-id="apiKeyVaultCurrentCredentialId"
      :current-credential-label="apiKeyVaultCurrentCredentialLabel"
      :current-credential-scope="apiKeyVaultCurrentCredentialScope"
      :current-credential-provider-id="apiKeyVaultCurrentCredentialProviderId"
      :current-credential-metadata="apiKeyVaultCurrentCredentialMetadata"
      :busy="apiKeyVaultBusy"
      :error="apiKeyVaultError"
      :title="apiKeyVaultTitle"
      :description="apiKeyVaultDescription"
      @close="apiKeyVaultOpen = false"
      @create-vault="createVault"
      @unlock-vault="unlockVault"
      @lock-vault="lockVault"
      @clear-vault="clearVault"
      @save-current-key="saveCurrentApiKeyToVault"
      @use-saved-key="useSavedApiKey"
      @delete-saved-key="deleteSavedApiKey"
    />
  </div>
</template>

<style scoped>
.ai-clip-chunking-actions,
.ai-clip-chunking-action-group {
  flex-wrap: wrap;
  gap: 10px;
}

.ai-clip-chunking-action-group {
  justify-content: flex-end;
}

.ai-clip-chunking-action-group button {
  white-space: normal;
}
</style>
