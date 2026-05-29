# Dexter Frame

Dexter Frame is an open source, browser-only video editor. The first milestone
focuses on a functional, performant editor workspace: local media import, video
preview, timeline editing, clip selection, trim/split/move operations, timeline
audio playback, crop/transform controls, browser-local project persistence, and
a first browser-side WebM export path.

The application is built with Vue and TypeScript, while the editor engine is a
separate TypeScript layer under `src/engine`. Vue renders the shell and panels;
the engine owns project state, timeline math, edit operations, snapshots, and
playhead events.

## Development

```bash
npm install
npm run dev
```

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

The current exporter uses Canvas, Web Audio, and MediaRecorder in the browser.
It renders a downloadable WebM from the timeline and mixes decodable audio clips
from the timeline. Dedicated audio tracks are the most reliable path; embedded
audio from video clips is included only when the browser can decode it through
Web Audio.
