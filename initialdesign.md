# Dexter Frame Initial Design

This document describes the initial product and technical direction for Dexter
Frame.

## Project Summary

Dexter Frame is an open source, browser-only video editing application with
AI-assisted workflows. The initial product runs entirely in the user's browser:
editing, media processing, local project storage, export, and optional AI
integrations should not require an application backend.

## Current Product Direction

- Build a complete video editor that runs only in the browser.
- Prioritize a functional, performant editor MVP before AI workflows. The first
  implementation target is the core editor workspace: media import, preview,
  timeline editing, clip transforms, and a responsive pro-tool UI.
- Include AI-powered features as first-class workflows, not as unrelated add-ons.
- New browser-saved editor projects can start from a workspace preset: editing,
  AI editing, captions, or clipping. The selected type is stored in project
  metadata and chooses the initial visible editor panels.
- The editor uses customizable workspace sections instead of a fixed left
  workspace switcher. The top View menu controls visible sections and exposes
  presets for editing, AI editing, captions, and clipping. Panels can be moved
  earlier or later and resized from their section headers.
- The top File menu owns project navigation, browser save/load, and export
  commands. The top Timeline menu owns layer creation/removal and selected clip
  split/delete commands.
- Transcription, captions, AI editing, clipping, media, preview, inspector, and
  timeline tools are configurable sections in one editor surface. Status remains
  fixed so project state stays visible while layouts change.
- Fast modes provide guided, task-specific pipelines for users who want a
  finished result without assembling or understanding the editor workspace.
  They should reuse the same project model, transcript model, clip proposal
  model, captions, transforms, and export pipeline as the full editor.
- Transcription generation should be a shared workspace section, not repeated
  inside each AI feature. Feature panels consume existing transcripts and guide
  users to the shared transcription panel when a transcript is missing.
- Completed transcripts should be saved as token-consuming results. When a
  source file fingerprint already has cached transcripts, the app should offer
  reuse before starting another remote transcription job. Users can also import
  compatible external transcript files.
- Keep the project friendly to open source users, contributors, and reviewers.
- Avoid an application-owned backend in the initial architecture.
- Allow optional user-provided API keys for AI providers, while keeping key
  entry, storage, and usage browser-side.
- Offer an explicit local encrypted API key vault for users who want reusable
  keys. Session-only key entry remains the default, and saved keys are never
  included in project data or exports.

## Core Principles

- Browser-only: the main application should run in a modern browser without a
  required server-side application.
- Creator control: AI should accelerate editing while keeping the user in
  charge of final creative decisions.
- Local by default: prefer browser-side processing, storage, and export for
  privacy, latency, and open source usability.
- Progressive enhancement: support advanced AI and rendering capabilities
  without making the basic editor unusable on modest devices.
- Transparent architecture: contributors should be able to understand, run,
  and extend the project without hidden external dependencies.

## Public Site and SEO Documentation

- The public documentation site lives in `public-site` as static HTML, CSS, and
  JavaScript. It should stay framework-free so it can be served directly from a
  static host such as GitHub Pages.
- Treat the public site as SEO-first documentation: keep canonical URLs,
  Open Graph metadata, JSON-LD, `sitemap.xml`, and `robots.txt` consistent.
- The core public pages are the landing page, the user guide, and the technical
  documentation. Each page should expose navigation to Home, Guide, and
  Technical Docs.
- Use screenshots from `public-site/assets/screenshots` when they exist, and
  keep diagrams in `public-site/assets/diagrams`. Missing screenshots should
  fall back to the designed static mockups rather than broken images.
- Privacy and provider copy must stay precise: browser-local project storage is
  local, while transcription and AI workflows can send media, transcripts,
  prompts, and credentials to user-configured providers when the user starts
  those workflows.

## Initial Feature Areas

### Video Editing

- Import video, audio, and image assets from the browser.
- Timeline-based editing with clips, trimming, splitting, moving, and ordering.
- Multi-track support for video layers, audio layers, overlays, captions, and
  generated assets.
- Preview playback synchronized with the timeline.
- Add, remove, reorder, and mute layers.
- Add or replace background music.
- Cut, trim, split, crop, resize, position, and transform video clips.
- Basic transitions, filters, text overlays, and audio controls.
- Export edited videos from the browser.

### First Editor MVP

- Use the UX direction in `ux-ui` as the visual baseline for the editor
  workspace: dark workstation layout, top app bar, configurable media,
  preview, inspector, transcription, clips, and timeline sections, and a fixed
  status bar.
- Focus the first build on editor-only functionality. AI controls can appear as
  reserved surfaces only when they do not distract from the core editor.
- Keep timeline operations immediate and predictable: import media, add clips to
  tracks, select clips, move clips, trim, split, seek, play, pause, adjust
  transform/crop/volume, and inspect metadata.
- Support basic multi-layer editing by allowing compatible clips to move between
  timeline tracks. Video clips can move between video layers, while audio clips
  stay on audio layers.
- Clips on the same timeline track must not overlap in the canonical engine
  state. Adjacent clips may touch at exact boundaries, and visual overlap should
  be represented by using separate video tracks/layers.
- Crop controls should affect both preview and export. The engine remains the
  source of truth for crop values, while Vue presents inspector controls and a
  preview approximation.
- Preview compositing should follow export semantics: active visual layers are
  rendered bottom-to-top so overlapping video/image clips on V1/V2 do not
  preview as a single opaque top clip.
- Use a central timeline transport clock for playback. Video preview and audio
  playback should follow the same playhead rather than letting a single video
  element drive timeline time. This keeps audio-only sections and background
  music usable.
- Provide a first browser-only export path. The MVP Fast Draft exporter can use
  Canvas composition, Web Audio, and MediaRecorder to produce a downloadable
  WebM file, with clear disclosure that embedded video-file audio,
  deterministic MP4 output, and faster-than-realtime rendering are later
  milestones.
- Keep export implementations modular. The draft WebM path remains a
  MediaRecorder-based exporter, while high-quality MP4 is a separate
  WebCodecs-based exporter that reuses the shared timeline canvas renderer and
  audio mix helper.
- Use Mediabunny for MP4 muxing and WebCodecs-backed encoding. It replaces the
  deprecated `mp4-muxer` path and can also support other containers, but actual
  codec availability remains browser-dependent.
- The export dialog should expose browser-supported export modes, output
  dimensions, quality (`draft`, `good`, `high`), FPS, and bitrate. The timeline
  size preset uses the current timeline dimensions without implying stream-copy.
- Treat performance as part of the MVP definition. Media playback and timeline
  scheduling should remain usable with large local files and should not be tied
  to Vue component re-render frequency.
- Maintain a strict boundary between the Vue shell and the editor engine. Vue
  renders panels and controls; the engine owns project state, timeline math,
  playback-facing snapshots, and edit operations.
- The initial implementation should use the editor engine as the single source
  of truth for project and timeline state. Vue should derive view models from
  engine snapshots and subscribe to explicit engine events, including separate
  playhead events for high-frequency playback updates.
- Timeline UI gestures should be validated before they reach engine operations.
  Dragging trim handles or clips can produce transient pointer values outside
  the valid media range; the UI should clamp those values and the engine should
  remain free to reject invalid operations.
- Preview playback must stay synchronized with timeline seeks even while media
  is playing. User seeks should update the media element source time instead of
  being overwritten by stale playback events.
- During normal playback, preview media elements must not be re-seeked on every
  transport tick. The preview should seek media only for explicit user seeks,
  clip/layer changes, and real source-time discontinuities; otherwise the native
  media clock should be allowed to advance to avoid browser seek thrashing.
- Preview empty states must describe the project state, not transient playback
  state. Import prompts should not appear during playable timelines, clip
  boundaries, or intentional visual gaps.
- Preview layer identity should be stable across adjacent edits that reuse the
  same source media on the same timeline track. Clip-id changes alone should not
  force browser media elements to reload at cuts.
- If visual clips overlap across separate video tracks, preview selection and
  export compositing must be deterministic. Higher visual tracks render above
  lower tracks.

### AI-Assisted Workflows

- AI features should be integrated into concrete editing tasks.
- Additional AI areas include:
  - Automatic transcription and caption generation.
  - Subtitle generation, styling, translation, preview, and export.
  - Scene detection and chaptering.
  - Silence removal and rough-cut generation.
  - Smart clip suggestions from long source footage.
  - Text-to-video or text-to-asset generation where it fits the editor.
  - Background removal, object masking, and subject tracking.
  - Face tracking and auto reframe for turning horizontal footage into vertical
    video while keeping the speaker or main subject inside the crop.
  - Voice cleanup, noise reduction, and audio leveling.
  - Prompt-based edit commands that modify the timeline with user approval.

### Primary AI Editing Features

- Fast AI Clip Maker: create multiple vertical short-form clip candidates from
  one long source with a guided pipeline. The first flow should transcribe the
  selected source, generate AI clip proposals, apply a centered vertical crop
  preset, create captions adapted to the vertical composition, and present the
  result as a review queue where each candidate can be accepted, deleted, or
  exported. The first crop implementation can use center crop only; face/subject
  tracking can later replace or refine that crop as an editable transform.
- AI clipping: extract multiple short-form candidates from long-form source
  material. The first implementation should use transcript-backed AI proposals
  with one or more source ranges per candidate, let users inspect and seek those
  ranges, preview a proposed clip before committing it, export one candidate or
  all candidates as separate rendered video files, and create a new saved project
  from a candidate with the original source media and a pre-cut timeline. The
  Clips workspace should not append candidates directly to the active timeline.
  It should also show the transcript with per-candidate color highlights so
  users can understand which source words feed each proposed short.
- Chat Completions-compatible LLM workflows expose provider presets for OpenAI,
  OpenRouter, Groq, Gemini, DeepSeek, and OpenCode Go. The endpoint and model
  remain editable so the app stays flexible across compatible providers while
  avoiding the OpenAI Responses API.
- Transcript-based editing: use granular speech transcription as the main
  semantic index for spoken-word video.
- Transcript highlighting: let users drag across words like a highlighter,
  persist those transcript ranges, mirror them on matching timeline clips, and
  review the selected-only pre-edit before applying it. Overlapping or touching
  transcript highlight ranges for the same source must merge into one canonical
  range instead of stacking duplicate selections.
- Instruction-based editing: let users request edits such as keeping only the
  sections where specific topics, phrases, or concepts are discussed.
- AI editing proposals should reference transcript units first, not free-form
  timestamps. The app should send the model structured transcript text with
  segment ids, word ids, and source-time metadata, then ask for ordered keep
  ranges using those ids. Returned timestamps are only advisory validation data;
  the editor engine resolves ids to source-time ranges, clamps invalid output,
  merges overlaps, and reuses the existing transcript highlight preview/apply
  workflow.
- The first prompt-based AI editing implementation should use a browser-side
  Chat Completions-compatible request, not the OpenAI Responses API. Users should
  be able to provide their own API key, base URL, and model id so the workflow can
  target OpenAI or compatible providers without changing the editor engine.
  Advanced request parameters such as temperature and maximum completion tokens
  should remain visible and configurable for users who need provider-specific
  control.
- Pre-editing: automatically remove or reduce silences before the user starts
  manual editing.
- Recording-aware auto editing: support workflows where the creator records
  footage while intentionally saying editing instructions, retakes, or cut
  markers out loud. The transcript can then be used to identify and remove
  discarded takes or apply simple edit decisions.
- The AI should produce editable timeline changes, not opaque final videos. The
  user should be able to review, accept, reject, and refine the generated edit.
- Transcript-driven pre-edits should remain reviewable edit decisions. Applying
  highlighted ranges replaces the matching source asset's timeline material
  with clips for the selected source-time ranges, cutting unselected transcript
  portions while keeping the result editable.
- Speech content is the first semantic layer. Visual understanding can be added
  later, but the initial AI workflows should maximize leverage from
  transcription, timestamps, speaker turns, pauses, and detected edit commands.
- Subtitles should be built on top of the normalized transcript model instead
  of a separate provider-specific pipeline. The first caption milestone should
  provide persisted, non-editable caption tracks, soft caption outputs such as
  VTT/SRT, preview overlays, timeline cue visualization, and burn-in export
  through the shared canvas renderer. Manual caption editing can follow once
  the generated caption track model is stable.

### Fast Modes

- Fast modes are guided pipelines, not workspace sections and not separate
  editing surfaces. They should compose existing capabilities into a minimal
  full-screen procedure that asks only for the inputs needed to produce a
  specific result. Users should be able to complete the flow without opening the
  timeline editor or understanding workspace panels.
- Each fast mode run should be saved as a project-scoped record with the selected
  source asset, transcript version, provider/model settings, user prompt or
  preset, generated proposals, processing status, review state, and timestamps.
  This keeps expensive AI outputs recoverable after reloads without requiring a
  separate project file format.
- Pipeline outputs should be stored as editable edit decisions and derived
  artifacts rather than opaque rendered videos. A generated short should reference
  the original source asset, source-time ranges, vertical crop settings, caption
  track/cue ids, and export settings. Rendered files can be downloaded or cached
  optionally, but the canonical saved data is the reproducible recipe.
- Fast AI Clip Maker should persist clip candidates immediately after the AI
  provider returns a valid response. Candidates start in a `pending` review
  state, then move to `accepted` or `deleted`. Deleted candidates may be hidden
  by default but should remain recoverable until the run is explicitly cleaned up.
- Accepted fast-mode candidates can be exported directly or turned into normal
  projects. Creating a project should reuse the original source media and build a
  regular timeline containing the candidate's selected ranges, crop transform,
  caption overlay, and export preset.
- Long-running stages should be resumable where possible. Transcription, AI
  proposal generation, caption generation, and export should each expose progress
  and failure state so a failed later stage does not discard earlier paid or
  time-consuming results.
- The first Fast AI Clip Maker interface can be intentionally narrow and
  wizard-like, but it should not feel like a simplified editor workspace. The
  user should move through a linear step-by-step flow with only the controls
  needed for the current decision.
- Fast AI Clip Maker's first step should focus only on source transcription:
  choose or import the video, select the transcription provider/model, enter the
  required secret key, and generate, import, reuse, or confirm the transcript.
  The UI should not expose clip generation, timeline controls, captions, or
  export decisions in this step.
- When any video or audio source is imported, the app should immediately check
  the local transcript cache for the same source fingerprint and surface a reuse
  choice before the user has to start a new transcription.
- The next step should collect only the clip-generation AI settings: provider
  base URL when needed, model id, secret key, and a minimal preset or prompt
  choice. Advanced LLM parameters can remain tucked away, but the default path
  should be one clear action to generate clips.
- The review step should show only finished vertical clip candidates that are
  already center-cropped and captioned for short-form output. A non-technical
  user should be able to watch each candidate, accept it, reject/delete it, and
  export accepted clips without seeing the full editor, timeline, transcript
  editor, or workspace customization.
- Opening an accepted candidate in the full editor remains an optional escape
  hatch for users who want manual control, not part of the default fast-mode
  flow.

### Face Tracking and Auto Reframe

- Face tracking is a later visual-AI workflow, not a requirement for the first
  editor MVP. The target use case is horizontal-to-vertical conversion for
  talking-head footage, interviews, podcasts, lessons, and similar formats.
- The feature should analyze the source video locally in the browser when
  possible, generate time-based subject position data, and convert that data
  into editable crop or transform keyframes on the timeline.
- The editor should avoid storing tracking results as an opaque final render.
  Users should be able to preview the auto reframe, adjust the selected subject,
  smooth the camera motion, override bad sections, and export through the same
  preview/export renderer used by manual crop transforms.
- The initial implementation can prioritize single-speaker and one-face-at-a-time
  footage. Multi-face selection, scene-aware subject switching, and visual
  fallback when no face is detected can follow once the keyframe model is stable.
- Native browser face detection APIs should not be the primary dependency until
  cross-browser support is strong enough. A WebAssembly/WebGPU-capable library
  such as MediaPipe Tasks Vision is a better candidate for the first browser-only
  implementation, provided detection work is scheduled off the main editor loop.

### Transcription Architecture

- Transcription should be implemented as a provider-agnostic browser service.
  The editor should depend on a common transcript contract, not on provider
  response shapes.
- The first transcription scope supports only OpenAI Whisper (`whisper-1`) and
  AssemblyAI async transcription. Detailed provider and data-model requirements
  live in `transcriptiondesign.md`.
- Local browser transcription is deferred. Transformers.js, WebGPU,
  `whisper.cpp`, and related local ASR options remain research topics, but they
  are not part of the first transcription milestone.
- Do not use the browser Web Speech API as the canonical transcript engine. It
  can be useful for lightweight voice commands, but local processing support is
  experimental and browser behavior is not consistent enough for editable video
  transcripts.
- All transcription providers must normalize into the same internal model:
  segments, words, start/end times, confidence when available, speaker labels
  when available, source asset id, source time offsets, language, provider id,
  model id, and alignment quality.
- Source media should be transcribed against original asset time, not against
  the current rendered export. Timeline clips then reference transcript ranges
  through source asset ids and source time offsets. This keeps transcript-based
  edits stable as the timeline changes.
- Long media should be chunked in the browser for provider limits, memory
  control, retry behavior, and progress reporting. Chunk boundaries should
  preserve global source timestamps so provider results can be merged without
  losing edit precision.
- Cloud transcription must be explicit about privacy and cost. With the initial
  no-backend architecture, user-provided API keys are browser-side credentials
  and uploaded audio is sent directly from the browser to the selected provider
  when that provider supports the required browser calls.
- Provider adapters should expose capability metadata before a job starts:
  word timestamps, speaker diarization, streaming support, supported languages,
  provider limits, async job behavior, and whether audio leaves the browser.

### Transcription UX Model

- Treat transcription as a central project capability. The workspace should have
  a generic Transcription panel whose job is to select a source asset, extract
  audio when needed, choose the provider, start or retry generation, show
  progress, and expose transcript status.
- Keep transcript consumption separate from transcript generation. Transcript
  editing/highlighting, AI editing, captions, and clipping can display transcript
  text and ranges, but they should not duplicate provider settings or job
  controls.
- The primary transcript editing workspace section should be named "Edit from
  Transcription". Its default surface should focus on manual transcript
  highlighting, pre-edit preview, and applying selected ranges. AI-assisted
  editing should be an explicit expandable "Use AI" flow so provider settings,
  API keys, prompts, and advanced parameters stay out of the way until needed.
- AI Editing, Captions, and Clipping workspace presets should include the shared
  Transcription panel by default so users can discover the required setup without
  leaving the workflow.
- When a workflow needs a transcript and none exists, show a clear empty state
  with a direct action to reveal or focus the Transcription panel. Avoid dead-end
  messages such as asking the user to transcribe without showing where that
  action lives.
- Persist transcripts at project/source-asset level, not at feature level. All
  transcript-driven workflows should read the same canonical transcript and
  write their own derived artifacts separately, such as highlight ranges,
  caption tracks, AI edit proposals, or clip proposals.

### Project Files and Sharing

- Support project files that can be saved, reopened, imported, and exported.
- Keep the initial sharing model file-based and browser-side.
- Browser-local persistence should save projects, original imported media
  files/blobs, edit decisions, timeline state, asset metadata, transcripts, and
  generated AI clip proposals. API keys remain session-only state and must not
  be persisted.
- A dedicated Projects workspace should expose saved browser projects with
  updated time, asset count, clip count, transcript count, duration, generated
  cover thumbnails when available, and direct actions to open, delete, and
  refresh local project records.
- The app should track unsaved project changes explicitly. If the user attempts
  to close or reload the browser tab with unsaved changes, use the browser's
  default `beforeunload` confirmation rather than a custom modal.
- The first persistence implementation can keep the UI simple, but the storage
  model should evolve beyond a single hardcoded project id so future project
  management, project duplication, and import/export do not require a storage
  rewrite.

## Technical Considerations

- Vue and TypeScript are the chosen application stack.
- TypeScript is a baseline requirement because timeline data,
  media metadata, AI outputs, effect parameters, and export jobs need explicit
  contracts.
- Vue should manage the application shell: panels, inspectors, dialogs, command
  surfaces, settings, asset management views, and ordinary UI state.
- The editor/media engine must be completely separated from Vue. Playback,
  timeline scheduling, media decoding, rendering, workers, and export should not
  depend on Vue rendering or Vue reactivity.
- High-frequency media state should stay outside deep Vue reactive structures.
  Vue should receive explicit snapshots, events, and low-frequency state updates
  from the engine.
- The engine API should expose dependency-free, browser-compatible operations
  for media assets, tracks, clips, selection, playhead time, active clip lookup,
  movement, trimming, splitting, deletion, transforms, crop, volume, and mute.
- The first export implementation should consume immutable project/timeline
  snapshots rather than driving the live editor playhead. Export rendering is a
  separate browser service that resolves active clips for each frame and records
  the composed canvas stream.
- MediaRecorder export should pace frames against absolute recording deadlines
  so per-frame decode/seek work is not added on top of every frame duration.
- Export video rendering should wait for source videos to expose decoded frame
  data before drawing them into the canvas; a seeked media element without a
  decoded frame must not be treated as render-ready.
- The export renderer should avoid clearing the canvas before asynchronous
  source seeks complete. The previous valid frame should remain visible while
  media sources prepare so the capture stream never records transient black
  frames caused by renderer bookkeeping.
- Audio-track export should be mixed separately from visual rendering. The first
  path can decode browser-supported audio from timeline assets, render a mixed
  buffer, and attach it to the MediaRecorder stream. Dedicated audio tracks are
  the reliable MVP path; embedded audio inside video files depends on browser
  decode support until a later, explicit demux/decode strategy exists.
- FFmpeg.wasm should not be part of the initial application bundle. The current
  upstream core is large enough that it should only be considered as an optional
  lazy-loaded advanced export/transcode fallback, not as the default MP4 export
  path. Prefer a WebCodecs plus MP4 muxer path first for serious browser-only
  MP4 export.
- The initial architecture should not include a required backend. Browser-side
  integrations may call external AI providers directly when the user configures
  their own credentials.
- User-provided API keys should be handled as browser-side configuration. The
  app should avoid sending keys to any Dexter Frame server, since no app-owned
  backend is planned for the initial phase.
- API keys should not be persisted by default. The safer first implementation
  keeps provider credentials in memory for the active browser session only and
  requires re-entry after reloads. A future "remember on this device" option can
  be considered, but it must be explicit, disabled by default, scoped per
  provider, easy to clear, excluded from exported project files, and documented
  as local-device storage rather than secure secret management.
- If persistent API keys become important, implement them as an optional local
  encrypted vault. The user chooses a master password, the browser derives an
  encryption key from it with a slow KDF, and provider keys are stored only as
  encrypted records in local browser storage. The password and derived key must
  never be persisted; unlocking the vault keeps the derived key in memory only
  for the active session. Each stored credential should use a random salt,
  random nonce, authenticated encryption, explicit provider scoping, clear
  KDF/version metadata, and a destructive "clear saved keys" action. The UI must
  explain that forgotten passwords cannot be recovered and that this protects
  local stored data, not keys after they are unlocked in JavaScript memory.
- The app should be designed around browser-native capabilities:
  - WebCodecs for decoding and encoding when available.
  - WebAssembly for performance-critical media processing.
  - Web Workers for non-blocking processing.
  - IndexedDB or Origin Private File System for local project data.
  - Canvas, WebGL, or WebGPU for preview composition and effects.
- FFmpeg/WASM is a likely candidate for compatibility operations, but its cost
  in download size, memory, and performance must be evaluated.
- AI execution may be local in the browser or remote through user-configured
  providers called directly from the browser, depending on model size,
  licensing, browser support, and user privacy expectations.
- AI editing features require a granular transcript model. Transcript segments
  should preserve word-level or phrase-level timestamps when available, speaker
  labels when available, confidence metadata, silence ranges, and links back to
  source media timecodes.
- The transcription engine should run outside Vue. Audio extraction, chunking,
  provider calls, transcript merging, and alignment should live in engine
  services or workers and report progress through typed events.
- Remote transcription should upload an audio-only derivative whenever possible
  instead of sending the full video file. Audio extraction must preserve original
  source time, report progress, be cancellable, and run as a background task so
  the editor remains usable while extraction and provider transcription are in
  progress.
- Browser-local transcription is a future enhancement, not an initial
  requirement. The first implementation should focus on the provider abstraction,
  OpenAI Whisper, AssemblyAI, transcript storage, and transcript-based editing
  primitives.
- AI actions should be represented as proposed edit operations against the
  project model, not only as rendered outputs. This enables review, undo/redo,
  reproducibility, and transparent debugging.
- The architecture should separate:
  - Project data model.
  - Vue application shell.
  - Timeline editing state.
  - Media decoding and rendering.
  - AI task orchestration.
  - Export pipeline.

## Open Source Posture

- The project is MIT licensed.
- Setup and contribution paths should be simple and documented early.
- Avoid hard requirements on proprietary services for the base editor.
- AI providers, if used, should be pluggable so contributors can use different
  providers or runtimes.

## Early Architecture Questions

- What API should connect the Vue shell to the editor/media engine?
- How much of the timeline should be DOM-based versus Canvas/WebGL/WebGPU-based?
- What is the minimum supported browser baseline?
- What project file format should represent timelines, media references,
  effects, captions, and AI-generated metadata?
- Which AI features are essential for the first usable version?
- What transcript granularity is required for the first AI workflows:
  segment-level, word-level, speaker-level, or all of them?
- How should AI-proposed edits be represented so users can inspect and approve
  them before they mutate the timeline?
- Which command phrases should recording-aware auto editing support first?
- Which parts of media processing should be custom, and which should rely on
  established libraries?
- How should the app handle large files without exhausting browser memory?
- How should optional cloud AI services be configured safely from the browser?
- Which external libraries are worth adopting as technical dependencies, and
  which capabilities should remain custom?

## Initial Milestone Sketch

1. Define product scope and technical baseline.
2. Build a minimal browser editor with asset import, timeline, preview, trim,
   split, and export.
3. Add a durable project model and local persistence.
4. Add the first AI workflow, likely transcription and captions because it has
   clear editing value.
5. Add AI pre-editing with silence detection and removable ranges.
6. Add transcript-based editing for spoken-word content.
7. Add AI clipping from long-form content into short-form clip candidates.
8. Add recording-aware auto editing for explicit spoken edit markers and retakes.
9. Expand toward visual scene detection, prompt-assisted timeline changes, and
   richer multimodal editing.
