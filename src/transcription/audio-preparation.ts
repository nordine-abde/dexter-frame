import { TranscriptionError, type TranscriptionProgress } from "./types";

const TRANSCRIPTION_WAV_SAMPLE_RATE = 16_000;
const TRANSCRIPTION_WAV_CHANNELS = 1;
const WAV_MIME_TYPE = "audio/wav";
const PCM_BYTES_PER_SAMPLE = 2;
const WAV_HEADER_BYTES = 44;
const ENCODE_CHUNK_SIZE = 65_536;

type TranscriptionAudioSourceKind = "audio" | "video";

export interface PrepareTranscriptionAudioUploadInput {
  readonly jobId: string;
  readonly sourceAssetName: string;
  readonly sourceKind: TranscriptionAudioSourceKind;
  readonly source: File | Blob;
}

export interface PrepareTranscriptionAudioUploadOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TranscriptionProgress) => void;
  readonly progressStart?: number;
  readonly progressEnd?: number;
}

export interface PreparedTranscriptionAudioUpload {
  readonly file: File | Blob;
  readonly derived: boolean;
  readonly mimeType: string;
  readonly sampleRate?: number;
  readonly channels?: number;
}

export async function prepareTranscriptionAudioUpload(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions = {},
): Promise<PreparedTranscriptionAudioUpload> {
  const emit = createAudioPreparationProgressEmitter(input, options);
  throwIfAudioPreparationCancelled(options.signal);

  if (input.sourceKind === "audio") {
    emit(1, "Using original audio file for transcription.", {
      uploadedBytes: input.source.size,
      totalBytes: input.source.size,
    });

    return {
      file: input.source,
      derived: false,
      mimeType: input.source.type || "application/octet-stream",
    };
  }

  emit(0, "Reading source video for audio extraction.", {
    uploadedBytes: 0,
    totalBytes: input.source.size,
  });

  try {
    const sourceBuffer = await withAudioPreparationAbort(input.source.arrayBuffer(), options.signal);
    throwIfAudioPreparationCancelled(options.signal);
    emit(0.2, "Decoding source video audio.", {
      uploadedBytes: input.source.size,
      totalBytes: input.source.size,
    });

    const decodedAudio = await decodeSourceAudio(sourceBuffer, options.signal);
    assertDecodedAudioBuffer(decodedAudio);
    emit(0.48, "Resampling audio for speech recognition.");

    const speechAudio = await resampleToSpeechAudio(decodedAudio, options.signal);
    assertDecodedAudioBuffer(speechAudio);
    emit(0.72, "Encoding temporary transcription WAV.");

    const wavFile = await encodePcm16WavFile(speechAudio, input.sourceAssetName, options.signal, (fraction) => {
      emit(0.72 + fraction * 0.26, "Encoding temporary transcription WAV.");
    });

    emit(1, "Audio is ready for transcription.", {
      uploadedBytes: wavFile.size,
      totalBytes: wavFile.size,
    });

    return {
      file: wavFile,
      derived: true,
      mimeType: WAV_MIME_TYPE,
      sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
      channels: TRANSCRIPTION_WAV_CHANNELS,
    };
  } catch (error) {
    if (error instanceof TranscriptionError) {
      throw error;
    }

    throw new TranscriptionError(
      "audio-extraction-failed",
      "Could not extract audio from this video in the browser. The browser may not support its container or audio codec.",
      {
        originalError: error,
      },
    );
  }
}

async function decodeSourceAudio(sourceBuffer: ArrayBuffer, signal: AbortSignal | undefined): Promise<AudioBuffer> {
  const AudioContextCtor = resolveAudioContextConstructor();
  const audioContext = new AudioContextCtor();

  try {
    return await withAudioPreparationAbort(audioContext.decodeAudioData(sourceBuffer), signal);
  } finally {
    void audioContext.close().catch(() => {
      // The decode result is already independent from this context.
    });
  }
}

async function resampleToSpeechAudio(decodedAudio: AudioBuffer, signal: AbortSignal | undefined): Promise<AudioBuffer> {
  const OfflineAudioContextCtor = resolveOfflineAudioContextConstructor();
  const frameCount = Math.max(1, Math.ceil(decodedAudio.duration * TRANSCRIPTION_WAV_SAMPLE_RATE));
  const offlineContext = new OfflineAudioContextCtor(
    TRANSCRIPTION_WAV_CHANNELS,
    frameCount,
    TRANSCRIPTION_WAV_SAMPLE_RATE,
  );
  const source = offlineContext.createBufferSource();
  source.buffer = decodedAudio;
  source.connect(offlineContext.destination);
  source.start(0);

  return await withAudioPreparationAbort(offlineContext.startRendering(), signal);
}

async function encodePcm16WavFile(
  audioBuffer: AudioBuffer,
  sourceAssetName: string,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<File | Blob> {
  const channelData = audioBuffer.getChannelData(0);
  const sampleCount = channelData.length;
  const wavBuffer = new ArrayBuffer(WAV_HEADER_BYTES + sampleCount * PCM_BYTES_PER_SAMPLE);
  const view = new DataView(wavBuffer);

  writeWavHeader(view, {
    sampleRate: audioBuffer.sampleRate,
    sampleCount,
    channels: TRANSCRIPTION_WAV_CHANNELS,
  });

  for (let offset = 0; offset < sampleCount; offset += ENCODE_CHUNK_SIZE) {
    throwIfAudioPreparationCancelled(signal);
    const end = Math.min(sampleCount, offset + ENCODE_CHUNK_SIZE);

    for (let index = offset; index < end; index += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[index] ?? 0));
      const pcm = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      view.setInt16(WAV_HEADER_BYTES + index * PCM_BYTES_PER_SAMPLE, pcm, true);
    }

    onProgress(sampleCount === 0 ? 1 : end / sampleCount);
    await yieldToBrowser(signal);
  }

  const fileName = createDerivedWavFileName(sourceAssetName);
  return typeof File === "function"
    ? new File([wavBuffer], fileName, { type: WAV_MIME_TYPE, lastModified: Date.now() })
    : new Blob([wavBuffer], { type: WAV_MIME_TYPE });
}

function writeWavHeader(
  view: DataView,
  options: {
    readonly sampleRate: number;
    readonly sampleCount: number;
    readonly channels: number;
  },
): void {
  const byteRate = options.sampleRate * options.channels * PCM_BYTES_PER_SAMPLE;
  const blockAlign = options.channels * PCM_BYTES_PER_SAMPLE;
  const dataBytes = options.sampleCount * PCM_BYTES_PER_SAMPLE;

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, options.channels, true);
  view.setUint32(24, options.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function assertDecodedAudioBuffer(audioBuffer: AudioBuffer): void {
  if (
    audioBuffer.numberOfChannels < 1 ||
    audioBuffer.length < 1 ||
    !Number.isFinite(audioBuffer.duration) ||
    audioBuffer.duration <= 0
  ) {
    throw new TranscriptionError("audio-extraction-failed", "No usable audio track was found in this media.");
  }
}

function createAudioPreparationProgressEmitter(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions,
): (
  fraction: number,
  message: string,
  details?: Partial<Pick<TranscriptionProgress, "uploadedBytes" | "totalBytes">>,
) => void {
  const progressStart = clampProgress(options.progressStart ?? 0);
  const progressEnd = clampProgress(options.progressEnd ?? 1);
  const rangeStart = Math.min(progressStart, progressEnd);
  const rangeEnd = Math.max(progressStart, progressEnd);

  return (fraction, message, details = {}) => {
    options.onProgress?.({
      jobId: input.jobId,
      phase: "extracting-audio",
      progress: rangeStart + (rangeEnd - rangeStart) * clampProgress(fraction),
      message,
      ...details,
    });
  };
}

function resolveAudioContextConstructor(): typeof AudioContext {
  const globalWithWebKit = globalThis as typeof globalThis & {
    readonly webkitAudioContext?: typeof AudioContext;
  };
  const AudioContextCtor = globalThis.AudioContext ?? globalWithWebKit.webkitAudioContext;

  if (!AudioContextCtor) {
    throw new TranscriptionError(
      "audio-extraction-failed",
      "This browser does not expose the Web Audio API required to extract audio from video.",
    );
  }

  return AudioContextCtor;
}

function resolveOfflineAudioContextConstructor(): typeof OfflineAudioContext {
  const globalWithWebKit = globalThis as typeof globalThis & {
    readonly webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  const OfflineAudioContextCtor = globalThis.OfflineAudioContext ?? globalWithWebKit.webkitOfflineAudioContext;

  if (!OfflineAudioContextCtor) {
    throw new TranscriptionError(
      "audio-extraction-failed",
      "This browser does not support offline audio rendering for transcription audio extraction.",
    );
  }

  return OfflineAudioContextCtor;
}

function createDerivedWavFileName(sourceAssetName: string): string {
  const trimmedName = sourceAssetName.trim() || "source-media";
  const baseName = trimmedName.replace(/\.[^./\\]+$/, "") || "source-media";
  return `${baseName}.transcription.wav`;
}

function withAudioPreparationAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return promise;
  }

  throwIfAudioPreparationCancelled(signal);

  return new Promise((resolve, reject) => {
    const handleAbort = () => reject(createCancelledAudioPreparationError());

    signal.addEventListener("abort", handleAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", handleAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", handleAbort);
        reject(error);
      },
    );
  });
}

function throwIfAudioPreparationCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw createCancelledAudioPreparationError();
  }
}

async function yieldToBrowser(signal: AbortSignal | undefined): Promise<void> {
  throwIfAudioPreparationCancelled(signal);
  await new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
  throwIfAudioPreparationCancelled(signal);
}

function createCancelledAudioPreparationError(): TranscriptionError {
  return new TranscriptionError("cancelled", "Transcription was cancelled.");
}

function clampProgress(value: number): number {
  return Math.min(1, Math.max(0, value));
}
