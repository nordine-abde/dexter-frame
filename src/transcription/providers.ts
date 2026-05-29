import {
  createTranscriptSegmentId,
  createTranscriptSourceChunkId,
  createTranscriptStableId,
  createTranscriptWordId,
  millisecondsToTranscriptSeconds,
  normalizeTranscriptDocument,
  normalizeTranscriptText,
  normalizeTranscriptTimeRange,
  normalizeTranscriptWordText,
  type NormalizedTranscriptTimeRange,
} from "./normalization";
import {
  TranscriptionError,
  type TranscriptDocument,
  type TranscriptSegment,
  type TranscriptSourceChunk,
  type TranscriptWarning,
  type TranscriptWord,
  type TranscriptionErrorCode,
  type TranscriptionJobPhase,
  type TranscriptionProgress,
  type TranscriptionProvider,
  type TranscriptionProviderId,
  type TranscriptionProviderOptions,
  type TranscriptionRequest,
} from "./types";

const OPENAI_WHISPER_MODEL_ID = "whisper-1";
const OPENAI_TRANSCRIPTIONS_ENDPOINT = "https://api.openai.com/v1/audio/transcriptions";

const ASSEMBLYAI_BASE_URL = "https://api.assemblyai.com";
const ASSEMBLYAI_UPLOAD_ENDPOINT = `${ASSEMBLYAI_BASE_URL}/v2/upload`;
const ASSEMBLYAI_TRANSCRIPT_ENDPOINT = `${ASSEMBLYAI_BASE_URL}/v2/transcript`;
const ASSEMBLYAI_SPEECH_MODELS = ["universal-3-pro", "universal-2"] as const;
const ASSEMBLYAI_MODEL_ID = ASSEMBLYAI_SPEECH_MODELS.join("+");
const ASSEMBLYAI_POLL_INTERVAL_MS = 3_000;

export const openAIWhisperTranscriptionProvider: TranscriptionProvider = {
  capabilities: {
    id: "openai-whisper",
    label: "OpenAI Whisper",
    kind: "remote",
    requiresApiKey: true,
    audioLeavesBrowser: true,
    supportsWordTimestamps: true,
    supportsSegmentTimestamps: true,
    supportsSpeakerDiarization: false,
    supportsLanguageDetection: false,
    supportsLanguageHint: true,
    supportsPrompt: true,
    supportsAsyncJobs: false,
    supportsCancellation: true,
  },
  transcribe: transcribeWithOpenAIWhisper,
};

export const assemblyAITranscriptionProvider: TranscriptionProvider = {
  capabilities: {
    id: "assemblyai",
    label: "AssemblyAI",
    kind: "remote",
    requiresApiKey: true,
    audioLeavesBrowser: true,
    supportsWordTimestamps: true,
    supportsSegmentTimestamps: true,
    supportsSpeakerDiarization: true,
    supportsLanguageDetection: true,
    supportsLanguageHint: true,
    supportsPrompt: false,
    supportsAsyncJobs: true,
    supportsCancellation: false,
  },
  transcribe: transcribeWithAssemblyAI,
};

export const transcriptionProviders = {
  "openai-whisper": openAIWhisperTranscriptionProvider,
  assemblyai: assemblyAITranscriptionProvider,
} as const satisfies Record<TranscriptionProviderId, TranscriptionProvider>;

export type TranscriptionProviderRegistry = typeof transcriptionProviders;

export const transcriptionProviderIds = Object.keys(transcriptionProviders) as readonly TranscriptionProviderId[];

export function getTranscriptionProvider(providerId: TranscriptionProviderId): TranscriptionProvider {
  return transcriptionProviders[providerId];
}

async function transcribeWithOpenAIWhisper(
  request: TranscriptionRequest,
  options: TranscriptionProviderOptions = {},
): Promise<TranscriptDocument> {
  const providerId = "openai-whisper";
  const emit = createProgressEmitter(request, options);

  try {
    emit("validating", 0, "Validating OpenAI Whisper transcription request.");
    throwIfCancelled(options.signal, providerId);
    assertApiKey(request.apiKey, providerId, "OpenAI Whisper");

    const formData = new FormData();
    formData.append("file", request.file, getUploadFileName(request.file, request.sourceAssetName));
    formData.append("model", OPENAI_WHISPER_MODEL_ID);
    formData.append("response_format", "verbose_json");
    formData.append("timestamp_granularities[]", "word");
    formData.append("timestamp_granularities[]", "segment");

    const language = optionalTrimmedText(request.language);
    if (language) {
      formData.append("language", language);
    }

    const prompt = optionalTrimmedText(request.prompt);
    if (prompt) {
      formData.append("prompt", prompt);
    }

    emit("uploading", 0.15, "Uploading audio to OpenAI.", {
      uploadedBytes: 0,
      totalBytes: request.file.size,
    });

    const response = await fetchJson(OPENAI_TRANSCRIPTIONS_ENDPOINT, {
      providerId,
      providerLabel: "OpenAI Whisper",
      endpointLabel: "OpenAI transcription",
      init: {
        method: "POST",
        headers: {
          Authorization: `Bearer ${request.apiKey}`,
        },
        body: formData,
        signal: options.signal,
      },
    });

    throwIfCancelled(options.signal, providerId);
    emit("transcribing", 0.75, "OpenAI transcription response received.", {
      uploadedBytes: request.file.size,
      totalBytes: request.file.size,
    });

    const parsedResponse = parseOpenAIWhisperResponse(response);

    emit("normalizing", 0.9, "Normalizing OpenAI transcript.");
    const document = buildOpenAIWhisperTranscriptDocument(request, parsedResponse);

    emit("completed", 1, "OpenAI transcription completed.");
    return document;
  } catch (error) {
    const transcriptionError = normalizeCaughtError(error, providerId);
    emit(transcriptionError.code === "cancelled" ? "cancelled" : "failed", 1, transcriptionError.message, {
      providerJobId: transcriptionError.providerJobId,
    });
    throw transcriptionError;
  }
}

async function transcribeWithAssemblyAI(
  request: TranscriptionRequest,
  options: TranscriptionProviderOptions = {},
): Promise<TranscriptDocument> {
  const providerId = "assemblyai";
  const emit = createProgressEmitter(request, options);

  try {
    emit("validating", 0, "Validating AssemblyAI transcription request.");
    throwIfCancelled(options.signal, providerId);
    assertApiKey(request.apiKey, providerId, "AssemblyAI");

    emit("uploading", 0.1, "Uploading audio to AssemblyAI.", {
      uploadedBytes: 0,
      totalBytes: request.file.size,
    });

    const uploadResponse = await fetchJson(ASSEMBLYAI_UPLOAD_ENDPOINT, {
      providerId,
      providerLabel: "AssemblyAI",
      endpointLabel: "AssemblyAI upload",
      init: {
        method: "POST",
        headers: {
          Authorization: request.apiKey,
          "Content-Type": "application/octet-stream",
        },
        body: request.file,
        signal: options.signal,
      },
    });
    const uploadUrl = parseAssemblyAIUploadResponse(uploadResponse);

    emit("queued", 0.3, "Creating AssemblyAI transcription job.", {
      uploadedBytes: request.file.size,
      totalBytes: request.file.size,
    });

    const transcriptRequest = createAssemblyAITranscriptRequest(request, uploadUrl);
    const createJobResponse = await fetchJson(ASSEMBLYAI_TRANSCRIPT_ENDPOINT, {
      providerId,
      providerLabel: "AssemblyAI",
      endpointLabel: "AssemblyAI transcript create",
      init: {
        method: "POST",
        headers: {
          Authorization: request.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(transcriptRequest),
        signal: options.signal,
      },
    });

    const createdJob = parseAssemblyAITranscriptResponse(createJobResponse, { allowIncomplete: true });
    const providerJobId = createdJob.id;
    emit("queued", 0.4, "AssemblyAI transcription job queued.", { providerJobId });

    const completedJob = await pollAssemblyAITranscript(request, options, emit, providerJobId);

    emit("normalizing", 0.95, "Normalizing AssemblyAI transcript.", { providerJobId });
    const document = buildAssemblyAITranscriptDocument(request, completedJob);

    emit("completed", 1, "AssemblyAI transcription completed.", { providerJobId });
    return document;
  } catch (error) {
    const transcriptionError = normalizeCaughtError(error, providerId);
    emit(transcriptionError.code === "cancelled" ? "cancelled" : "failed", 1, transcriptionError.message, {
      providerJobId: transcriptionError.providerJobId,
    });
    throw transcriptionError;
  }
}

async function pollAssemblyAITranscript(
  request: TranscriptionRequest,
  options: TranscriptionProviderOptions,
  emit: ProgressEmitter,
  providerJobId: string,
): Promise<ParsedAssemblyAITranscript> {
  let pollCount = 0;

  while (true) {
    throwIfCancelled(options.signal, "assemblyai", providerJobId);

    const response = await fetchJson(`${ASSEMBLYAI_TRANSCRIPT_ENDPOINT}/${encodeURIComponent(providerJobId)}`, {
      providerId: "assemblyai",
      providerLabel: "AssemblyAI",
      endpointLabel: "AssemblyAI transcript poll",
      providerJobId,
      init: {
        method: "GET",
        headers: {
          Authorization: request.apiKey,
        },
        signal: options.signal,
      },
    });
    const parsedResponse = parseAssemblyAITranscriptResponse(response, { allowIncomplete: true });
    const progress = Math.min(0.9, 0.45 + pollCount * 0.03);

    if (parsedResponse.status === "completed") {
      return parseAssemblyAITranscriptResponse(response, { allowIncomplete: false });
    }

    if (parsedResponse.status === "error") {
      throw new TranscriptionError(
        "provider-job-failed",
        parsedResponse.error || "AssemblyAI transcription job failed.",
        {
          providerId: "assemblyai",
          providerJobId,
          technicalDetails: {
            status: parsedResponse.status,
          },
        },
      );
    }

    emit(parsedResponse.status === "processing" ? "transcribing" : "polling", progress, "Waiting for AssemblyAI.", {
      providerJobId,
    });

    pollCount += 1;
    await abortableDelay(ASSEMBLYAI_POLL_INTERVAL_MS, options.signal, "assemblyai", providerJobId);
  }
}

function buildOpenAIWhisperTranscriptDocument(
  request: TranscriptionRequest,
  response: ParsedOpenAIWhisperResponse,
): TranscriptDocument {
  const text = response.text || joinText(response.segments.map((segment) => segment.text)) || joinText(response.words.map((word) => word.text));
  const wordDrafts = response.words.map((word) => {
    const range = normalizeTranscriptTimeRange(word.start, word.end);

    return {
      start: range.start,
      end: range.end,
      text: word.text,
    } satisfies TranscriptWordDraft;
  });
  const segmentDrafts = response.segments.map((segment) => {
    const range = normalizeTranscriptTimeRange(segment.start, segment.end);

    return {
      start: range.start,
      end: range.end,
      text: segment.text,
    } satisfies TranscriptSegmentDraft;
  });

  return buildTranscriptDocument({
    request,
    providerId: "openai-whisper",
    modelId: OPENAI_WHISPER_MODEL_ID,
    text,
    language: request.language,
    detectedLanguage: response.language,
    providerDuration: response.duration,
    segmentDrafts,
    wordDrafts,
  });
}

function buildAssemblyAITranscriptDocument(
  request: TranscriptionRequest,
  response: ParsedAssemblyAITranscript,
): TranscriptDocument {
  const segmentDrafts = response.utterances.map((utterance) => ({
    start: millisecondsToTranscriptSeconds(utterance.start),
    end: millisecondsToTranscriptSeconds(utterance.end),
    text: utterance.text,
    speakerLabel: utterance.speaker,
    confidence: utterance.confidence,
  } satisfies TranscriptSegmentDraft));
  const utteranceWordDrafts = response.utterances.flatMap((utterance, utteranceIndex) =>
    utterance.words.map((word) => ({
      start: millisecondsToTranscriptSeconds(word.start),
      end: millisecondsToTranscriptSeconds(word.end),
      text: word.text,
      speakerLabel: word.speaker ?? utterance.speaker,
      confidence: word.confidence,
      segmentIndex: utteranceIndex,
    } satisfies TranscriptWordDraft)),
  );
  const topLevelWordDrafts = response.words.map((word) => {
    const start = millisecondsToTranscriptSeconds(word.start);
    const end = millisecondsToTranscriptSeconds(word.end);
    const segmentIndex = findDraftSegmentIndex({ start, end }, segmentDrafts);

    return {
      start,
      end,
      text: word.text,
      speakerLabel: word.speaker ?? (segmentIndex === undefined ? undefined : segmentDrafts[segmentIndex]?.speakerLabel),
      confidence: word.confidence,
      ...(segmentIndex === undefined ? {} : { segmentIndex }),
    } satisfies TranscriptWordDraft;
  });

  return buildTranscriptDocument({
    request,
    providerId: "assemblyai",
    modelId: response.speechModel ?? ASSEMBLYAI_MODEL_ID,
    text: response.text || joinText(response.utterances.map((utterance) => utterance.text)),
    language: request.language,
    detectedLanguage: response.languageCode,
    providerJobId: response.id,
    providerDuration: response.audioDuration,
    segmentDrafts,
    wordDrafts: topLevelWordDrafts.length > 0 ? topLevelWordDrafts : utteranceWordDrafts,
  });
}

function buildTranscriptDocument(input: TranscriptDocumentBuildInput): TranscriptDocument {
  const text = normalizeTranscriptText(input.text);
  const maxDraftEnd = maxRangeEnd(input.segmentDrafts, input.wordDrafts);
  const sourceDuration = resolveSourceDuration(input.request.sourceDuration, input.providerDuration, maxDraftEnd);
  const effectiveSegmentDrafts = input.segmentDrafts.length > 0
    ? input.segmentDrafts
    : createFallbackSegmentDrafts(input.wordDrafts, text, sourceDuration);
  const documentId = createTranscriptStableId("transcript", [
    input.request.sourceAssetId,
    input.request.sourceAssetName,
    input.providerId,
    input.modelId,
    input.language,
    input.detectedLanguage,
    text,
  ]);
  const speakerIdByLabel = createSpeakerIdMap(documentId, effectiveSegmentDrafts, input.wordDrafts);
  const speakers = [...speakerIdByLabel.entries()].map(([label, id]) => ({ id, label }));
  const segmentMetas = effectiveSegmentDrafts.map((segment, index) => {
    const range = normalizeTranscriptTimeRange(segment.start, segment.end, { sourceDuration });
    const normalizedText = normalizeTranscriptText(segment.text);

    return {
      id: createTranscriptSegmentId(documentId, index, range.start, range.end, normalizedText),
      range,
      text: normalizedText,
      speakerId: getSpeakerId(speakerIdByLabel, segment.speakerLabel),
      confidence: segment.confidence,
    };
  });
  const segmentWordIds = segmentMetas.map(() => [] as string[]);
  const segmentWordTexts = segmentMetas.map(() => [] as string[]);
  const words = input.wordDrafts.map((word, index) => {
    const range = normalizeTranscriptTimeRange(word.start, word.end, { sourceDuration });
    const normalizedText = normalizeTranscriptText(word.text);
    const segmentIndex = resolveWordSegmentIndex(word, range, segmentMetas);
    const segmentId = segmentIndex === undefined ? undefined : segmentMetas[segmentIndex]?.id;
    const id = createTranscriptWordId(documentId, index, range.start, range.end, normalizedText);

    if (segmentIndex !== undefined) {
      segmentWordIds[segmentIndex]?.push(id);
      segmentWordTexts[segmentIndex]?.push(normalizedText);
    }

    return {
      id,
      ...(segmentId === undefined ? {} : { segmentId }),
      start: range.start,
      end: range.end,
      text: normalizedText,
      normalizedText: normalizeTranscriptWordText(normalizedText),
      speakerId: getSpeakerId(speakerIdByLabel, word.speakerLabel),
      confidence: word.confidence,
    } satisfies TranscriptWord;
  });
  const segments = segmentMetas.map((segment, index) => ({
    id: segment.id,
    start: segment.range.start,
    end: segment.range.end,
    text: segment.text || joinText(segmentWordTexts[index] ?? []),
    ...(segment.speakerId === undefined ? {} : { speakerId: segment.speakerId }),
    ...(segment.confidence === undefined ? {} : { confidence: segment.confidence }),
    wordIds: segmentWordIds[index] ?? [],
  } satisfies TranscriptSegment));
  const sourceChunks = [
    createSourceChunk(documentId, sourceDuration, input.providerJobId),
  ];

  return normalizeTranscriptDocument({
    id: documentId,
    sourceAssetId: input.request.sourceAssetId,
    sourceAssetName: input.request.sourceAssetName,
    sourceDuration,
    providerId: input.providerId,
    modelId: input.modelId,
    ...(optionalTrimmedText(input.language) === undefined ? {} : { language: optionalTrimmedText(input.language) }),
    ...(optionalTrimmedText(input.detectedLanguage) === undefined ? {} : { detectedLanguage: optionalTrimmedText(input.detectedLanguage) }),
    createdAt: new Date().toISOString(),
    status: "completed",
    text,
    segments,
    words,
    speakers,
    warnings: input.warnings ?? [],
    sourceChunks,
  });
}

function createSourceChunk(
  documentId: string,
  sourceDuration: number,
  providerJobId: string | undefined,
): TranscriptSourceChunk {
  return {
    id: createTranscriptSourceChunkId(documentId, 0, 0, sourceDuration, providerJobId),
    sourceStart: 0,
    sourceEnd: sourceDuration,
    ...(providerJobId === undefined ? {} : { providerJobId }),
  };
}

function createFallbackSegmentDrafts(
  words: readonly TranscriptWordDraft[],
  text: string,
  sourceDuration: number,
): readonly TranscriptSegmentDraft[] {
  if (words.length === 0) {
    return text ? [{ start: 0, end: sourceDuration, text }] : [];
  }

  return [{
    start: words[0]?.start ?? 0,
    end: words[words.length - 1]?.end ?? sourceDuration,
    text: text || joinText(words.map((word) => word.text)),
  }];
}

function createSpeakerIdMap(
  documentId: string,
  segments: readonly TranscriptSegmentDraft[],
  words: readonly TranscriptWordDraft[],
): Map<string, string> {
  const labels = new Set<string>();

  for (const segment of segments) {
    const label = normalizeSpeakerLabel(segment.speakerLabel);
    if (label) {
      labels.add(label);
    }
  }

  for (const word of words) {
    const label = normalizeSpeakerLabel(word.speakerLabel);
    if (label) {
      labels.add(label);
    }
  }

  return new Map([...labels].map((label) => [label, createTranscriptStableId("speaker", [documentId, label])]));
}

function getSpeakerId(speakerIdByLabel: Map<string, string>, speakerLabel: string | undefined): string | undefined {
  const label = normalizeSpeakerLabel(speakerLabel);
  return label === undefined ? undefined : speakerIdByLabel.get(label);
}

function normalizeSpeakerLabel(value: string | undefined): string | undefined {
  const label = optionalTrimmedText(value);
  if (!label) {
    return undefined;
  }

  const normalized = normalizeTranscriptText(label);
  return /^speaker\b/i.test(normalized) ? normalized : `Speaker ${normalized}`;
}

function resolveWordSegmentIndex(
  word: TranscriptWordDraft,
  range: NormalizedTranscriptTimeRange,
  segments: readonly { readonly range: NormalizedTranscriptTimeRange }[],
): number | undefined {
  if (word.segmentIndex !== undefined && segments[word.segmentIndex] !== undefined) {
    return word.segmentIndex;
  }

  return findDraftSegmentIndex(range, segments.map((segment) => ({
    start: segment.range.start,
    end: segment.range.end,
    text: "",
  })));
}

function findDraftSegmentIndex(
  range: Pick<NormalizedTranscriptTimeRange, "start" | "end">,
  segments: readonly Pick<TranscriptSegmentDraft, "start" | "end">[],
): number | undefined {
  if (segments.length === 0) {
    return undefined;
  }

  const center = (range.start + range.end) / 2;
  const containingIndex = segments.findIndex((segment) => center >= segment.start - 0.001 && center <= segment.end + 0.001);
  if (containingIndex !== -1) {
    return containingIndex;
  }

  let bestIndex: number | undefined;
  let bestOverlap = 0;

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === undefined) {
      continue;
    }

    const overlap = Math.max(0, Math.min(range.end, segment.end) - Math.max(range.start, segment.start));
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIndex = index;
    }
  }

  return bestIndex;
}

function maxRangeEnd(
  segments: readonly TranscriptSegmentDraft[],
  words: readonly TranscriptWordDraft[],
): number | undefined {
  const ends = [...segments.map((segment) => segment.end), ...words.map((word) => word.end)]
    .filter((value) => Number.isFinite(value));

  return ends.length === 0 ? undefined : Math.max(...ends);
}

function resolveSourceDuration(
  requestDuration: number,
  providerDuration: number | undefined,
  maxDraftEnd: number | undefined,
): number {
  if (Number.isFinite(requestDuration) && requestDuration > 0) {
    return requestDuration;
  }

  if (providerDuration !== undefined && Number.isFinite(providerDuration) && providerDuration > 0) {
    return providerDuration;
  }

  if (maxDraftEnd !== undefined && Number.isFinite(maxDraftEnd) && maxDraftEnd > 0) {
    return maxDraftEnd;
  }

  return 0;
}

function createAssemblyAITranscriptRequest(
  request: TranscriptionRequest,
  uploadUrl: string,
): AssemblyAITranscriptRequestBody {
  const language = optionalTrimmedText(request.language);
  const expectedSpeakers = normalizeExpectedSpeakers(request.expectedSpeakers);
  const speakerLabels = request.speakerDiarization === true || expectedSpeakers !== undefined;

  return {
    audio_url: uploadUrl,
    speech_models: [...ASSEMBLYAI_SPEECH_MODELS],
    ...(language === undefined ? { language_detection: true } : { language_code: language }),
    ...(speakerLabels ? { speaker_labels: true } : {}),
    ...(expectedSpeakers === undefined ? {} : { speakers_expected: expectedSpeakers }),
  };
}

function normalizeExpectedSpeakers(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isFinite(value) || value < 1) {
    throw new TranscriptionError("provider-job-failed", "Expected speakers must be a positive number.", {
      providerId: "assemblyai",
    });
  }

  return Math.trunc(value);
}

function parseOpenAIWhisperResponse(value: unknown): ParsedOpenAIWhisperResponse {
  const record = expectRecord(value, "OpenAI Whisper response");
  const text = readOptionalString(record, "text") ?? "";
  const language = readOptionalString(record, "language");
  const duration = readOptionalNumber(record, "duration");
  const segments = readOptionalArray(record, "segments").map(parseOpenAISegment);
  const words = readOptionalArray(record, "words").map(parseOpenAIWord);

  if (!text && segments.length === 0 && words.length === 0) {
    throw new TranscriptionError("normalization-failed", "OpenAI Whisper response did not include transcript text.");
  }

  return {
    text,
    ...(language === undefined ? {} : { language }),
    ...(duration === undefined ? {} : { duration }),
    segments,
    words,
  };
}

function parseOpenAISegment(value: unknown, index: number): ParsedTimedText {
  const record = expectRecord(value, `OpenAI segment ${index}`);

  return {
    start: readRequiredNumber(record, "start", `OpenAI segment ${index}`),
    end: readRequiredNumber(record, "end", `OpenAI segment ${index}`),
    text: readOptionalString(record, "text") ?? "",
  };
}

function parseOpenAIWord(value: unknown, index: number): ParsedTimedText {
  const record = expectRecord(value, `OpenAI word ${index}`);

  return {
    start: readRequiredNumber(record, "start", `OpenAI word ${index}`),
    end: readRequiredNumber(record, "end", `OpenAI word ${index}`),
    text: readOptionalString(record, "word") ?? readOptionalString(record, "text") ?? "",
  };
}

function parseAssemblyAIUploadResponse(value: unknown): string {
  const record = expectRecord(value, "AssemblyAI upload response");
  const uploadUrl = readOptionalString(record, "upload_url");

  if (!uploadUrl) {
    throw new TranscriptionError("normalization-failed", "AssemblyAI upload response did not include an upload URL.", {
      providerId: "assemblyai",
    });
  }

  return uploadUrl;
}

function parseAssemblyAITranscriptResponse(
  value: unknown,
  options: { readonly allowIncomplete: boolean },
): ParsedAssemblyAITranscript {
  const record = expectRecord(value, "AssemblyAI transcript response");
  const id = readOptionalString(record, "id");
  const status = readOptionalString(record, "status");

  if (!id) {
    throw new TranscriptionError("normalization-failed", "AssemblyAI transcript response did not include a job id.", {
      providerId: "assemblyai",
    });
  }

  if (!isAssemblyAIStatus(status)) {
    throw new TranscriptionError("normalization-failed", "AssemblyAI transcript response included an unsupported status.", {
      providerId: "assemblyai",
      providerJobId: id,
      technicalDetails: {
        status,
      },
    });
  }

  const text = readOptionalString(record, "text") ?? "";
  const words = readOptionalArray(record, "words").map(parseAssemblyAIWord);
  const utterances = readOptionalArray(record, "utterances").map(parseAssemblyAIUtterance);

  if (!options.allowIncomplete && status === "completed" && !text && words.length === 0 && utterances.length === 0) {
    throw new TranscriptionError("normalization-failed", "AssemblyAI completed transcript did not include transcript text.", {
      providerId: "assemblyai",
      providerJobId: id,
    });
  }

  return {
    id,
    status,
    text,
    error: readOptionalString(record, "error"),
    languageCode: readOptionalString(record, "language_code"),
    audioDuration: readOptionalNumber(record, "audio_duration"),
    speechModel: readOptionalString(record, "speech_model"),
    words,
    utterances,
  };
}

function parseAssemblyAIUtterance(value: unknown, index: number): ParsedAssemblyAIUtterance {
  const record = expectRecord(value, `AssemblyAI utterance ${index}`);

  return {
    start: readRequiredNumber(record, "start", `AssemblyAI utterance ${index}`),
    end: readRequiredNumber(record, "end", `AssemblyAI utterance ${index}`),
    text: readOptionalString(record, "text") ?? "",
    speaker: readOptionalSpeaker(record, "speaker"),
    confidence: readOptionalConfidence(record, "confidence"),
    words: readOptionalArray(record, "words").map(parseAssemblyAIWord),
  };
}

function parseAssemblyAIWord(value: unknown, index: number): ParsedAssemblyAIWord {
  const record = expectRecord(value, `AssemblyAI word ${index}`);

  return {
    start: readRequiredNumber(record, "start", `AssemblyAI word ${index}`),
    end: readRequiredNumber(record, "end", `AssemblyAI word ${index}`),
    text: readOptionalString(record, "text") ?? "",
    speaker: readOptionalSpeaker(record, "speaker"),
    confidence: readOptionalConfidence(record, "confidence"),
  };
}

function isAssemblyAIStatus(value: string | undefined): value is AssemblyAITranscriptStatus {
  return value === "queued" || value === "processing" || value === "completed" || value === "error";
}

async function fetchJson(
  url: string,
  options: FetchJsonOptions,
): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(url, options.init);
  } catch (error) {
    throw mapNetworkError(error, options.providerId, options.providerLabel, options.providerJobId);
  }

  if (!response.ok) {
    throw await createHttpTranscriptionError(response, options);
  }

  try {
    return await response.json() as unknown;
  } catch (error) {
    throw new TranscriptionError("provider-job-failed", `${options.providerLabel} returned invalid JSON.`, {
      providerId: options.providerId,
      providerJobId: options.providerJobId,
      originalError: error,
      technicalDetails: {
        endpoint: options.endpointLabel,
      },
    });
  }
}

async function createHttpTranscriptionError(
  response: Response,
  options: FetchJsonOptions,
): Promise<TranscriptionError> {
  const providerMessage = await readProviderErrorMessage(response);
  const code = mapHttpStatusToErrorCode(response.status);
  const baseMessage = httpErrorMessage(code, response.status, options.providerLabel);

  return new TranscriptionError(code, providerMessage ? `${baseMessage} ${providerMessage}` : baseMessage, {
    providerId: options.providerId,
    providerJobId: options.providerJobId,
    technicalDetails: {
      endpoint: options.endpointLabel,
      status: response.status,
      statusText: response.statusText,
      providerMessage,
    },
  });
}

async function readProviderErrorMessage(response: Response): Promise<string | undefined> {
  const contentType = response.headers.get("content-type") ?? "";
  const body = await response.text().catch(() => "");

  if (!body) {
    return undefined;
  }

  if (contentType.includes("json")) {
    try {
      return sanitizeProviderMessage(extractProviderErrorMessage(JSON.parse(body) as unknown));
    } catch {
      return undefined;
    }
  }

  return sanitizeProviderMessage(body);
}

function extractProviderErrorMessage(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const error = value["error"];
  if (typeof error === "string") {
    return error;
  }

  if (isRecord(error)) {
    const message = error["message"];
    if (typeof message === "string") {
      return message;
    }
  }

  const message = value["message"];
  if (typeof message === "string") {
    return message;
  }

  const detail = value["detail"];
  return typeof detail === "string" ? detail : undefined;
}

function sanitizeProviderMessage(value: string | undefined): string | undefined {
  const sanitized = optionalTrimmedText(value);
  if (!sanitized) {
    return undefined;
  }

  return sanitized.length > 240 ? `${sanitized.slice(0, 237)}...` : sanitized;
}

function mapHttpStatusToErrorCode(status: number): TranscriptionErrorCode {
  if (status === 401 || status === 403) {
    return "provider-auth-failed";
  }

  if (status === 413) {
    return "file-too-large";
  }

  if (status === 429) {
    return "provider-rate-limited";
  }

  return "provider-job-failed";
}

function httpErrorMessage(code: TranscriptionErrorCode, status: number, providerLabel: string): string {
  if (code === "provider-auth-failed") {
    return `${providerLabel} rejected the API key.`;
  }

  if (code === "file-too-large") {
    return `${providerLabel} rejected the file because it is too large.`;
  }

  if (code === "provider-rate-limited") {
    return `${providerLabel} rate limit exceeded.`;
  }

  return `${providerLabel} request failed with HTTP ${status}.`;
}

function mapNetworkError(
  error: unknown,
  providerId: TranscriptionProviderId,
  providerLabel: string,
  providerJobId?: string,
): TranscriptionError {
  if (isAbortError(error)) {
    return new TranscriptionError("cancelled", "Transcription was cancelled.", {
      providerId,
      providerJobId,
      originalError: error,
    });
  }

  return new TranscriptionError("network-error", `${providerLabel} network request failed.`, {
    providerId,
    providerJobId,
    originalError: error,
  });
}

function normalizeCaughtError(
  error: unknown,
  providerId: TranscriptionProviderId,
  providerJobId?: string,
): TranscriptionError {
  if (error instanceof TranscriptionError) {
    return error;
  }

  if (isAbortError(error)) {
    return new TranscriptionError("cancelled", "Transcription was cancelled.", {
      providerId,
      providerJobId,
      originalError: error,
    });
  }

  return new TranscriptionError("network-error", "Transcription failed because the provider request could not be completed.", {
    providerId,
    providerJobId,
    originalError: error,
  });
}

function assertApiKey(apiKey: string, providerId: TranscriptionProviderId, label: string): void {
  if (!apiKey.trim()) {
    throw new TranscriptionError("missing-api-key", `${label} requires an API key.`, { providerId });
  }
}

function throwIfCancelled(
  signal: AbortSignal | undefined,
  providerId: TranscriptionProviderId,
  providerJobId?: string,
): void {
  if (signal?.aborted) {
    throw new TranscriptionError("cancelled", "Transcription was cancelled.", { providerId, providerJobId });
  }
}

function abortableDelay(
  milliseconds: number,
  signal: AbortSignal | undefined,
  providerId: TranscriptionProviderId,
  providerJobId?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TranscriptionError("cancelled", "Transcription was cancelled.", { providerId, providerJobId }));
      return;
    }

    const timeoutId = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", handleAbort);
      resolve();
    }, milliseconds);
    const handleAbort = () => {
      globalThis.clearTimeout(timeoutId);
      reject(new TranscriptionError("cancelled", "Transcription was cancelled.", { providerId, providerJobId }));
    };

    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}

function createProgressEmitter(
  request: TranscriptionRequest,
  options: TranscriptionProviderOptions,
): ProgressEmitter {
  return (
    phase: TranscriptionJobPhase,
    progress: number,
    message?: string,
    details: Partial<Pick<TranscriptionProgress, "uploadedBytes" | "totalBytes" | "providerJobId">> = {},
  ) => {
    options.onProgress?.({
      jobId: request.jobId,
      phase,
      progress: clampProgress(progress),
      ...(message === undefined ? {} : { message }),
      ...details,
    });
  };
}

function getUploadFileName(file: File | Blob, fallbackName: string): string {
  if ("name" in file && typeof file.name === "string" && file.name.trim()) {
    return file.name.trim();
  }

  const fallback = optionalTrimmedText(fallbackName) ?? "audio";
  return /\.[a-z0-9]{2,5}$/i.test(fallback) ? fallback : `${fallback}${extensionForMimeType(file.type)}`;
}

function extensionForMimeType(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "audio/flac":
      return ".flac";
    case "audio/mpeg":
    case "audio/mp3":
      return ".mp3";
    case "audio/mp4":
    case "audio/x-m4a":
      return ".m4a";
    case "audio/ogg":
      return ".ogg";
    case "audio/wav":
    case "audio/x-wav":
      return ".wav";
    case "audio/webm":
    case "video/webm":
      return ".webm";
    case "video/mp4":
      return ".mp4";
    default:
      return ".webm";
  }
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new TranscriptionError("normalization-failed", `${label} must be an object.`);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalArray(record: Record<string, unknown>, key: string): readonly unknown[] {
  const value = record[key];
  if (value === undefined || value === null) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new TranscriptionError("normalization-failed", `${key} must be an array.`);
  }

  return value;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  return typeof value === "string" ? value : undefined;
}

function readOptionalSpeaker(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }

  return typeof value === "string" || typeof value === "number" ? String(value) : undefined;
}

function readRequiredNumber(record: Record<string, unknown>, key: string, label: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TranscriptionError("normalization-failed", `${label}.${key} must be a finite number.`);
  }

  return value;
}

function readOptionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readOptionalConfidence(record: Record<string, unknown>, key: string): number | undefined {
  const value = readOptionalNumber(record, key);
  return value === undefined ? undefined : Math.min(1, Math.max(0, value));
}

function optionalTrimmedText(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed || undefined;
}

function joinText(parts: readonly string[]): string {
  return normalizeTranscriptText(parts.filter(Boolean).join(" "));
}

function clampProgress(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error["name"] === "AbortError";
}

interface FetchJsonOptions {
  readonly providerId: TranscriptionProviderId;
  readonly providerLabel: string;
  readonly endpointLabel: string;
  readonly init: RequestInit;
  readonly providerJobId?: string;
}

type ProgressEmitter = (
  phase: TranscriptionJobPhase,
  progress: number,
  message?: string,
  details?: Partial<Pick<TranscriptionProgress, "uploadedBytes" | "totalBytes" | "providerJobId">>,
) => void;

interface TranscriptDocumentBuildInput {
  readonly request: TranscriptionRequest;
  readonly providerId: TranscriptionProviderId;
  readonly modelId: string;
  readonly text: string;
  readonly language?: string;
  readonly detectedLanguage?: string;
  readonly providerJobId?: string;
  readonly providerDuration?: number;
  readonly segmentDrafts: readonly TranscriptSegmentDraft[];
  readonly wordDrafts: readonly TranscriptWordDraft[];
  readonly warnings?: readonly TranscriptWarning[];
}

interface TranscriptSegmentDraft {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speakerLabel?: string;
  readonly confidence?: number;
}

interface TranscriptWordDraft {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speakerLabel?: string;
  readonly confidence?: number;
  readonly segmentIndex?: number;
}

interface ParsedTimedText {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface ParsedOpenAIWhisperResponse {
  readonly text: string;
  readonly language?: string;
  readonly duration?: number;
  readonly segments: readonly ParsedTimedText[];
  readonly words: readonly ParsedTimedText[];
}

type AssemblyAITranscriptStatus = "queued" | "processing" | "completed" | "error";

interface AssemblyAITranscriptRequestBody {
  readonly audio_url: string;
  readonly speech_models: readonly string[];
  readonly language_detection?: true;
  readonly language_code?: string;
  readonly speaker_labels?: true;
  readonly speakers_expected?: number;
}

interface ParsedAssemblyAITranscript {
  readonly id: string;
  readonly status: AssemblyAITranscriptStatus;
  readonly text: string;
  readonly error?: string;
  readonly languageCode?: string;
  readonly audioDuration?: number;
  readonly speechModel?: string;
  readonly words: readonly ParsedAssemblyAIWord[];
  readonly utterances: readonly ParsedAssemblyAIUtterance[];
}

interface ParsedAssemblyAIUtterance {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speaker?: string;
  readonly confidence?: number;
  readonly words: readonly ParsedAssemblyAIWord[];
}

interface ParsedAssemblyAIWord {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly speaker?: string;
  readonly confidence?: number;
}
