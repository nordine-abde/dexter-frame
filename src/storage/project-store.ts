import type { EditorProject, MediaAsset } from '../engine';
import { normalizeTranscriptDocument, type TranscriptDocument } from '../transcription';

const DB_NAME = 'dexter-frame-projects';
const DB_VERSION = 1;
const PROJECT_STORE = 'projects';
const ASSET_STORE = 'assets';
const DEFAULT_PROJECT_ID = 'default';

export interface PersistedAssetBlob {
  readonly assetId: string;
  readonly blob: Blob;
  readonly name: string;
  readonly type: string;
  readonly updatedAt: string;
}

export interface PersistedProjectRecord {
  readonly id: string;
  readonly project: EditorProject;
  readonly updatedAt: string;
}

export interface LoadedProject {
  readonly project: EditorProject;
  readonly assets: readonly PersistedAssetBlob[];
}

export async function saveProjectToBrowser(project: EditorProject, files: ReadonlyMap<string, File | Blob>) {
  const db = await openProjectDatabase();
  const transaction = db.transaction([PROJECT_STORE, ASSET_STORE], 'readwrite');
  const updatedAt = new Date().toISOString();

  put(transaction.objectStore(PROJECT_STORE), {
    id: DEFAULT_PROJECT_ID,
    project: serializeProjectForStorage(project),
    updatedAt,
  } satisfies PersistedProjectRecord);

  const assetStore = transaction.objectStore(ASSET_STORE);
  for (const assetId of project.mediaAssetOrder) {
    const asset = project.mediaAssets[assetId];
    const file = files.get(assetId);
    if (!asset || !file) {
      continue;
    }

    put(assetStore, {
      assetId,
      blob: file,
      name: asset.name,
      type: file.type || mediaAssetMimeFallback(asset),
      updatedAt,
    } satisfies PersistedAssetBlob);
  }

  await transactionDone(transaction);
  db.close();
}

export async function loadProjectFromBrowser(): Promise<LoadedProject | null> {
  const db = await openProjectDatabase();
  const transaction = db.transaction([PROJECT_STORE, ASSET_STORE], 'readonly');
  const projectRecord = await get<PersistedProjectRecord>(transaction.objectStore(PROJECT_STORE), DEFAULT_PROJECT_ID);
  if (!projectRecord) {
    db.close();
    return null;
  }

  const assets = await getAll<PersistedAssetBlob>(transaction.objectStore(ASSET_STORE));
  await transactionDone(transaction);
  db.close();

  return {
    project: hydrateStoredProject(projectRecord.project),
    assets,
  };
}

function serializeProjectForStorage(project: EditorProject): EditorProject {
  const mediaAssets: Record<string, MediaAsset> = {};

  for (const assetId of project.mediaAssetOrder) {
    const asset = project.mediaAssets[assetId];
    if (!asset) {
      continue;
    }

    mediaAssets[assetId] = {
      ...asset,
      src: `dexter-frame://asset/${assetId}`,
      metadata: {
        ...asset.metadata,
        localObjectUrl: false,
      },
    };
  }

  const transcriptStorage = serializeTranscriptsForStorage(project);

  return {
    ...project,
    mediaAssets,
    transcripts: transcriptStorage.transcripts,
    transcriptOrder: transcriptStorage.transcriptOrder,
  };
}

function serializeTranscriptsForStorage(
  project: EditorProject,
): Pick<EditorProject, 'transcripts' | 'transcriptOrder'> {
  const transcripts: Record<string, TranscriptDocument> = {};
  const transcriptOrder: string[] = [];

  for (const transcriptId of orderedTranscriptIds(project, project.transcripts ?? {})) {
    const transcript = project.transcripts?.[transcriptId];
    if (!transcript) {
      continue;
    }

    const normalizedTranscript = normalizeTranscriptDocument(transcript);
    transcripts[normalizedTranscript.id] = normalizedTranscript;
    if (!transcriptOrder.includes(normalizedTranscript.id)) {
      transcriptOrder.push(normalizedTranscript.id);
    }
  }

  return {
    transcripts,
    transcriptOrder,
  };
}

function hydrateStoredProject(project: EditorProject): EditorProject {
  const transcripts = project.transcripts ?? {};

  return {
    ...project,
    transcripts,
    transcriptOrder: orderedTranscriptIds(project, transcripts),
  };
}

function orderedTranscriptIds(
  project: EditorProject,
  transcripts: Readonly<Record<string, TranscriptDocument>>,
): readonly string[] {
  const seen = new Set<string>();
  const transcriptOrder: string[] = [];

  for (const transcriptId of project.transcriptOrder ?? Object.keys(transcripts)) {
    if (!seen.has(transcriptId) && transcripts[transcriptId]) {
      seen.add(transcriptId);
      transcriptOrder.push(transcriptId);
    }
  }

  for (const transcriptId of Object.keys(transcripts)) {
    if (!seen.has(transcriptId)) {
      transcriptOrder.push(transcriptId);
    }
  }

  return transcriptOrder;
}

function mediaAssetMimeFallback(asset: MediaAsset) {
  if (asset.kind === 'audio') {
    return 'audio/*';
  }

  if (asset.kind === 'image') {
    return 'image/*';
  }

  return 'video/*';
}

function openProjectDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE, { keyPath: 'assetId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open project database.'));
  });
}

function put(store: IDBObjectStore, value: unknown) {
  const request = store.put(value);
  request.onerror = () => {
    throw request.error ?? new Error('Could not write project data.');
  };
}

function get<TValue>(store: IDBObjectStore, key: IDBValidKey) {
  return new Promise<TValue | undefined>((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result as TValue | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read project data.'));
  });
}

function getAll<TValue>(store: IDBObjectStore) {
  return new Promise<TValue[]>((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result as TValue[]);
    request.onerror = () => reject(request.error ?? new Error('Could not read project assets.'));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Project transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Project transaction aborted.'));
  });
}
