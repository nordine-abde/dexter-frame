export const FULL_MEDIA_HASH_MAX_BYTES = 250 * 1024 * 1024;
export const MEDIA_FINGERPRINT_SAMPLE_BYTES = 1024 * 1024;
export const MEDIA_FINGERPRINT_SAMPLE_COUNT = 5;

export type MediaHashMode = 'full-sha256' | 'sampled-sha256-v1';
export type MediaHashProgressPhase = 'reading' | 'hashing' | 'complete';

export interface MediaHashProgress {
  readonly mode: MediaHashMode;
  readonly phase: MediaHashProgressPhase;
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly sourceBytes: number;
  readonly progress: number;
}

export interface ComputeMediaHashOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: MediaHashProgress) => void;
}

export interface MediaFingerprintSampleRange {
  readonly start: number;
  readonly end: number;
}

const FULL_HASH_READ_PROGRESS_END = 0.9;
const SAMPLED_READ_PROGRESS_END = 0.8;

export async function computeMediaHash(blob: Blob, options: ComputeMediaHashOptions = {}) {
  throwIfAborted(options.signal);
  if (blob.size <= FULL_MEDIA_HASH_MAX_BYTES) {
    return computeFullMediaHash(blob, options);
  }

  return computeSampledMediaFingerprint(blob, options);
}

export async function computeFullMediaHash(blob: Blob, options: ComputeMediaHashOptions = {}) {
  throwIfAborted(options.signal);
  emitProgress(options, {
    mode: 'full-sha256',
    phase: 'reading',
    loadedBytes: 0,
    totalBytes: blob.size,
    sourceBytes: blob.size,
    progress: 0,
  });

  const buffer = await readBlobAsUint8Array(blob, {
    signal: options.signal,
    onProgress: (loadedBytes) => {
      emitProgress(options, {
        mode: 'full-sha256',
        phase: 'reading',
        loadedBytes,
        totalBytes: blob.size,
        sourceBytes: blob.size,
        progress: scaleProgress(loadedBytes, blob.size, FULL_HASH_READ_PROGRESS_END),
      });
    },
  });

  throwIfAborted(options.signal);
  emitProgress(options, {
    mode: 'full-sha256',
    phase: 'hashing',
    loadedBytes: blob.size,
    totalBytes: blob.size,
    sourceBytes: blob.size,
    progress: FULL_HASH_READ_PROGRESS_END,
  });

  const digest = await computeArrayBufferSha256(buffer.buffer);
  throwIfAborted(options.signal);
  emitProgress(options, {
    mode: 'full-sha256',
    phase: 'complete',
    loadedBytes: blob.size,
    totalBytes: blob.size,
    sourceBytes: blob.size,
    progress: 1,
  });

  return digest;
}

export async function computeSampledMediaFingerprint(blob: Blob, options: ComputeMediaHashOptions = {}) {
  throwIfAborted(options.signal);
  const sampleRanges = mediaFingerprintSampleRanges(blob.size);
  const totalSampleBytes = sampleRanges.reduce((sum, range) => sum + range.end - range.start, 0);
  const sampleBuffers: Uint8Array[] = [];
  let loadedSampleBytes = 0;

  emitProgress(options, {
    mode: 'sampled-sha256-v1',
    phase: 'reading',
    loadedBytes: 0,
    totalBytes: totalSampleBytes,
    sourceBytes: blob.size,
    progress: 0,
  });

  for (const range of sampleRanges) {
    const sample = await readBlobAsUint8Array(blob.slice(range.start, range.end), {
      signal: options.signal,
      onProgress: (rangeLoadedBytes) => {
        emitProgress(options, {
          mode: 'sampled-sha256-v1',
          phase: 'reading',
          loadedBytes: loadedSampleBytes + rangeLoadedBytes,
          totalBytes: totalSampleBytes,
          sourceBytes: blob.size,
          progress: scaleProgress(loadedSampleBytes + rangeLoadedBytes, totalSampleBytes, SAMPLED_READ_PROGRESS_END),
        });
      },
    });
    sampleBuffers.push(sample);
    loadedSampleBytes += sample.byteLength;
  }

  throwIfAborted(options.signal);
  const header = new TextEncoder().encode(
    [
      'dexter-frame-media-fingerprint-v1',
      `size=${blob.size}`,
      `type=${blob.type || 'application/octet-stream'}`,
      `samples=${sampleRanges.map((range) => `${range.start}-${range.end}`).join(',')}`,
    ].join('\n'),
  );
  const digestInput = concatenateUint8Arrays([header, ...sampleBuffers]);

  emitProgress(options, {
    mode: 'sampled-sha256-v1',
    phase: 'hashing',
    loadedBytes: totalSampleBytes,
    totalBytes: totalSampleBytes,
    sourceBytes: blob.size,
    progress: SAMPLED_READ_PROGRESS_END,
  });

  const digest = await computeArrayBufferSha256(digestInput.buffer);
  throwIfAborted(options.signal);
  emitProgress(options, {
    mode: 'sampled-sha256-v1',
    phase: 'complete',
    loadedBytes: totalSampleBytes,
    totalBytes: totalSampleBytes,
    sourceBytes: blob.size,
    progress: 1,
  });

  return `sampled-sha256-v1:${blob.size}:${digest}`;
}

export function mediaFingerprintSampleRanges(size: number): MediaFingerprintSampleRange[] {
  const sampleBytes = Math.min(MEDIA_FINGERPRINT_SAMPLE_BYTES, size);
  const maxStart = Math.max(0, size - sampleBytes);
  const rangeStarts = new Set<number>();
  const sampleCount: number = MEDIA_FINGERPRINT_SAMPLE_COUNT;
  for (let index = 0; index < sampleCount; index += 1) {
    const fraction = sampleCount <= 1 ? 0 : index / (sampleCount - 1);
    rangeStarts.add(Math.round(maxStart * fraction));
  }

  return Array.from(rangeStarts)
    .sort((left, right) => left - right)
    .map((start) => ({
      start,
      end: Math.min(size, start + sampleBytes),
    }));
}

export function concatenateUint8Arrays(parts: readonly Uint8Array[]) {
  const totalLength = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.byteLength;
  }

  return combined;
}

export async function computeArrayBufferSha256(buffer: ArrayBuffer) {
  const subtleCrypto = globalThis.crypto?.subtle;
  if (!subtleCrypto) {
    throw new Error('SHA-256 is not available in this browser context.');
  }

  const digest = await subtleCrypto.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function emitProgress(options: ComputeMediaHashOptions, progress: MediaHashProgress) {
  options.onProgress?.(progress);
}

function scaleProgress(loadedBytes: number, totalBytes: number, maxProgress: number) {
  if (totalBytes <= 0) {
    return maxProgress;
  }

  return Math.min(maxProgress, Math.max(0, loadedBytes / totalBytes) * maxProgress);
}

async function readBlobAsUint8Array(
  blob: Blob,
  options: {
    readonly signal?: AbortSignal;
    readonly onProgress?: (loadedBytes: number) => void;
  },
) {
  throwIfAborted(options.signal);
  if (!blob.stream) {
    const buffer = await blob.arrayBuffer();
    throwIfAborted(options.signal);
    options.onProgress?.(buffer.byteLength);
    return new Uint8Array(buffer);
  }

  const reader = blob.stream().getReader();
  const bytes = new Uint8Array(blob.size);
  let offset = 0;

  try {
    while (true) {
      throwIfAborted(options.signal);
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      bytes.set(value, offset);
      offset += value.byteLength;
      options.onProgress?.(offset);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  throwIfAborted(options.signal);
  return offset === bytes.byteLength ? bytes : bytes.slice(0, offset);
}

function throwIfAborted(signal: AbortSignal | undefined) {
  if (!signal?.aborted) {
    return;
  }

  throw abortError(signal);
}

function abortError(signal: AbortSignal) {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }

  return new DOMException('Media fingerprinting was cancelled.', 'AbortError');
}
