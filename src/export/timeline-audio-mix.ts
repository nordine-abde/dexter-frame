import type { EditorProject } from '../engine';

interface ScheduledAudioSource {
  readonly when: number;
  readonly offset: number;
  readonly duration: number;
  readonly buffer: AudioBuffer;
  readonly volume: number;
}

export async function renderTimelineAudioBuffer(project: EditorProject, duration: number, signal?: AbortSignal): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') {
    return null;
  }

  const sampleRate = project.timeline.settings.sampleRate;
  const scheduledSources: ScheduledAudioSource[] = [];

  for (const track of project.timeline.tracks) {
    if (track.hidden || track.muted) {
      continue;
    }

    for (const clip of track.clips) {
      throwIfAborted(signal);

      if (clip.audio.muted || clip.audio.volume <= 0 || clip.start >= duration) {
        continue;
      }

      const asset = project.mediaAssets[clip.assetId];
      if (!asset || asset.kind === 'image') {
        continue;
      }

      const buffer = await decodeAudioBuffer(asset.src, sampleRate, signal);
      if (!buffer || clip.sourceStart >= buffer.duration) {
        continue;
      }

      const playableDuration = Math.min(clip.duration, buffer.duration - clip.sourceStart, duration - clip.start);
      if (playableDuration <= 0) {
        continue;
      }

      scheduledSources.push({
        when: clip.start,
        offset: clip.sourceStart,
        duration: playableDuration,
        buffer,
        volume: Math.max(0, clip.audio.volume),
      });
    }
  }

  if (scheduledSources.length === 0) {
    return null;
  }

  const offlineContext = new OfflineAudioContext({
    numberOfChannels: 2,
    length: Math.max(1, Math.ceil(duration * sampleRate)),
    sampleRate,
  });

  for (const scheduled of scheduledSources) {
    const source = offlineContext.createBufferSource();
    const gain = offlineContext.createGain();
    source.buffer = scheduled.buffer;
    gain.gain.value = scheduled.volume;
    source.connect(gain).connect(offlineContext.destination);
    source.start(scheduled.when, scheduled.offset, scheduled.duration);
  }

  return offlineContext.startRendering();
}

async function decodeAudioBuffer(src: string, sampleRate: number, signal?: AbortSignal) {
  try {
    const response = await fetch(src, { signal });
    const data = await response.arrayBuffer();
    const decodeContext = new OfflineAudioContext({
      numberOfChannels: 2,
      length: 1,
      sampleRate,
    });
    return await decodeContext.decodeAudioData(data);
  } catch {
    return null;
  }
}

function throwIfAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}
