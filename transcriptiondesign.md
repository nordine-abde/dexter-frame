# Dexter Frame Transcription Design

This document is the source of truth for the first transcription milestone in
Dexter Frame.

## Implementation Status

The first transcription milestone is implemented in the browser editor.

Implemented:

- Provider abstraction and normalized transcript model under `src/transcription`.
- Transcript documents carry optional source metadata, including source media
  hash, file size/type, original asset identity, transcription provider/model,
  and transcription options.
- A browser IndexedDB transcript cache stores completed transcripts by media
  hash so the editor can offer reuse before spending another provider request.
- Users can import existing transcript files in VTT, SRT, or JSON form. VTT/SRT
  imports preserve cue timing and approximate word timing when word timestamps
  are not available.
- Project-level transcript storage with browser persistence.
- OpenAI Whisper adapter using `whisper-1`, `verbose_json`, and word plus
  segment timestamp requests.
- AssemblyAI adapter using upload, async transcript creation, polling, word
  timestamps, and optional speaker labels.
- Transcript panel with provider selection, session-only API key entry,
  language hints, Whisper prompt, AssemblyAI diarization settings, progress,
  errors, transcript search, source-time seeking, timeline range creation, and
  VTT download.
- Browser-side audio preparation before remote transcription. Audio assets reuse
  the original `File` or `Blob`; video assets are decoded in the browser and
  converted to a temporary mono 16 kHz 16-bit PCM WAV derivative when the
  browser can decode the source media.
- API keys remain browser UI state and are not stored in saved projects.
- API keys remain session-only by default. Users may opt into a separate local
  encrypted API key vault that stores keys in browser IndexedDB using a
  password-derived WebCrypto key. Vault passwords cannot be recovered.

Known limits in the current implementation:

- Video audio extraction depends on browser-supported containers and codecs. If
  the browser cannot decode the media, transcription fails with a clear error
  instead of falling back to uploading the original video.
- The temporary WAV derivative is intentionally not persisted and can be larger
  than a compressed audio stream. Compressed browser-side audio export remains a
  future optimization.
- The transcript UI now lives in a dedicated left-navigation workspace, but the
  broader transcript tool surface is still early.
- Transcription runs asynchronously from the UI point of view, but it is still
  represented as a single active in-component job rather than a reusable
  background job service.
- Direct provider requests depend on each provider's current browser/CORS
  behavior.
- Transcript correction, transcript diffing, and manual caption editing are not
  implemented yet.
- Cached transcript reuse depends on exact source file fingerprints. Edited,
  recompressed, or re-exported files are treated as different sources unless a
  later import/linking workflow explicitly connects them.
- Fast AI Clip Maker uses the same transcript reuse and import path as the full
  workspace so the first step can be completed without a remote transcription
  call when the user already has compatible transcript data.
- Transcript reuse is checked immediately after video/audio import, not only
  after pressing a transcription button. The explicit transcription action stays
  as the fallback when no cached transcript is available or the user skips reuse.
- Transcript-based AI edit proposals are implemented through a browser-side
  Chat Completions-compatible request. The proposal output resolves to normal
  transcript selections so users can review, preview, and apply the rough cut
  through the existing pre-edit workflow.
- AI clipping proposals are implemented in a dedicated Clips workspace through a
  browser-side Chat Completions-compatible request. The selected completed
  transcript drives multiple short-form candidates; each candidate exposes
  seekable source ranges, can be appended as editable timeline clips on the
  source asset's primary video or audio track, and can be exported individually
  or as a sequential batch of separate rendered files.
- Generated caption tracks are implemented as non-editable project data. Users
  can generate or replace captions from a transcript, see caption cues in the
  timeline, preview active captions over video, download VTT/SRT sidecars, and
  burn visible captions into both WebM Draft and WebCodecs MP4 exports through
  the shared canvas renderer.

## Scope

The first transcription implementation supports only two remote providers:

- OpenAI Whisper through the OpenAI audio transcription endpoint, using
  `whisper-1` as the initial model.
- AssemblyAI asynchronous transcription.

The implementation remains browser-only. Dexter Frame does not introduce an
application-owned backend for this milestone. Users provide their own provider
API keys in the browser when they choose a remote transcription provider.

## Non-Goals

- No local browser speech recognition in the first implementation.
- No Web Speech API transcript engine.
- No OpenAI non-Whisper transcription models in the first implementation.
- No realtime microphone transcription.
- No app-owned proxy server for provider requests.
- No automatic LLM timeline editing without a user-reviewable transcript model.

Local Whisper, Transformers.js, WebGPU, `whisper.cpp`, and other local ASR
paths remain future research tracks, but they are explicitly outside the first
transcription build.

## Product Goals

- Let users transcribe imported video or audio assets.
- Extract an audio-only derivative from video assets before remote
  transcription when browser APIs can do so reliably.
- Use transcripts as the semantic foundation for AI clipping, transcript-based
  editing, silence removal, captions, and recording-aware edit commands.
- Keep transcript data tied to original source media time, not to the current
  rendered timeline.
- Make provider choice, cost, privacy, upload behavior, and feature tradeoffs
  visible before a transcription job starts.
- Normalize provider-specific responses into a single internal transcript model
  so editing features do not depend on provider response shapes.

## Architecture Principles

- The transcription system is an engine service, not a Vue component.
- Vue renders provider selection, settings, progress, results, errors, and
  review controls.
- Provider adapters own API-specific request and response handling.
- The editor engine owns normalized transcript documents and transcript-linked
  edit operations.
- Long-running work runs outside high-frequency Vue reactivity. Use typed
  progress events and abort signals.
- Audio extraction and provider transcription are background jobs from the
  user's perspective. Starting a job must not block timeline editing,
  navigation between workspaces, or ordinary project operations.
- Provider API keys are never committed, bundled, logged, or sent to Dexter
  Frame infrastructure.

## Workspace Placement

Transcription is a primary workspace, not an inspector widget.

Requirements:

- The left navigation exposes a transcription workspace entry.
- The manual editor workspace should not reserve permanent panel space for
  transcription.
- The transcription workspace can reuse media selection and preview context, but
  its main surface is optimized for provider settings, transcript status,
  transcript review, caption export, transcript search, and future AI actions.
- Future transcript-based features should be added to this workspace unless
  they are direct timeline editing controls.

## Provider Strategy

### OpenAI Whisper

Use OpenAI `whisper-1` first because it provides a stable Whisper-compatible
cloud path and supports transcript output formats useful for an editor.

Initial settings:

- Provider id: `openai-whisper`
- Model id: `whisper-1`
- Endpoint: OpenAI audio transcriptions
- Request shape: multipart form data
- Output format: `verbose_json`
- Timestamp granularity: request both `segment` and `word` timestamps when
  supported
- Optional language hint: ISO-639-1 code when the user chooses a known language
- Optional prompt: short vocabulary/context hint for names, product terms, or
  creator-specific terminology

Expected strengths:

- Good general-purpose transcription quality.
- Word and segment timestamps through `verbose_json`.
- Useful SRT/VTT compatibility if captions need a provider-generated baseline.
- Simple request/response flow for bounded files.

Known constraints:

- File uploads are bounded by the OpenAI audio endpoint limits.
- The first Whisper path is not realtime.
- Speaker diarization is not part of the initial Whisper adapter.
- Large source media may require browser-side audio extraction, compression, or
  chunking before upload.

### AssemblyAI

Use AssemblyAI for richer transcript metadata, especially word timing and
speaker-oriented workflows.

Initial settings:

- Provider id: `assemblyai`
- Model id: provider default unless the user chooses a supported model setting
- Flow: upload audio or provide an accessible media URL, then create an async
  transcript job and poll until completion
- Enable word-level timestamps
- Enable speaker labels when the user requests diarization
- Enable language detection when the user does not provide a language
- Store utterances when returned so speaker turns can be reconstructed

Expected strengths:

- Word-level timestamps.
- Speaker diarization and speaker turns.
- Async job flow that is suitable for longer media.
- Rich metadata that can feed clipping, silence detection, captions, and
  transcript review.

Known constraints:

- Audio leaves the browser and is processed by AssemblyAI.
- Direct browser usage must be validated against current provider CORS and
  upload behavior. If direct browser calls are blocked, this creates a product
  decision because the initial architecture does not include a Dexter Frame
  backend.
- Async polling and upload progress need clear UI feedback.

## Browser-Only Credential Model

Users provide API keys in the browser. This is a conscious tradeoff of the
no-backend architecture.

Requirements:

- Keys must never be hardcoded.
- Keys must never be logged.
- Keys must never be stored in exported project files.
- The UI must clearly state that remote provider transcription sends audio to
  the selected provider.
- The user should be able to choose temporary session-only keys.
- Persistent local key storage is optional and explicit. The encrypted vault is
  separate from saved projects, stores no password or password hash, and can be
  cleared by the user.
- The vault protects browser storage at rest only. Unlocked keys are available
  to JavaScript memory until the user locks the vault, reloads, or closes the
  tab; malicious browser extensions or scripts running on the same origin remain
  out of scope.
- Any provider SDK that warns about browser-side use should be evaluated before
  adoption. Direct `fetch` adapters may be preferable to avoid bundling broad
  SDK behavior into the editor.

## Audio Extraction Before Upload

Remote transcription should avoid uploading full video files when an audio-only
input can be produced in the browser.

Initial behavior:

- Audio assets can be sent as their original file/blob.
- Video assets should first pass through an audio preparation step.
- The transcript's `sourceAssetId`, `sourceDuration`, and all normalized times
  still refer to the original video asset, not to the temporary audio file.
- If audio extraction fails because the browser cannot decode the container or
  codec, the UI should show a clear error or explicitly fall back to uploading
  the original file only when that behavior is acceptable to the user.
- The prepared audio blob should be temporary job data. It should not be stored
  as a project asset unless the user explicitly exports or saves it later.

Implementation options:

- Decode browser-supported media with Web Audio, then encode a WAV derivative.
  This is simple and keeps the first version dependency-light, but WAV can be
  larger than the original compressed audio.
- Add a compressed audio path later with WebCodecs `AudioEncoder` and a muxer
  when browser support and container choices are clear.
- Real-time `MediaRecorder` capture can be a fallback for some browsers, but it
  is too slow to be the preferred path for long-form transcription.

## Capability Model

Each provider adapter exposes capabilities before a job starts:

```ts
export interface TranscriptionProviderCapabilities {
  readonly id: string;
  readonly label: string;
  readonly kind: 'remote';
  readonly requiresApiKey: true;
  readonly audioLeavesBrowser: true;
  readonly supportsWordTimestamps: boolean;
  readonly supportsSegmentTimestamps: boolean;
  readonly supportsSpeakerDiarization: boolean;
  readonly supportsLanguageDetection: boolean;
  readonly supportsLanguageHint: boolean;
  readonly supportsPrompt: boolean;
  readonly supportsAsyncJobs: boolean;
  readonly supportsCancellation: boolean;
  readonly maxUploadBytes?: number;
  readonly supportedInputMimeTypes?: readonly string[];
}
```

Initial capability expectations:

| Capability | OpenAI Whisper | AssemblyAI |
| --- | --- | --- |
| Word timestamps | Yes | Yes |
| Segment timestamps | Yes | Yes, normalized from utterances or words |
| Speaker diarization | No for first adapter | Yes |
| Language hint | Yes | Yes when supported by selected settings |
| Language detection | Limited/provider dependent | Yes |
| Prompt/context hint | Yes | No initial requirement |
| Async job polling | No | Yes |
| Realtime | No | No initial requirement |

## Internal Transcript Model

All provider responses normalize into one model. Internal times are stored in
seconds as numbers.

```ts
export interface TranscriptDocument {
  readonly id: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly providerId: 'openai-whisper' | 'assemblyai';
  readonly modelId: string;
  readonly language?: string;
  readonly detectedLanguage?: string;
  readonly createdAt: string;
  readonly status: 'completed' | 'partial' | 'failed';
  readonly text: string;
  readonly segments: readonly TranscriptSegment[];
  readonly words: readonly TranscriptWord[];
  readonly speakers: readonly TranscriptSpeaker[];
  readonly warnings: readonly TranscriptWarning[];
  readonly sourceChunks: readonly TranscriptSourceChunk[];
}

export interface TranscriptSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speakerId?: string;
  readonly confidence?: number;
  readonly wordIds: readonly string[];
}

export interface TranscriptWord {
  readonly id: string;
  readonly segmentId?: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly normalizedText: string;
  readonly speakerId?: string;
  readonly confidence?: number;
}

export interface TranscriptSpeaker {
  readonly id: string;
  readonly label: string;
}

export interface TranscriptWarning {
  readonly code: string;
  readonly message: string;
}

export interface TranscriptSourceChunk {
  readonly id: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly providerJobId?: string;
}
```

Normalization rules:

- Preserve original provider text where possible.
- Generate stable ids for segments and words.
- Store all transcript times relative to the original source asset.
- Convert provider millisecond timestamps to seconds.
- Trim impossible negative times.
- Clamp transcript times to source duration when duration is known.
- Preserve confidence only when the provider returns it.
- Preserve speaker labels only when the provider returns them.
- Store provider-specific raw responses only in a debug-only optional field if
  needed; do not make the editor depend on raw provider data.

## Source-Time Contract

Transcription is attached to source media assets, not timeline clips.

Example:

- Source video `asset-123` is 40 minutes long.
- The user places 10 seconds from source time `120.0` to `130.0` on the
  timeline.
- Transcript words from `asset-123` whose source times overlap `120.0-130.0`
  become visible for that clip.

This keeps transcript-based editing stable when the timeline changes.

## Job Lifecycle

The engine should expose a transcription job lifecycle:

```ts
export type TranscriptionJobPhase =
  | 'validating'
  | 'extracting-audio'
  | 'uploading'
  | 'queued'
  | 'transcribing'
  | 'polling'
  | 'normalizing'
  | 'completed'
  | 'failed'
  | 'cancelled';
```

Progress events:

```ts
export interface TranscriptionProgress {
  readonly jobId: string;
  readonly phase: TranscriptionJobPhase;
  readonly progress: number;
  readonly message?: string;
  readonly uploadedBytes?: number;
  readonly totalBytes?: number;
  readonly providerJobId?: string;
}
```

Abort behavior:

- The UI must be able to cancel local preparation and upload.
- AssemblyAI provider jobs may continue server-side if the provider does not
  support hard cancellation through the browser path.
- Cancelled jobs should not mutate the project transcript state.

## Audio Preparation

Initial implementation can upload the original browser `File` or `Blob` when it
is supported by the selected provider and within provider limits.

When the source file is too large or not accepted:

- Extract or render an audio-only file in the browser.
- Prefer mono speech-oriented audio for transcription jobs.
- Preserve a chunk offset map so transcript timestamps can be converted back to
  source media time.
- Keep audio preparation off the Vue render path.

Chunking requirements:

- Chunk by source time, not timeline time.
- Preserve `sourceStart` and `sourceEnd` for each chunk.
- Add a small overlap between chunks only if needed for word boundary quality.
- De-duplicate overlapping words during merge.
- Retain provider job ids per chunk for debugging and retry.

## Provider Adapters

Provider adapters should implement this shape:

```ts
export interface TranscriptionProvider {
  readonly capabilities: TranscriptionProviderCapabilities;

  transcribe(
    request: TranscriptionRequest,
    options?: TranscriptionProviderOptions,
  ): Promise<TranscriptDocument>;
}

export interface TranscriptionRequest {
  readonly jobId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly file: File | Blob;
  readonly apiKey: string;
  readonly language?: string;
  readonly prompt?: string;
  readonly speakerDiarization?: boolean;
  readonly expectedSpeakers?: number;
}

export interface TranscriptionProviderOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TranscriptionProgress) => void;
}
```

The engine should call providers through a registry:

```ts
export const transcriptionProviders = {
  'openai-whisper': openAIWhisperTranscriptionProvider,
  assemblyai: assemblyAITranscriptionProvider,
} as const;
```

## UI Requirements

Initial UI surfaces:

- A transcript panel or side panel entry per selected media asset.
- Provider selector: `OpenAI Whisper` or `AssemblyAI`.
- API key input for the selected provider.
- Language selector with `Auto` plus common language codes.
- Optional prompt/context field for Whisper.
- Speaker diarization toggle for AssemblyAI.
- Transcription progress state with phase-specific text.
- Error state with retry.
- Completed transcript view with searchable text.
- Word or phrase selection that can seek the preview to source/timeline time.
- Highlighter-style word selection that stores source-time ranges and mirrors
  those ranges on the timeline while the user drags across transcript text.
- Pre-edit controls to preview selected transcript ranges only and then apply
  the selected ranges as editable timeline clips.

Provider disclosure:

- OpenAI Whisper: "Audio is sent to OpenAI using your browser-provided API key."
- AssemblyAI: "Audio is uploaded to AssemblyAI using your browser-provided API
  key."
- Both: "Dexter Frame does not run a server for this request."

## Editing Integration

The first transcript-powered editor operations should be built on the normalized
model:

- Click a transcript segment to seek.
- Select transcript text and create a timeline range from matching source word
  times.
- Drag over transcript words to create persistent source-time highlight ranges.
- Merge overlapping or touching highlight ranges for the same transcript and
  source asset so repeated highlighting expands the existing range instead of
  creating stacked selections.
- Show committed and in-progress transcript highlight ranges on every timeline
  clip that references the same source asset and source-time interval.
- Preview a selected-only pre-edit by skipping unselected timeline spans before
  mutating the project.
- Apply transcript highlights by replacing the matching source asset's timeline
  clips with contiguous clips for the selected ranges.
- Search transcript text across source assets.
- Generate captions from transcript segments.
- Detect silence from gaps between words and propose cuts.
- Use speaker labels from AssemblyAI to filter or isolate speakers.

AI-generated edits must be proposals before they mutate the timeline.

## AI Editing Proposals

The first AI editing workflow should build directly on the transcript selection
system that already powers highlighted pre-edits. The model should propose
source ranges to keep; the editor should convert those ranges into normal
transcript selections so the user can inspect them on the transcript, see them on
the timeline, preview the selected-only cut, and apply the edit through the
existing engine operation.

Recommended initial input:

- The user's edit prompt.
- A system instruction owned by Dexter Frame, including:
  - prefer the best take when repeated takes appear;
  - follow spoken edit commands such as "cut here", "remove this", "let me say
    that again", or similar retake markers;
  - keep the result coherent and avoid tiny isolated fragments unless explicitly
    requested.
- The complete transcript for the first implementation, serialized as structured
  units with `segmentId`, optional `wordId`, text, speaker label when available,
  `start`, and `end`.
- Project context that is useful but not sensitive: source asset name, duration,
  language, and existing selected transcript ranges when relevant.

The initial provider integration should call a Chat Completions-compatible
`/chat/completions` endpoint directly from the browser. It must not use the
OpenAI Responses API. The UI should expose at least the API key, base URL, and
model id so users can choose OpenAI or compatible model providers. Advanced
request controls should expose temperature and maximum completion tokens without
coupling the editor engine to a specific provider. Provider credentials remain
session-only browser state and must not be saved into the project.

The model output should be structured JSON, not prose. The editor should ask for
ordered keep ranges with stable transcript references:

```ts
export interface AiEditProposal {
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly title: string;
  readonly summary: string;
  readonly keepRanges: readonly AiEditKeepRange[];
  readonly rejectedRanges?: readonly AiEditRejectedRange[];
  readonly warnings?: readonly string[];
}

export interface AiEditKeepRange {
  readonly startWordId?: string;
  readonly endWordId?: string;
  readonly startSegmentId?: string;
  readonly endSegmentId?: string;
  readonly approximateStart?: number;
  readonly approximateEnd?: number;
  readonly reason?: string;
  readonly confidence?: number;
}
```

Word ids are preferred because they preserve edit precision and survive repeated
phrases better than matching text. Segment ids are the fallback when word timing
is unavailable. `approximateStart` and `approximateEnd` are sanity-check fields
only; they must not be the canonical edit reference because model-generated
timestamps can drift, round incorrectly, or point outside the transcript.

Validation rules:

- Reject a proposal if it references a different transcript or source asset.
- Resolve ids to transcript words or segments, then derive source-time start/end
  from the normalized transcript model.
- Clamp ranges to source duration and drop empty ranges.
- Sort ranges by source time.
- Merge overlapping or touching keep ranges before storing selections.
- Verify advisory timestamps against resolved transcript times when present and
  surface a warning if they differ meaningfully.
- Store accepted proposal ranges as normal `TranscriptSelectionRange` records,
  optionally with AI metadata in a future proposal history model.

For the MVP, "keep ranges" are the canonical operation because the current
pre-edit model already previews selected transcript ranges and cuts everything
else. Later, a richer edit decision model can add explicit remove ranges, reorder
operations, B-roll suggestions, captions, and multi-asset edits. Even then, the
AI should still reference stable transcript ids first and let the engine perform
timeline mutations.

Long-form media can initially be sent as one transcript when it fits the chosen
model limits. The scalable path is hierarchical: split the transcript into
timestamp-preserving sections, ask for candidate keep ranges per section, then
run a second pass that deduplicates, resolves repeated takes, and produces one
final proposal.

## AI Clipping Proposals

AI clipping is a sibling workflow to AI editing, but its output is a ranked list
of independent short-form clip candidates instead of one rough-cut keep list.
The workflow still uses the completed transcript as the source of truth and
still calls a browser-side Chat Completions-compatible `/chat/completions`
endpoint. It must not use the OpenAI Responses API.

The first implementation sends the selected transcript, a user clipping prompt,
and the same configurable model settings used by AI editing: API key, base URL,
model id, JSON mode, temperature, and maximum completion tokens. Credentials are
session-only browser state and are never persisted in project data.

The model output should be structured JSON with multiple candidates:

```ts
export interface AiClipProposal {
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly clips: readonly AiClipCandidate[];
  readonly warnings?: readonly string[];
}

export interface AiClipCandidate {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly reason: string;
  readonly platform?: string;
  readonly aspectRatio?: string;
  readonly durationSeconds?: number;
  readonly sourceRanges: readonly AiClipSourceRange[];
}
```

Each candidate can contain one or more source ranges. Multiple ranges inside a
single candidate represent the edit decisions for that one short video; ranges
are merged only within the candidate. The engine must not merge ranges across
different candidates, because overlapping candidates can represent different
short-form ideas from the same source moment.

Validation follows the AI editing rules:

- Reject a proposal if it references another transcript or source asset.
- Prefer word ids, fall back to segment ids, and treat timestamps as advisory.
- Resolve ids against the normalized transcript, clamp to source duration, and
  drop empty ranges.
- Merge overlapping or touching ranges inside each candidate only.
- Drop candidates whose ranges cannot be resolved.
- Keep range labels based on transcript text; model reasons are metadata and
  may be displayed separately.

The first UI milestone lives in a dedicated Clips workspace beside the
transcription workspace. Users can generate clip candidates, inspect
titles/summaries/reasons, preview a candidate without changing the active
timeline, inspect each source range, export one candidate or all candidates as
separate rendered files, and create a new saved project from a candidate. A
created clip project keeps the original source media as its media asset and
stores the candidate ranges as editable timeline clips. The Clips workspace
must not append candidates directly to the currently open project timeline.

Candidate preview and candidate export both reuse the same temporary
transcript-backed project construction so playback and rendering follow the
same source-range decisions. Batch export runs sequentially so each candidate
produces its own downloadable result.

Generated clip proposals should be persisted immediately after the model
returns a valid response because they may be expensive to regenerate. Store the
proposal, prompt, model id, endpoint, non-secret request settings, transcript id,
source asset id, and creation time in project metadata. Do not store provider
API keys. The user can explicitly clear a saved proposal; merely changing the
selected asset or workspace should not discard it.

The Clips workspace should also include a transcript view where words covered by
candidate ranges are highlighted with a distinct color per candidate. Clicking a
highlighted word or range previews the related candidate at that source moment.
If multiple candidates overlap on the same words, the UI may prioritize the
active candidate visually while preserving the underlying candidate ranges.

## Captions And Subtitles

Subtitles should evolve from the transcript system rather than from a separate
text-overlay feature. The normalized transcript already provides the essential
source data: segment text, word timings, source asset ids, source-time offsets,
language, confidence, and provider metadata.

Recommended implementation phases:

1. Soft captions: generate non-editable project-level caption tracks from the
   transcript and keep VTT/SRT export available as a sidecar file. This is
   implemented.
2. Caption preview: add a caption track and render active cues over the preview
   monitor with basic style presets. This is implemented for generated tracks.
3. Caption editing: let users split, merge, retime, correct, hide, and restyle
   caption cues. The first implementation intentionally leaves generated tracks
   non-editable; this phase should promote or unlock cues for manual edits while
   preserving an optional link back to the source transcript range for
   traceability.
4. Burn-in export: draw caption overlays through the shared timeline renderer so
   both draft WebM and WebCodecs MP4 exports can include visible subtitles.
   This is implemented for visible generated caption tracks.
5. Translation: translate caption cues into additional language tracks after
   the editable caption model exists. Translation should not overwrite the
   original transcript-derived caption track.

Caption storage requirements:

- Store caption tracks separately from transcript documents on the project as
  `captionTracks` plus `captionTrackOrder`.
- Store cues with timeline time, copied text, visibility, stable ids, optional
  style preset ids, and source transcript references when available.
- Support both soft caption export and burn-in export settings.
- Keep transcript replacement from silently destroying manually edited captions.

For the first implementation, caption cues are generated as readable chunks from
word-level timestamps when available. If a provider only returns coarse segment
timings, the app estimates shorter cue ranges from the segment text and
duration. Generated cues preserve source references back to transcript segment
ids, optional transcript word ids, source asset ids, source-time intervals, and
timeline clip ids. Generated tracks have `editable: false`; transcript
replacement or deletion does not silently remove caption tracks.

## Storage

Transcript documents should be stored with project data in browser-local
storage.

Requirements:

- Store normalized transcript documents.
- Do not store provider API keys.
- Store enough provider metadata to know how the transcript was generated.
- Store transcript highlight ranges with transcript id, source asset id,
  source start/end time, label, and stable ids so transcript-driven edits can
  be saved and reopened. Persisted highlight ranges for the same transcript and
  source asset should be non-overlapping after normalization.
- Allow replacing a transcript for an asset.
- Allow deleting transcripts independently from media assets.
- Preserve transcript ids so future caption and edit proposals can reference
  them.

## Error Handling

Normalize provider and browser errors into user-facing codes:

- `missing-api-key`
- `unsupported-file-type`
- `file-too-large`
- `browser-upload-blocked`
- `provider-auth-failed`
- `provider-rate-limited`
- `provider-job-failed`
- `network-error`
- `cancelled`
- `normalization-failed`

Errors should preserve technical details for developer debugging without
showing raw secrets or full provider payloads in the UI.

## Testing Requirements

Unit tests:

- Normalize OpenAI Whisper `verbose_json` into `TranscriptDocument`.
- Normalize AssemblyAI words and utterances into `TranscriptDocument`.
- Convert millisecond provider timestamps to seconds.
- Merge chunked transcripts with offsets.
- Remove duplicate words from overlapped chunks.
- Preserve speaker ids where available.
- Reject invalid provider responses with useful errors.

Integration tests:

- Mock provider fetch calls.
- Verify progress event ordering.
- Verify abort behavior.
- Verify API keys are passed only in provider request headers and never stored
  in project snapshots.

Manual browser tests:

- Transcribe `video-test.mp4` with mocked provider responses.
- Import transcript, search text, seek from transcript, and create a clip range.
- Verify refresh/reload keeps transcript data but not API keys.

## Implementation Milestones

1. Define transcript model and provider interfaces.
2. Add transcript storage to project persistence without API keys.
3. Add mock transcription provider for UI and engine tests.
4. Implement OpenAI Whisper adapter.
5. Implement AssemblyAI adapter.
6. Add provider settings UI.
7. Add transcript result panel with search and seek.
8. Add text-range-to-timeline-range operation.
9. Add caption generation from transcript segments.
10. Add silence-gap detection from word timestamps.

## Open Questions

- Should persistent API keys be allowed, or should the first UI be session-only?
- Which browser audio extraction path should be used first for oversized files:
  Web Audio render, WebCodecs demux/decode, or a lazy-loaded media utility?
- How should transcript correction work in the UI?
- How should the UI promote a generated non-editable caption track into a
  manually editable track without losing source references?
- What is the minimum transcript precision required for acceptable cut points:
  word-level only, or word-level plus silence padding controls?
- If a provider blocks direct browser calls, do we defer that provider, require
  user-supplied proxy configuration, or reconsider the no-backend constraint?

## Reference Links

- OpenAI speech-to-text guide:
  https://developers.openai.com/api/docs/guides/speech-to-text
- OpenAI audio transcriptions reference:
  https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create
- AssemblyAI speech-to-text documentation:
  https://www.assemblyai.com/docs/speech-to-text
- AssemblyAI speaker diarization:
  https://www.assemblyai.com/docs/speech-to-text/speaker-diarization
