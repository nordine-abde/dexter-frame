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
- Include AI-powered features as first-class workflows, not as unrelated add-ons.
- Keep the project friendly to open source users, contributors, and reviewers.
- Avoid an application-owned backend in the initial architecture.
- Allow optional user-provided API keys for AI providers, while keeping key
  entry, storage, and usage browser-side.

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

### AI-Assisted Workflows

- AI features should be integrated into concrete editing tasks.
- Additional AI areas include:
  - Automatic transcription and caption generation.
  - Subtitle styling and translation.
  - Scene detection and chaptering.
  - Silence removal and rough-cut generation.
  - Smart clip suggestions from long source footage.
  - Text-to-video or text-to-asset generation where it fits the editor.
  - Background removal, object masking, and subject tracking.
  - Voice cleanup, noise reduction, and audio leveling.
  - Prompt-based edit commands that modify the timeline with user approval.

### Primary AI Editing Features

- AI clipping: extract short-form clips from long-form source material.
- Transcript-based editing: use granular speech transcription as the main
  semantic index for spoken-word video.
- Instruction-based editing: let users request edits such as keeping only the
  sections where specific topics, phrases, or concepts are discussed.
- Pre-editing: automatically remove or reduce silences before the user starts
  manual editing.
- Recording-aware auto editing: support workflows where the creator records
  footage while intentionally saying editing instructions, retakes, or cut
  markers out loud. The transcript can then be used to identify and remove
  discarded takes or apply simple edit decisions.
- The AI should produce editable timeline changes, not opaque final videos. The
  user should be able to review, accept, reject, and refine the generated edit.
- Speech content is the first semantic layer. Visual understanding can be added
  later, but the initial AI workflows should maximize leverage from
  transcription, timestamps, speaker turns, pauses, and detected edit commands.

### Project Files and Sharing

- Support project files that can be saved, reopened, imported, and exported.
- Keep the initial sharing model file-based and browser-side.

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
- The initial architecture should not include a required backend. Browser-side
  integrations may call external AI providers directly when the user configures
  their own credentials.
- User-provided API keys should be handled as browser-side configuration. The
  app should avoid sending keys to any Dexter Frame server, since no app-owned
  backend is planned for the initial phase.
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
