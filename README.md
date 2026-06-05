# Dexter Frame

Dexter Frame is an open source, browser-only video editor. The first milestone
focuses on a functional, performant editor workspace: local media import, video
preview, timeline editing, clip selection, trim/split/move operations, timeline
audio playback, crop/transform controls, browser-local project persistence, and
browser-side export paths for draft WebM and higher-quality MP4 output. The
first transcription workflow supports user-provided OpenAI Whisper and
AssemblyAI API keys directly in the browser.

The application is built with Vue and TypeScript, while the editor engine is a
separate TypeScript layer under `src/engine`. Vue renders the shell and panels;
the engine owns project state, timeline math, edit operations, snapshots, and
playhead events.

## Development

```bash
npm ci
npm run dev
```

The repository uses npm as its package manager. `package-lock.json` is the
tracked lockfile; alternative local lockfiles are ignored.

The dev server prints the local URL, usually `http://localhost:5173/`.

## Verification

```bash
npm run typecheck
npm run build
```

For manual browser testing, import a local video file through the Media Pool and
verify preview playback, timeline seek, split, trim, move, and inspector edits.
Use the top-bar save/load controls to persist and restore the current project in
the browser.
The left navigation includes a Projects workspace for saved browser projects,
including open, duplicate, delete, and refresh actions.

The Fast Draft exporter uses Canvas, Web Audio, and MediaRecorder in the
browser to render a downloadable WebM from the timeline. The MP4 exporter uses
the shared timeline canvas renderer with WebCodecs and Mediabunny, so both
export paths burn visible caption tracks into the rendered video through the
same canvas pass. Codec availability still depends on the user's browser.
Dedicated audio tracks are the most reliable path; embedded audio from video
clips is included only when the browser can decode and encode it through the
available browser APIs.

The Transcript panel can transcribe imported video or audio assets with OpenAI
Whisper or AssemblyAI, normalize the result into project transcript data, search
segments, seek timeline media by transcript time, add transcript ranges back to
the timeline, generate non-editable caption tracks, preview captions, and
download VTT or SRT sidecars. Provider API keys are session-only UI state and
are not stored in saved projects.
