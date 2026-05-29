export function secondsToFrames(seconds: number, fps: number) {
  return Math.round(seconds * fps);
}

export function framesToSeconds(frames: number, fps: number) {
  return frames / fps;
}

export function formatTimecode(totalFrames: number, fps: number) {
  const safeFrames = Math.max(0, Math.round(totalFrames));
  const frames = safeFrames % fps;
  const totalSeconds = Math.floor(safeFrames / fps);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  return [hours, minutes, seconds, frames].map((part) => String(part).padStart(2, '0')).join(':');
}

export function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds)) {
    return '00:00';
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
