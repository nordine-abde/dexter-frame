import type {
  AudioSample,
  InputAudioTrack,
} from "./mediabunny-audio-extraction";
import * as mediabunnyAudioExtraction from "./mediabunny-audio-extraction";

import { TranscriptionError, type TranscriptionProgress } from "./types";

const TRANSCRIPTION_WAV_SAMPLE_RATE = 16_000;
const TRANSCRIPTION_WAV_CHANNELS = 1;
const WAV_MIME_TYPE = "audio/wav";
const PCM_BYTES_PER_SAMPLE = 2;
const WAV_HEADER_BYTES = 44;
const ENCODE_CHUNK_SIZE = 65_536;
const STREAMING_VIDEO_AUDIO_EXTRACTION_MIN_BYTES = 250_000_000;
const STREAMING_VIDEO_AUDIO_EXTRACTION_MIN_SECONDS = 30 * 60;
const PCM_ACCUMULATOR_CHUNK_SAMPLES = 1_048_576;
const RESAMPLE_TIME_EPSILON_SECONDS = 1e-9;

type TranscriptionAudioSourceKind = "audio" | "video";
type MediabunnyAudioExtractionModule = typeof mediabunnyAudioExtraction;

export interface PrepareTranscriptionAudioUploadInput {
  readonly jobId: string;
  readonly sourceAssetName: string;
  readonly sourceKind: TranscriptionAudioSourceKind;
  readonly source: File | Blob;
  readonly sourceDuration?: number;
}

export interface PrepareTranscriptionAudioUploadChunkingOptions {
  readonly maxChunkBytes: number;
  readonly overlapSeconds?: number;
}

export interface PrepareTranscriptionAudioUploadOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: TranscriptionProgress) => void;
  readonly progressStart?: number;
  readonly progressEnd?: number;
  readonly wavChunking?: PrepareTranscriptionAudioUploadChunkingOptions;
}

export interface PreparedTranscriptionAudioUploadChunk {
  readonly file: File | Blob;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly transcriptStart: number;
  readonly transcriptEnd: number;
}

export interface PreparedTranscriptionAudioUpload {
  readonly file: File | Blob;
  readonly chunks: readonly PreparedTranscriptionAudioUploadChunk[];
  readonly derived: boolean;
  readonly mimeType: string;
  readonly sampleRate?: number;
  readonly channels?: number;
}

interface NormalizedWavChunkingOptions {
  readonly maxChunkBytes: number;
  readonly overlapSeconds: number;
}

interface WavChunkSampleRange {
  readonly sourceStartSample: number;
  readonly sourceEndSample: number;
  readonly transcriptStartSample: number;
  readonly transcriptEndSample: number;
}

type AudioPreparationProgressEmitter = ReturnType<typeof createAudioPreparationProgressEmitter>;

export async function prepareTranscriptionAudioUpload(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions = {},
): Promise<PreparedTranscriptionAudioUpload> {
  const emit = createAudioPreparationProgressEmitter(input, options);
  throwIfAudioPreparationCancelled(options.signal);
  const wavChunking = normalizeWavChunkingOptions(options.wavChunking);

  if (input.sourceKind === "audio" && (!wavChunking || input.source.size <= wavChunking.maxChunkBytes)) {
    const sourceDuration = wavChunking
      ? requireKnownSourceDuration(input)
      : normalizeSourceDuration(input.sourceDuration) ?? 0;

    emit(1, "Using original audio file for transcription.", {
      uploadedBytes: input.source.size,
      totalBytes: input.source.size,
    });

    return {
      file: input.source,
      chunks: [
        createPreparedUploadChunk({
          file: input.source,
          sourceStart: 0,
          sourceEnd: sourceDuration,
          transcriptStart: 0,
          transcriptEnd: sourceDuration,
        }),
      ],
      derived: false,
      mimeType: input.source.type || "application/octet-stream",
    };
  }

  return await prepareDerivedTranscriptionAudioUpload(input, options, emit, wavChunking);
}

async function prepareDerivedTranscriptionAudioUpload(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions,
  emit: AudioPreparationProgressEmitter,
  wavChunking: NormalizedWavChunkingOptions | null,
): Promise<PreparedTranscriptionAudioUpload> {
  const sourceLabel = input.sourceKind === "video" ? "video" : "audio";
  const readMessage =
    input.sourceKind === "video"
      ? "Reading source video for audio extraction."
      : "Reading source audio for chunked transcription.";

  emit(0, readMessage, {
    uploadedBytes: 0,
    totalBytes: input.source.size,
  });

  if (shouldPreferStreamingVideoAudioExtraction(input)) {
    try {
      return await prepareStreamingVideoAudioUpload(input, options, emit, wavChunking);
    } catch (error) {
      if (error instanceof TranscriptionError) {
        throw error;
      }

      throw createAudioExtractionFailedError(input, error);
    }
  }

  try {
    const sourceBuffer = await withAudioPreparationAbort(input.source.arrayBuffer(), options.signal);
    throwIfAudioPreparationCancelled(options.signal);
    emit(0.2, `Decoding source ${sourceLabel} audio.`, {
      uploadedBytes: input.source.size,
      totalBytes: input.source.size,
    });

    const decodedAudio = await decodeSourceAudio(sourceBuffer, options.signal);
    assertDecodedAudioBuffer(decodedAudio);
    emit(0.48, "Resampling audio for speech recognition.");

    const speechAudio = await resampleToSpeechAudio(decodedAudio, options.signal);
    assertDecodedAudioBuffer(speechAudio);

    if (wavChunking) {
      emit(0.72, "Encoding temporary transcription WAV chunks.");

      const chunks = await encodePcm16WavChunks(
        speechAudio,
        input.sourceAssetName,
        wavChunking,
        options.signal,
        (fraction) => {
          emit(0.72 + fraction * 0.26, "Encoding temporary transcription WAV chunks.");
        },
      );
      const firstChunk = chunks[0];
      if (!firstChunk) {
        throw new TranscriptionError("audio-extraction-failed", "No transcription audio chunks were created.");
      }
      const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.file.size, 0);

      emit(1, "Audio chunks are ready for transcription.", {
        uploadedBytes: totalBytes,
        totalBytes,
      });

      return {
        file: firstChunk.file,
        chunks,
        derived: true,
        mimeType: WAV_MIME_TYPE,
        sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
        channels: TRANSCRIPTION_WAV_CHANNELS,
      };
    }

    emit(0.72, "Encoding temporary transcription WAV.");

    const wavFile = await encodePcm16WavFile(speechAudio, input.sourceAssetName, options.signal, (fraction) => {
      emit(0.72 + fraction * 0.26, "Encoding temporary transcription WAV.");
    });
    const sourceDuration = sampleCountToSeconds(speechAudio.length, speechAudio.sampleRate);

    emit(1, "Audio is ready for transcription.", {
      uploadedBytes: wavFile.size,
      totalBytes: wavFile.size,
    });

    return {
      file: wavFile,
      chunks: [
        createPreparedUploadChunk({
          file: wavFile,
          sourceStart: 0,
          sourceEnd: sourceDuration,
          transcriptStart: 0,
          transcriptEnd: sourceDuration,
        }),
      ],
      derived: true,
      mimeType: WAV_MIME_TYPE,
      sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
      channels: TRANSCRIPTION_WAV_CHANNELS,
    };
  } catch (error) {
    if (error instanceof TranscriptionError) {
      throw error;
    }

    if (input.sourceKind === "video") {
      try {
        return await prepareStreamingVideoAudioUpload(input, options, emit, wavChunking);
      } catch (streamingError) {
        if (streamingError instanceof TranscriptionError) {
          throw streamingError;
        }

        throw createAudioExtractionFailedError(input, {
          originalError: error,
          streamingError,
        });
      }
    }

    throw createAudioExtractionFailedError(input, error);
  }
}

function shouldPreferStreamingVideoAudioExtraction(input: PrepareTranscriptionAudioUploadInput): boolean {
  if (input.sourceKind !== "video") {
    return false;
  }

  const sourceDuration = normalizeSourceDuration(input.sourceDuration);
  return (
    input.source.size >= STREAMING_VIDEO_AUDIO_EXTRACTION_MIN_BYTES ||
    (sourceDuration !== null && sourceDuration >= STREAMING_VIDEO_AUDIO_EXTRACTION_MIN_SECONDS)
  );
}

function createAudioExtractionFailedError(input: PrepareTranscriptionAudioUploadInput, originalError: unknown): TranscriptionError {
  return new TranscriptionError(
    "audio-extraction-failed",
    input.sourceKind === "video"
      ? "Could not extract audio from this video in the browser. The browser may not support its container or audio codec."
      : "Could not prepare this audio file for chunked transcription in the browser. The browser may not support its container or audio codec.",
    {
      originalError,
    },
  );
}

async function prepareStreamingVideoAudioUpload(
  input: PrepareTranscriptionAudioUploadInput,
  options: PrepareTranscriptionAudioUploadOptions,
  emit: AudioPreparationProgressEmitter,
  wavChunking: NormalizedWavChunkingOptions | null,
): Promise<PreparedTranscriptionAudioUpload> {
  emit(0.04, "Reading source video audio track.", {
    uploadedBytes: 0,
    totalBytes: input.source.size,
  });

  const speechPcm = await extractVideoAudioToSpeechPcm16(input, options.signal, (fraction) => {
    emit(0.04 + fraction * 0.66, "Extracting source video audio track.", {
      uploadedBytes: Math.round(input.source.size * fraction),
      totalBytes: input.source.size,
    });
  });

  if (speechPcm.length === 0) {
    throw new TranscriptionError("audio-extraction-failed", "No usable audio track was found in this media.");
  }

  if (wavChunking) {
    emit(0.72, "Encoding temporary transcription WAV chunks.");
    const chunks = await encodePcm16WavSampleChunks(
      speechPcm,
      input.sourceAssetName,
      wavChunking,
      options.signal,
      (fraction) => {
        emit(0.72 + fraction * 0.26, "Encoding temporary transcription WAV chunks.");
      },
    );
    const firstChunk = chunks[0];
    if (!firstChunk) {
      throw new TranscriptionError("audio-extraction-failed", "No transcription audio chunks were created.");
    }
    const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.file.size, 0);

    emit(1, "Audio chunks are ready for transcription.", {
      uploadedBytes: totalBytes,
      totalBytes,
    });

    return {
      file: firstChunk.file,
      chunks,
      derived: true,
      mimeType: WAV_MIME_TYPE,
      sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
      channels: TRANSCRIPTION_WAV_CHANNELS,
    };
  }

  emit(0.72, "Encoding temporary transcription WAV.");
  const wavFile = await encodePcm16WavSampleFile(speechPcm, input.sourceAssetName, options.signal, (fraction) => {
    emit(0.72 + fraction * 0.26, "Encoding temporary transcription WAV.");
  });
  const sourceDuration = sampleCountToSeconds(speechPcm.length, TRANSCRIPTION_WAV_SAMPLE_RATE);

  emit(1, "Audio is ready for transcription.", {
    uploadedBytes: wavFile.size,
    totalBytes: wavFile.size,
  });

  return {
    file: wavFile,
    chunks: [
      createPreparedUploadChunk({
        file: wavFile,
        sourceStart: 0,
        sourceEnd: sourceDuration,
        transcriptStart: 0,
        transcriptEnd: sourceDuration,
      }),
    ],
    derived: true,
    mimeType: WAV_MIME_TYPE,
    sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
    channels: TRANSCRIPTION_WAV_CHANNELS,
  };
}

async function extractVideoAudioToSpeechPcm16(
  input: PrepareTranscriptionAudioUploadInput,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<Pcm16Accumulator> {
  const mediabunny = await loadMediabunnyAudioExtractionModule();
  const mediaInput = new mediabunny.Input({
    source: new mediabunny.BlobSource(input.source, { maxCacheSize: 16 * 1024 * 1024 }),
    formats: mediabunny.ALL_FORMATS,
  });

  try {
    throwIfAudioPreparationCancelled(signal);
    if (!(await mediaInput.canRead())) {
      throw new TranscriptionError(
        "audio-extraction-failed",
        "This browser could not read the source video container for transcription audio extraction.",
      );
    }

    const audioTrack = await mediaInput.getPrimaryAudioTrack();
    if (!audioTrack) {
      throw new TranscriptionError("audio-extraction-failed", "No usable audio track was found in this video.");
    }

    await assertMediabunnyAudioTrackCanDecode(audioTrack);
    const duration =
      (await mediaInput.getDurationFromMetadata([audioTrack], { skipLiveWait: true })) ??
      normalizeSourceDuration(input.sourceDuration);
    const sink = new mediabunny.AudioSampleSink(audioTrack);
    const accumulator = new Pcm16Accumulator();
    const resampleState: StreamingResampleState = { nextOutputTime: 0 };
    let decodedUntil = 0;

    for await (const audioSample of sink.samples(undefined, undefined, { skipLiveWait: true })) {
      throwIfAudioPreparationCancelled(signal);
      try {
        appendAudioSampleToSpeechPcm16(audioSample, accumulator, resampleState);
        decodedUntil = Math.max(
          decodedUntil,
          audioSample.timestamp + audioSample.duration,
          resampleState.nextOutputTime,
        );
      } finally {
        audioSample.close();
      }
      if (duration !== null && duration > 0) {
        onProgress(clampProgress(decodedUntil / duration));
      }
      await yieldToBrowser(signal);
    }

    onProgress(1);
    return accumulator;
  } finally {
    mediaInput.dispose();
  }
}

async function loadMediabunnyAudioExtractionModule(): Promise<MediabunnyAudioExtractionModule> {
  return mediabunnyAudioExtraction;
}

async function assertMediabunnyAudioTrackCanDecode(audioTrack: InputAudioTrack): Promise<void> {
  const decoderConfig = await audioTrack.getDecoderConfig();
  if (!decoderConfig) {
    const codec = (await audioTrack.getCodecParameterString()) ?? (await audioTrack.getCodec()) ?? "unknown";
    throw new TranscriptionError(
      "audio-extraction-failed",
      `This browser can read the video, but the ${codec} audio track does not expose decoder settings.`,
    );
  }

  let canDecode: boolean;
  try {
    canDecode = await audioTrack.canDecode();
  } catch {
    canDecode = false;
  }

  if (!canDecode) {
    throw new TranscriptionError(
      "audio-extraction-failed",
      `This browser can read the video, but cannot decode the ${decoderConfig.codec} audio track for transcription.`,
    );
  }
}

interface StreamingResampleState {
  nextOutputTime: number;
}

function appendAudioSampleToSpeechPcm16(
  audioSample: AudioSample,
  accumulator: Pcm16Accumulator,
  state: StreamingResampleState,
): void {
  if (audioSample.numberOfChannels < 1 || audioSample.numberOfFrames < 1 || audioSample.sampleRate <= 0) {
    return;
  }

  const byteLength = audioSample.allocationSize({ planeIndex: 0, format: "f32" });
  const sampleData = new Float32Array(byteLength / Float32Array.BYTES_PER_ELEMENT);
  audioSample.copyTo(sampleData, { planeIndex: 0, format: "f32" });

  appendInterleavedAudioToSpeechPcm16(
    {
      data: sampleData,
      numberOfChannels: audioSample.numberOfChannels,
      numberOfFrames: audioSample.numberOfFrames,
      sampleRate: audioSample.sampleRate,
      timestamp: audioSample.timestamp,
      duration: audioSample.duration,
    },
    accumulator,
    state,
  );
}

function appendInterleavedAudioToSpeechPcm16(
  audio: {
    readonly data: Float32Array;
    readonly numberOfChannels: number;
    readonly numberOfFrames: number;
    readonly sampleRate: number;
    readonly timestamp: number;
    readonly duration: number;
  },
  accumulator: Pcm16Accumulator,
  state: StreamingResampleState,
): void {
  const startTime = Number.isFinite(audio.timestamp) ? audio.timestamp : state.nextOutputTime;
  const duration =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : audio.numberOfFrames / audio.sampleRate;
  const endTime = startTime + duration;
  if (!Number.isFinite(endTime) || endTime <= 0) {
    return;
  }

  while (state.nextOutputTime + RESAMPLE_TIME_EPSILON_SECONDS < Math.max(0, startTime)) {
    accumulator.appendFloatSample(0);
    state.nextOutputTime += 1 / TRANSCRIPTION_WAV_SAMPLE_RATE;
  }

  const outputEndTime = Math.max(0, endTime);
  while (state.nextOutputTime + RESAMPLE_TIME_EPSILON_SECONDS < outputEndTime) {
    const inputPosition = (state.nextOutputTime - startTime) * audio.sampleRate;
    if (inputPosition >= 0 && inputPosition < audio.numberOfFrames) {
      const leftIndex = Math.floor(inputPosition);
      const rightIndex = Math.min(audio.numberOfFrames - 1, leftIndex + 1);
      const fraction = inputPosition - leftIndex;
      const leftSample = readInterleavedMonoSample(audio.data, audio.numberOfChannels, leftIndex);
      const rightSample = readInterleavedMonoSample(audio.data, audio.numberOfChannels, rightIndex);
      accumulator.appendFloatSample(leftSample + (rightSample - leftSample) * fraction);
    }
    state.nextOutputTime += 1 / TRANSCRIPTION_WAV_SAMPLE_RATE;
  }
}

function readInterleavedMonoSample(data: Float32Array, channelCount: number, frameIndex: number): number {
  const frameOffset = frameIndex * channelCount;
  let sum = 0;
  for (let channelIndex = 0; channelIndex < channelCount; channelIndex += 1) {
    sum += data[frameOffset + channelIndex] ?? 0;
  }
  return sum / channelCount;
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
  return createWavFile(wavBuffer, fileName);
}

async function encodePcm16WavChunks(
  audioBuffer: AudioBuffer,
  sourceAssetName: string,
  chunking: NormalizedWavChunkingOptions,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<PreparedTranscriptionAudioUploadChunk[]> {
  const channelData = audioBuffer.getChannelData(0);
  const ranges = createWavChunkSampleRanges(audioBuffer.length, audioBuffer.sampleRate, chunking);
  const totalEncodeSamples = ranges.reduce(
    (sum, range) => sum + range.sourceEndSample - range.sourceStartSample,
    0,
  );
  let encodedSamples = 0;
  const chunks: PreparedTranscriptionAudioUploadChunk[] = [];

  for (let chunkIndex = 0; chunkIndex < ranges.length; chunkIndex += 1) {
    const range = ranges[chunkIndex];
    if (!range) {
      continue;
    }

    const sampleCount = range.sourceEndSample - range.sourceStartSample;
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
        const sourceIndex = range.sourceStartSample + index;
        const sample = Math.max(-1, Math.min(1, channelData[sourceIndex] ?? 0));
        const pcm = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        view.setInt16(WAV_HEADER_BYTES + index * PCM_BYTES_PER_SAMPLE, pcm, true);
      }

      encodedSamples += end - offset;
      onProgress(totalEncodeSamples === 0 ? 1 : encodedSamples / totalEncodeSamples);
      await yieldToBrowser(signal);
    }

    if (wavBuffer.byteLength > chunking.maxChunkBytes) {
      throw new TranscriptionError(
        "file-too-large",
        "A prepared transcription WAV chunk exceeds the configured upload byte limit.",
      );
    }

    chunks.push(
      createPreparedUploadChunk({
        file: createWavFile(
          wavBuffer,
          createDerivedChunkWavFileName(sourceAssetName, chunkIndex, ranges.length),
        ),
        sourceStart: sampleCountToSeconds(range.sourceStartSample, audioBuffer.sampleRate),
        sourceEnd: sampleCountToSeconds(range.sourceEndSample, audioBuffer.sampleRate),
        transcriptStart: sampleCountToSeconds(range.transcriptStartSample, audioBuffer.sampleRate),
        transcriptEnd: sampleCountToSeconds(range.transcriptEndSample, audioBuffer.sampleRate),
      }),
    );
  }

  return chunks;
}

async function encodePcm16WavSampleFile(
  samples: Pcm16Accumulator,
  sourceAssetName: string,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<File | Blob> {
  return createWavFile(
    await createPcm16WavSampleBuffer(samples, 0, samples.length, signal, onProgress),
    createDerivedWavFileName(sourceAssetName),
  );
}

async function encodePcm16WavSampleChunks(
  samples: Pcm16Accumulator,
  sourceAssetName: string,
  chunking: NormalizedWavChunkingOptions,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<PreparedTranscriptionAudioUploadChunk[]> {
  const ranges = createWavChunkSampleRanges(samples.length, TRANSCRIPTION_WAV_SAMPLE_RATE, chunking);
  const totalEncodeSamples = ranges.reduce(
    (sum, range) => sum + range.sourceEndSample - range.sourceStartSample,
    0,
  );
  let encodedSamples = 0;
  const chunks: PreparedTranscriptionAudioUploadChunk[] = [];

  for (let chunkIndex = 0; chunkIndex < ranges.length; chunkIndex += 1) {
    const range = ranges[chunkIndex];
    if (!range) {
      continue;
    }

    const sampleCount = range.sourceEndSample - range.sourceStartSample;
    const wavBuffer = await createPcm16WavSampleBuffer(
      samples,
      range.sourceStartSample,
      range.sourceEndSample,
      signal,
      (fraction) => {
        const currentEncodedSamples = encodedSamples + Math.round(sampleCount * fraction);
        onProgress(totalEncodeSamples === 0 ? 1 : currentEncodedSamples / totalEncodeSamples);
      },
    );
    encodedSamples += sampleCount;

    if (wavBuffer.byteLength > chunking.maxChunkBytes) {
      throw new TranscriptionError(
        "file-too-large",
        "A prepared transcription WAV chunk exceeds the configured upload byte limit.",
      );
    }

    chunks.push(
      createPreparedUploadChunk({
        file: createWavFile(
          wavBuffer,
          createDerivedChunkWavFileName(sourceAssetName, chunkIndex, ranges.length),
        ),
        sourceStart: sampleCountToSeconds(range.sourceStartSample, TRANSCRIPTION_WAV_SAMPLE_RATE),
        sourceEnd: sampleCountToSeconds(range.sourceEndSample, TRANSCRIPTION_WAV_SAMPLE_RATE),
        transcriptStart: sampleCountToSeconds(range.transcriptStartSample, TRANSCRIPTION_WAV_SAMPLE_RATE),
        transcriptEnd: sampleCountToSeconds(range.transcriptEndSample, TRANSCRIPTION_WAV_SAMPLE_RATE),
      }),
    );
  }

  return chunks;
}

async function createPcm16WavSampleBuffer(
  samples: Pcm16Accumulator,
  startSample: number,
  endSample: number,
  signal: AbortSignal | undefined,
  onProgress: (fraction: number) => void,
): Promise<ArrayBuffer> {
  const sampleCount = Math.max(0, endSample - startSample);
  const wavBuffer = new ArrayBuffer(WAV_HEADER_BYTES + sampleCount * PCM_BYTES_PER_SAMPLE);
  const view = new DataView(wavBuffer);

  writeWavHeader(view, {
    sampleRate: TRANSCRIPTION_WAV_SAMPLE_RATE,
    sampleCount,
    channels: TRANSCRIPTION_WAV_CHANNELS,
  });

  for (let offset = 0; offset < sampleCount; offset += ENCODE_CHUNK_SIZE) {
    throwIfAudioPreparationCancelled(signal);
    const end = Math.min(sampleCount, offset + ENCODE_CHUNK_SIZE);

    for (let index = offset; index < end; index += 1) {
      view.setInt16(WAV_HEADER_BYTES + index * PCM_BYTES_PER_SAMPLE, samples.sampleAt(startSample + index), true);
    }

    onProgress(sampleCount === 0 ? 1 : end / sampleCount);
    await yieldToBrowser(signal);
  }

  return wavBuffer;
}

class Pcm16Accumulator {
  private readonly chunks: Int16Array[] = [];
  private currentChunk = new Int16Array(PCM_ACCUMULATOR_CHUNK_SAMPLES);
  private currentChunkLength = 0;
  private totalLength = 0;

  get length(): number {
    return this.totalLength;
  }

  appendFloatSample(sample: number): void {
    if (this.currentChunkLength >= this.currentChunk.length) {
      this.flushCurrentChunk();
    }

    this.currentChunk[this.currentChunkLength] = floatSampleToPcm16(sample);
    this.currentChunkLength += 1;
    this.totalLength += 1;
  }

  sampleAt(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.totalLength) {
      return 0;
    }

    const chunkIndex = Math.floor(index / PCM_ACCUMULATOR_CHUNK_SAMPLES);
    const chunkOffset = index % PCM_ACCUMULATOR_CHUNK_SAMPLES;
    const storedChunk = this.chunks[chunkIndex];
    if (storedChunk) {
      return storedChunk[chunkOffset] ?? 0;
    }

    const currentOffset = index - this.chunks.length * PCM_ACCUMULATOR_CHUNK_SAMPLES;
    return this.currentChunk[currentOffset] ?? 0;
  }

  toInt16Array(): Int16Array {
    this.flushCurrentChunk();
    const result = new Int16Array(this.totalLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }

  private flushCurrentChunk(): void {
    if (this.currentChunkLength === 0) {
      return;
    }

    this.chunks.push(this.currentChunk.slice(0, this.currentChunkLength));
    this.currentChunk = new Int16Array(PCM_ACCUMULATOR_CHUNK_SAMPLES);
    this.currentChunkLength = 0;
  }
}

function floatSampleToPcm16(value: number): number {
  const sample = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
  return Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
}

function createWavChunkSampleRanges(
  sampleCount: number,
  sampleRate: number,
  chunking: NormalizedWavChunkingOptions,
): readonly WavChunkSampleRange[] {
  const maxSamplesPerChunk = getMaxPcmSamplesForWavBytes(chunking.maxChunkBytes);
  const overlapSamples = Math.floor(chunking.overlapSeconds * sampleRate);

  if (sampleCount <= maxSamplesPerChunk) {
    return [
      {
        sourceStartSample: 0,
        sourceEndSample: sampleCount,
        transcriptStartSample: 0,
        transcriptEndSample: sampleCount,
      },
    ];
  }

  if (overlapSamples * 2 >= maxSamplesPerChunk) {
    throw new TranscriptionError(
      "file-too-large",
      "The transcription WAV chunk overlap is too large for the configured upload byte limit.",
    );
  }

  const transcriptSamplesPerChunk = maxSamplesPerChunk - overlapSamples * 2;
  const ranges: WavChunkSampleRange[] = [];

  for (let transcriptStartSample = 0; transcriptStartSample < sampleCount; ) {
    const transcriptEndSample = Math.min(sampleCount, transcriptStartSample + transcriptSamplesPerChunk);
    const sourceStartSample = Math.max(0, transcriptStartSample - overlapSamples);
    const sourceEndSample = Math.min(sampleCount, transcriptEndSample + overlapSamples);

    ranges.push({
      sourceStartSample,
      sourceEndSample,
      transcriptStartSample,
      transcriptEndSample,
    });

    transcriptStartSample = transcriptEndSample;
  }

  return ranges;
}

function getMaxPcmSamplesForWavBytes(maxChunkBytes: number): number {
  return Math.floor((maxChunkBytes - WAV_HEADER_BYTES) / PCM_BYTES_PER_SAMPLE);
}

function createWavFile(wavBuffer: ArrayBuffer, fileName: string): File | Blob {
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

function normalizeWavChunkingOptions(
  options: PrepareTranscriptionAudioUploadChunkingOptions | undefined,
): NormalizedWavChunkingOptions | null {
  if (!options) {
    return null;
  }

  if (!Number.isFinite(options.maxChunkBytes)) {
    throw new TranscriptionError("file-too-large", "The transcription WAV chunk byte limit must be a finite number.");
  }

  const maxChunkBytes = Math.floor(options.maxChunkBytes);
  if (maxChunkBytes < WAV_HEADER_BYTES + PCM_BYTES_PER_SAMPLE) {
    throw new TranscriptionError(
      "file-too-large",
      "The transcription WAV chunk byte limit is too small to hold WAV audio.",
    );
  }

  const overlapSeconds = options.overlapSeconds ?? 0;
  if (!Number.isFinite(overlapSeconds) || overlapSeconds < 0) {
    throw new TranscriptionError(
      "audio-extraction-failed",
      "The transcription WAV chunk overlap must be a non-negative finite number of seconds.",
    );
  }

  return {
    maxChunkBytes,
    overlapSeconds,
  };
}

function requireKnownSourceDuration(input: PrepareTranscriptionAudioUploadInput): number {
  const sourceDuration = normalizeSourceDuration(input.sourceDuration);
  if (sourceDuration === null) {
    throw new TranscriptionError(
      "audio-extraction-failed",
      "Audio source duration is required to describe an unmodified audio upload chunk.",
    );
  }

  return sourceDuration;
}

function normalizeSourceDuration(sourceDuration: number | undefined): number | null {
  if (sourceDuration === undefined || !Number.isFinite(sourceDuration) || sourceDuration < 0) {
    return null;
  }

  return sourceDuration;
}

function createPreparedUploadChunk(
  chunk: PreparedTranscriptionAudioUploadChunk,
): PreparedTranscriptionAudioUploadChunk {
  const sourceStart = normalizeTimelineSecond(chunk.sourceStart);
  const transcriptStart = normalizeTimelineSecond(chunk.transcriptStart);

  return {
    file: chunk.file,
    sourceStart,
    sourceEnd: Math.max(sourceStart, normalizeTimelineSecond(chunk.sourceEnd)),
    transcriptStart,
    transcriptEnd: Math.max(transcriptStart, normalizeTimelineSecond(chunk.transcriptEnd)),
  };
}

function sampleCountToSeconds(sampleCount: number, sampleRate: number): number {
  return sampleCount / sampleRate;
}

function normalizeTimelineSecond(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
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

function createDerivedChunkWavFileName(sourceAssetName: string, chunkIndex: number, chunkCount: number): string {
  if (chunkCount <= 1) {
    return createDerivedWavFileName(sourceAssetName);
  }

  const fileName = createDerivedWavFileName(sourceAssetName);
  const chunkNumber = String(chunkIndex + 1).padStart(String(chunkCount).length, "0");
  return fileName.replace(/\.wav$/, `.chunk-${chunkNumber}-of-${chunkCount}.wav`);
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
