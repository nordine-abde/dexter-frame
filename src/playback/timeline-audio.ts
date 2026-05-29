import { findActiveClips, type ActiveTimelineClip, type EditorProject } from '../engine';

export class TimelineAudioPlayback {
  private readonly elements = new Map<string, HTMLMediaElement>();
  private playing = false;
  private project: EditorProject | null = null;
  private currentTime = 0;

  setProject(project: EditorProject) {
    this.project = project;
    this.removeUnusedElements(project);
    this.sync(this.currentTime, this.playing);
  }

  sync(time: number, playing: boolean) {
    this.currentTime = Math.max(0, time);
    this.playing = playing;

    if (!this.project) {
      return;
    }

    const activeAudioClips = findActiveClips(this.project, this.currentTime).filter(
      ({ track, clip }) => track.kind === 'audio' && !track.muted && !track.hidden && !clip.audio.muted,
    );
    const activeClipIds = new Set(activeAudioClips.map(({ clip }) => clip.id));

    for (const active of activeAudioClips) {
      const asset = this.project.mediaAssets[active.clip.assetId];
      if (!asset || asset.kind === 'image') {
        continue;
      }

      const element = this.getElement(active.clip.id, asset.src);
      syncElement(element, active, playing);
    }

    for (const [clipId, element] of this.elements) {
      if (!activeClipIds.has(clipId)) {
        element.pause();
      }
    }
  }

  stop() {
    this.playing = false;
    for (const element of this.elements.values()) {
      element.pause();
    }
  }

  destroy() {
    this.stop();
    for (const element of this.elements.values()) {
      element.removeAttribute('src');
      element.load();
    }
    this.elements.clear();
    this.project = null;
  }

  private getElement(clipId: string, src: string) {
    const existing = this.elements.get(clipId);
    if (existing) {
      return existing;
    }

    const element = document.createElement('audio');
    element.preload = 'auto';
    element.src = src;
    this.elements.set(clipId, element);
    return element;
  }

  private removeUnusedElements(project: EditorProject) {
    const clipIds = new Set(project.timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
    for (const [clipId, element] of this.elements) {
      if (!clipIds.has(clipId)) {
        element.pause();
        element.removeAttribute('src');
        element.load();
        this.elements.delete(clipId);
      }
    }
  }
}

function syncElement(element: HTMLMediaElement, active: ActiveTimelineClip, playing: boolean) {
  const desiredTime = Math.max(0, active.sourceTime);
  const targetVolume = Math.min(Math.max(active.clip.audio.volume, 0), 1);
  element.volume = targetVolume;
  element.muted = active.clip.audio.muted;

  if (Math.abs(element.currentTime - desiredTime) > 0.08) {
    element.currentTime = desiredTime;
  }

  if (!playing) {
    element.pause();
    return;
  }

  if (element.paused) {
    void element.play().catch(() => {
      // Browser autoplay policy can reject until the next explicit user action.
    });
  }
}
