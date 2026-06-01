import {
  createTranscriptSegmentId,
  createTranscriptSourceChunkId,
  createTranscriptStableId,
  createTranscriptWordId,
  normalizeTranscriptDocument,
  normalizeTranscriptTimeRange,
} from "./normalization";
import type {
  TranscriptDocument,
  TranscriptDocumentProviderId,
  TranscriptSegment,
  TranscriptSourceChunk,
  TranscriptWord,
} from "./types";

const DB_NAME = "dexter-frame-transcript-cache";
const DB_VERSION = 2;
const TRANSCRIPT_STORE = "transcripts";
const MEDIA_HASH_INDEX = "byMediaHash";
const MEDIA_HASH_PROVIDER_INDEX = "byMediaHashProvider";
const MEDIA_HASH_PROVIDER_MODEL_INDEX = "byMediaHashProviderModel";

export interface TranscriptCacheCandidateQuery {
  readonly mediaHash: string;
  readonly providerId?: TranscriptDocumentProviderId;
  readonly modelId?: string;
  readonly language?: string;
}

export interface TranscriptCloneTarget {
  readonly sourceAssetId: string;
  readonly sourceAssetName: string;
  readonly sourceDuration: number;
  readonly mediaHash?: string;
  readonly sourceFileSize?: number;
  readonly sourceFileType?: string;
}

export async function saveTranscriptToCache(transcript: TranscriptDocument): Promise<TranscriptDocument> {
  const normalized = normalizeTranscriptDocument({
    ...transcript,
    metadata: {
      ...transcript.metadata,
      originalSourceAssetId: transcript.metadata?.originalSourceAssetId ?? transcript.sourceAssetId,
      originalSourceAssetName: transcript.metadata?.originalSourceAssetName ?? transcript.sourceAssetName,
      originalSourceDuration: transcript.metadata?.originalSourceDuration ?? transcript.sourceDuration,
      transcriptionProviderId: transcript.metadata?.transcriptionProviderId ?? transcript.providerId,
      transcriptionModelId: transcript.metadata?.transcriptionModelId ?? transcript.modelId,
      cachedAt: new Date().toISOString(),
    },
  });

  if (normalized.status !== "completed") {
    throw new Error("Only completed transcripts can be saved to the transcript cache.");
  }

  const db = await openTranscriptCacheDatabase();
  const transaction = db.transaction(TRANSCRIPT_STORE, "readwrite");
  const done = transactionDone(transaction);

  await put(transaction.objectStore(TRANSCRIPT_STORE), normalized);
  await done;
  db.close();

  return normalized;
}

export async function listTranscriptCacheCandidates(
  query: TranscriptCacheCandidateQuery,
): Promise<readonly TranscriptDocument[]> {
  const mediaHash = query.mediaHash.trim();
  if (!mediaHash) {
    return [];
  }

  const db = await openTranscriptCacheDatabase();
  const transaction = db.transaction(TRANSCRIPT_STORE, "readonly");
  const done = transactionDone(transaction);
  const store = transaction.objectStore(TRANSCRIPT_STORE);
  const transcripts = await getTranscriptCandidatesFromStore(store, { ...query, mediaHash });

  await done;
  db.close();

  const normalizedCandidates = transcripts
    .filter((transcript) => transcript.status === "completed")
    .filter((transcript) => transcript.metadata?.mediaHash === mediaHash)
    .filter((transcript) => query.providerId === undefined || transcript.providerId === query.providerId)
    .filter((transcript) => query.modelId === undefined || transcript.modelId === query.modelId)
    .filter((transcript) => query.language === undefined || transcript.language === query.language)
    .map(normalizeTranscriptDocument);

  return dedupeCachedTranscripts(normalizedCandidates);
}

export async function deleteTranscriptFromCache(transcriptId: string): Promise<void> {
  const db = await openTranscriptCacheDatabase();
  const transaction = db.transaction(TRANSCRIPT_STORE, "readwrite");
  const done = transactionDone(transaction);

  await deleteRecord(transaction.objectStore(TRANSCRIPT_STORE), transcriptId);
  await done;
  db.close();
}

export async function clearTranscriptCache(): Promise<void> {
  const db = await openTranscriptCacheDatabase();
  const transaction = db.transaction(TRANSCRIPT_STORE, "readwrite");
  const done = transactionDone(transaction);

  await clearStore(transaction.objectStore(TRANSCRIPT_STORE));
  await done;
  db.close();
}

export function cloneTranscriptForAsset(transcript: TranscriptDocument, target: TranscriptCloneTarget): TranscriptDocument {
  const source = normalizeTranscriptDocument(transcript);
  const documentId = createTranscriptStableId("transcript", [
    target.sourceAssetId,
    target.sourceAssetName,
    target.sourceDuration,
    source.id,
    source.providerId,
    source.modelId,
  ]);
  const segmentMetas = source.segments.map((segment, index) => {
    const range = normalizeTranscriptTimeRange(segment.start, segment.end, { sourceDuration: target.sourceDuration });

    return {
      originalId: segment.id,
      id: createTranscriptSegmentId(documentId, index, range.start, range.end, segment.text),
      start: range.start,
      end: range.end,
      text: segment.text,
      speakerId: segment.speakerId,
      confidence: segment.confidence,
    };
  });
  const segmentIndexByOriginalId = new Map(segmentMetas.map((segment, index) => [segment.originalId, index]));
  const segmentWordIds = segmentMetas.map(() => [] as string[]);
  const words = source.words.map((word, index) => {
    const range = normalizeTranscriptTimeRange(word.start, word.end, { sourceDuration: target.sourceDuration });
    const segmentIndex = resolveRemappedWordSegmentIndex(word, range, segmentMetas, segmentIndexByOriginalId);
    const segmentId = segmentIndex === undefined ? undefined : segmentMetas[segmentIndex]?.id;
    const id = createTranscriptWordId(documentId, index, range.start, range.end, word.text);

    if (segmentIndex !== undefined) {
      segmentWordIds[segmentIndex]?.push(id);
    }

    return {
      id,
      ...(segmentId === undefined ? {} : { segmentId }),
      start: range.start,
      end: range.end,
      text: word.text,
      normalizedText: word.normalizedText,
      ...(word.speakerId === undefined ? {} : { speakerId: word.speakerId }),
      ...(word.confidence === undefined ? {} : { confidence: word.confidence }),
    } satisfies TranscriptWord;
  });
  const segments = segmentMetas.map((segment, index) => ({
    id: segment.id,
    start: segment.start,
    end: segment.end,
    text: segment.text,
    ...(segment.speakerId === undefined ? {} : { speakerId: segment.speakerId }),
    ...(segment.confidence === undefined ? {} : { confidence: segment.confidence }),
    wordIds: segmentWordIds[index] ?? [],
  } satisfies TranscriptSegment));
  const sourceChunks = source.sourceChunks.map((chunk, index) => {
    const range = normalizeTranscriptTimeRange(chunk.sourceStart, chunk.sourceEnd, {
      sourceDuration: target.sourceDuration,
    });

    return {
      id: createTranscriptSourceChunkId(documentId, index, range.start, range.end, chunk.providerJobId),
      sourceStart: range.start,
      sourceEnd: range.end,
      ...(chunk.providerJobId === undefined ? {} : { providerJobId: chunk.providerJobId }),
    } satisfies TranscriptSourceChunk;
  });

  return normalizeTranscriptDocument({
    ...source,
    id: documentId,
    sourceAssetId: target.sourceAssetId,
    sourceAssetName: target.sourceAssetName,
    sourceDuration: target.sourceDuration,
    createdAt: new Date().toISOString(),
    segments,
    words,
    sourceChunks,
    metadata: {
      ...source.metadata,
      mediaHash: target.mediaHash ?? source.metadata?.mediaHash,
      originalSourceAssetId: source.metadata?.originalSourceAssetId ?? source.sourceAssetId,
      originalSourceAssetName: source.metadata?.originalSourceAssetName ?? source.sourceAssetName,
      originalSourceDuration: source.metadata?.originalSourceDuration ?? source.sourceDuration,
      sourceFileSize: target.sourceFileSize ?? source.metadata?.sourceFileSize,
      sourceFileType: target.sourceFileType ?? source.metadata?.sourceFileType,
      transcriptionProviderId: source.metadata?.transcriptionProviderId ?? source.providerId,
      transcriptionModelId: source.metadata?.transcriptionModelId ?? source.modelId,
    },
  });
}

async function getTranscriptCandidatesFromStore(
  store: IDBObjectStore,
  query: Required<Pick<TranscriptCacheCandidateQuery, "mediaHash">> &
    Pick<TranscriptCacheCandidateQuery, "providerId" | "modelId" | "language">,
): Promise<TranscriptDocument[]> {
  if (query.providerId !== undefined && query.modelId !== undefined) {
    if (store.indexNames.contains(MEDIA_HASH_PROVIDER_MODEL_INDEX)) {
      return getAll<TranscriptDocument>(
        store.index(MEDIA_HASH_PROVIDER_MODEL_INDEX),
        IDBKeyRange.only([query.mediaHash, query.providerId, query.modelId]),
      );
    }
  }

  if (query.providerId !== undefined) {
    if (store.indexNames.contains(MEDIA_HASH_PROVIDER_INDEX)) {
      return getAll<TranscriptDocument>(
        store.index(MEDIA_HASH_PROVIDER_INDEX),
        IDBKeyRange.only([query.mediaHash, query.providerId]),
      );
    }
  }

  if (store.indexNames.contains(MEDIA_HASH_INDEX)) {
    return getAll<TranscriptDocument>(store.index(MEDIA_HASH_INDEX), IDBKeyRange.only(query.mediaHash));
  }

  return getAll<TranscriptDocument>(store);
}

function resolveRemappedWordSegmentIndex(
  word: TranscriptWord,
  range: { readonly start: number; readonly end: number },
  segments: ReadonlyArray<{ readonly originalId: string; readonly start: number; readonly end: number }>,
  segmentIndexByOriginalId: ReadonlyMap<string, number>,
): number | undefined {
  if (word.segmentId !== undefined) {
    const segmentIndex = segmentIndexByOriginalId.get(word.segmentId);
    if (segmentIndex !== undefined) {
      return segmentIndex;
    }
  }

  let bestIndex: number | undefined;
  let bestOverlap = 0;
  for (const [index, segment] of segments.entries()) {
    const overlap = Math.max(0, Math.min(range.end, segment.end) - Math.max(range.start, segment.start));
    if (overlap > bestOverlap) {
      bestIndex = index;
      bestOverlap = overlap;
    }
  }

  return bestIndex;
}

function compareCachedTranscripts(a: TranscriptDocument, b: TranscriptDocument): number {
  const aTime = Date.parse(a.metadata?.cachedAt ?? a.createdAt);
  const bTime = Date.parse(b.metadata?.cachedAt ?? b.createdAt);

  return bTime - aTime;
}

function dedupeCachedTranscripts(transcripts: readonly TranscriptDocument[]): readonly TranscriptDocument[] {
  const deduped = new Map<string, TranscriptDocument>();

  for (const transcript of [...transcripts].sort(compareCachedTranscripts)) {
    const key = cachedTranscriptDedupeKey(transcript);
    if (!deduped.has(key)) {
      deduped.set(key, transcript);
    }
  }

  return [...deduped.values()];
}

function cachedTranscriptDedupeKey(transcript: TranscriptDocument): string {
  return [
    transcript.metadata?.mediaHash ?? "",
    transcript.providerId,
    transcript.modelId,
    transcript.language ?? "",
    transcript.text,
    transcript.segments.map((segment) => `${segment.start}:${segment.end}:${segment.text}`).join("|"),
  ].join("\u001f");
}

function openTranscriptCacheDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this environment."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.objectStoreNames.contains(TRANSCRIPT_STORE)
        ? request.transaction?.objectStore(TRANSCRIPT_STORE)
        : db.createObjectStore(TRANSCRIPT_STORE, { keyPath: "id" });

      if (!store) {
        return;
      }

      createIndexIfMissing(store, MEDIA_HASH_INDEX, "metadata.mediaHash");
      createIndexIfMissing(store, MEDIA_HASH_PROVIDER_INDEX, ["metadata.mediaHash", "providerId"]);
      createIndexIfMissing(store, MEDIA_HASH_PROVIDER_MODEL_INDEX, ["metadata.mediaHash", "providerId", "modelId"]);
    };
    request.onerror = () => reject(request.error ?? new Error("Failed to open transcript cache."));
    request.onsuccess = () => resolve(request.result);
  });
}

function createIndexIfMissing(store: IDBObjectStore, name: string, keyPath: string | string[]): void {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath);
  }
}

function put<T>(store: IDBObjectStore, value: T): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = store.put(value);
    request.onerror = () => reject(request.error ?? new Error("Failed to save transcript cache record."));
    request.onsuccess = () => resolve(value);
  });
}

function getAll<T>(source: IDBObjectStore | IDBIndex, query?: IDBValidKey | IDBKeyRange): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const request = source.getAll(query);
    request.onerror = () => reject(request.error ?? new Error("Failed to read transcript cache records."));
    request.onsuccess = () => resolve(request.result as T[]);
  });
}

function deleteRecord(store: IDBObjectStore, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.delete(key);
    request.onerror = () => reject(request.error ?? new Error("Failed to delete transcript cache record."));
    request.onsuccess = () => resolve();
  });
}

function clearStore(store: IDBObjectStore): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.clear();
    request.onerror = () => reject(request.error ?? new Error("Failed to clear transcript cache."));
    request.onsuccess = () => resolve();
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Transcript cache transaction failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Transcript cache transaction aborted."));
  });
}
