import type { CaptionTrack, EditorProject, MediaAsset, ProjectId, ProjectWorkspaceType } from '../engine';
import { normalizeTranscriptDocument, type TranscriptDocument } from '../transcription';
import {
  createIndexIfMissing,
  deleteRecord,
  getAllRecords,
  getOrCreateObjectStoreForUpgrade,
  getRecord,
  openDatabase,
  putRecord,
  transactionDone,
} from './indexed-db';

const DB_NAME = 'dexter-frame-projects';
const DB_VERSION = 2;
const PROJECT_STORE = 'projects';
const PROJECT_ASSET_STORE = 'project-assets';
const PROJECT_ASSET_PROJECT_INDEX = 'byProjectId';
const LEGACY_ASSET_STORE = 'assets';

const TRANSACTION_ERRORS = {
  failed: 'Project transaction failed.',
  aborted: 'Project transaction aborted.',
};

const READ_PROJECT_ERROR = 'Could not read project data.';
const READ_PROJECT_ASSETS_ERROR = 'Could not read project assets.';
const WRITE_PROJECT_ERROR = 'Could not write project data.';
const DELETE_STALE_PROJECT_ASSET_ERROR = 'Could not delete stale project asset.';

export interface PersistedAssetBlob {
  readonly projectId: ProjectId;
  readonly assetId: string;
  readonly blob: Blob;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly updatedAt: string;
}

export interface PersistedProjectRecord {
  readonly id: string;
  readonly project: EditorProject;
  readonly updatedAt: string;
  readonly coverImageDataUrl?: string;
}

export interface LoadedProject {
  readonly project: EditorProject;
  readonly assets: readonly PersistedAssetBlob[];
  readonly projectId: ProjectId;
  readonly updatedAt: string;
}

export interface SavedProjectSummary {
  readonly id: ProjectId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly coverImageDataUrl?: string;
  readonly assetCount: number;
  readonly clipCount: number;
  readonly transcriptCount: number;
  readonly duration: number;
  readonly workspaceType?: ProjectWorkspaceType;
}

export interface SaveProjectToBrowserOptions {
  readonly coverImageDataUrl?: string | null;
}

interface LegacyPersistedAssetBlob {
  readonly assetId: string;
  readonly blob: Blob;
  readonly name: string;
  readonly type: string;
  readonly updatedAt: string;
}

export async function saveProjectToBrowser(
  project: EditorProject,
  files: ReadonlyMap<string, File | Blob>,
  options: SaveProjectToBrowserOptions = {},
) {
  const db = await openProjectDatabase();
  const transaction = db.transaction([PROJECT_STORE, PROJECT_ASSET_STORE], 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const updatedAt = new Date().toISOString();
  const existingProjectRecord = await getRecord<PersistedProjectRecord>(
    transaction.objectStore(PROJECT_STORE),
    project.id,
    READ_PROJECT_ERROR,
  );

  await putRecord(transaction.objectStore(PROJECT_STORE), {
    id: project.id,
    project: serializeProjectForStorage(project),
    updatedAt,
    coverImageDataUrl:
      options.coverImageDataUrl === undefined ? existingProjectRecord?.coverImageDataUrl : options.coverImageDataUrl ?? undefined,
  } satisfies PersistedProjectRecord, WRITE_PROJECT_ERROR);

  const assetStore = transaction.objectStore(PROJECT_ASSET_STORE);
  const projectAssetIds = new Set(project.mediaAssetOrder);
  const existingAssets = await getAssetsForProject(assetStore, project.id);
  for (const existingAsset of existingAssets) {
    if (!projectAssetIds.has(existingAsset.assetId)) {
      await deleteRecord(assetStore, [project.id, existingAsset.assetId], DELETE_STALE_PROJECT_ASSET_ERROR);
    }
  }

  for (const assetId of project.mediaAssetOrder) {
    const asset = project.mediaAssets[assetId];
    const file = files.get(assetId);
    if (!asset || !file) {
      continue;
    }

    await putRecord(assetStore, {
      projectId: project.id,
      assetId,
      blob: file,
      name: asset.name,
      type: file.type || mediaAssetMimeFallback(asset),
      size: file.size,
      updatedAt,
    } satisfies PersistedAssetBlob, WRITE_PROJECT_ERROR);
  }

  await done;
  db.close();
}

export async function loadProjectFromBrowser(projectId?: ProjectId): Promise<LoadedProject | null> {
  const db = await openProjectDatabase();
  const projectTransaction = db.transaction(PROJECT_STORE, 'readonly');
  const projectDone = transactionDone(projectTransaction, TRANSACTION_ERRORS);
  const projectStore = projectTransaction.objectStore(PROJECT_STORE);
  const projectRecord = projectId
    ? await getRecord<PersistedProjectRecord>(projectStore, projectId, READ_PROJECT_ERROR)
    : await getLatestProjectRecord(projectStore);
  await projectDone;

  if (!projectRecord) {
    db.close();
    return null;
  }

  const project = hydrateStoredProject(projectRecord.project);
  const scopedAssets = await loadScopedProjectAssets(db, projectRecord, project);
  const assets = scopedAssets.length > 0 ? scopedAssets : await loadLegacyProjectAssets(db, project);
  db.close();

  return {
    project,
    assets,
    projectId: projectRecord.id,
    updatedAt: projectRecord.updatedAt,
  };
}

export async function listProjectsFromBrowser(): Promise<SavedProjectSummary[]> {
  const db = await openProjectDatabase();
  const transaction = db.transaction(PROJECT_STORE, 'readonly');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const records = await getAllRecords<PersistedProjectRecord>(
    transaction.objectStore(PROJECT_STORE),
    READ_PROJECT_ASSETS_ERROR,
  );
  await done;
  db.close();

  return records
    .filter((record) => Boolean(record.project))
    .map((record) => summarizeProjectRecord(record))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export async function deleteProjectFromBrowser(projectId: ProjectId): Promise<void> {
  const db = await openProjectDatabase();
  const transaction = db.transaction([PROJECT_STORE, PROJECT_ASSET_STORE], 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const projectStore = transaction.objectStore(PROJECT_STORE);
  const assetStore = transaction.objectStore(PROJECT_ASSET_STORE);
  const assets = await getAssetsForProject(assetStore, projectId);

  for (const asset of assets) {
    await deleteRecord(assetStore, [projectId, asset.assetId], DELETE_STALE_PROJECT_ASSET_ERROR);
  }
  await deleteRecord(projectStore, projectId, DELETE_STALE_PROJECT_ASSET_ERROR);

  await done;
  db.close();
}

export async function duplicateProjectInBrowser(projectId: ProjectId): Promise<ProjectId> {
  const db = await openProjectDatabase();
  const readTransaction = db.transaction([PROJECT_STORE, PROJECT_ASSET_STORE], 'readonly');
  const readDone = transactionDone(readTransaction, TRANSACTION_ERRORS);
  const projectRecord = await getRecord<PersistedProjectRecord>(
    readTransaction.objectStore(PROJECT_STORE),
    projectId,
    READ_PROJECT_ERROR,
  );
  if (!projectRecord) {
    await readDone;
    db.close();
    throw new Error('Saved project was not found.');
  }
  const scopedAssets = await getAssetsForProject(readTransaction.objectStore(PROJECT_ASSET_STORE), projectId);
  await readDone;

  const duplicatedProjectId = createBrowserProjectId();
  const now = new Date().toISOString();
  const duplicatedProject = cloneProjectForDuplicate(projectRecord.project, duplicatedProjectId, now);
  const assets = scopedAssets.length > 0 ? scopedAssets : await loadLegacyProjectAssets(db, hydrateStoredProject(projectRecord.project));
  const writeTransaction = db.transaction([PROJECT_STORE, PROJECT_ASSET_STORE], 'readwrite');
  const writeDone = transactionDone(writeTransaction, TRANSACTION_ERRORS);

  await putRecord(writeTransaction.objectStore(PROJECT_STORE), {
    id: duplicatedProjectId,
    project: serializeProjectForStorage(duplicatedProject),
    updatedAt: now,
    coverImageDataUrl: projectRecord.coverImageDataUrl,
  } satisfies PersistedProjectRecord, WRITE_PROJECT_ERROR);

  const assetStore = writeTransaction.objectStore(PROJECT_ASSET_STORE);
  for (const asset of assets) {
    await putRecord(assetStore, {
      ...asset,
      projectId: duplicatedProjectId,
      updatedAt: now,
    } satisfies PersistedAssetBlob, WRITE_PROJECT_ERROR);
  }

  await writeDone;
  db.close();
  return duplicatedProjectId;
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
      src: `dexter-frame://project/${encodeURIComponent(project.id)}/asset/${encodeURIComponent(assetId)}`,
      metadata: {
        ...asset.metadata,
        localObjectUrl: false,
        persistedInBrowser: true,
      },
    };
  }

  const transcriptStorage = serializeTranscriptsForStorage(project);
  const captionTrackStorage = serializeCaptionTracksForStorage(project);

  return {
    ...project,
    mediaAssets,
    transcripts: transcriptStorage.transcripts,
    transcriptOrder: transcriptStorage.transcriptOrder,
    captionTracks: captionTrackStorage.captionTracks,
    captionTrackOrder: captionTrackStorage.captionTrackOrder,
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

function serializeCaptionTracksForStorage(
  project: EditorProject,
): Pick<EditorProject, 'captionTracks' | 'captionTrackOrder'> {
  const sourceCaptionTracks = project.captionTracks ?? {};
  const captionTracks: Record<string, CaptionTrack> = {};
  const captionTrackOrder: string[] = [];

  for (const captionTrackId of orderedCaptionTrackIds(project, sourceCaptionTracks)) {
    const captionTrack = sourceCaptionTracks[captionTrackId];
    if (!captionTrack) {
      continue;
    }

    captionTracks[captionTrack.id] = {
      ...captionTrack,
      cues: [...captionTrack.cues].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id)),
    };
    if (!captionTrackOrder.includes(captionTrack.id)) {
      captionTrackOrder.push(captionTrack.id);
    }
  }

  return {
    captionTracks,
    captionTrackOrder,
  };
}

function hydrateStoredProject(project: EditorProject): EditorProject {
  const transcripts = project.transcripts ?? {};
  const captionTracks = project.captionTracks ?? {};

  return {
    ...project,
    transcripts,
    transcriptOrder: orderedTranscriptIds(project, transcripts),
    captionTracks,
    captionTrackOrder: orderedCaptionTrackIds(project, captionTracks),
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

function orderedCaptionTrackIds(
  project: EditorProject,
  captionTracks: Readonly<Record<string, CaptionTrack>>,
): readonly string[] {
  const seen = new Set<string>();
  const captionTrackOrder: string[] = [];

  for (const captionTrackId of project.captionTrackOrder ?? Object.keys(captionTracks)) {
    if (!seen.has(captionTrackId) && captionTracks[captionTrackId]) {
      seen.add(captionTrackId);
      captionTrackOrder.push(captionTrackId);
    }
  }

  for (const captionTrackId of Object.keys(captionTracks)) {
    if (!seen.has(captionTrackId)) {
      captionTrackOrder.push(captionTrackId);
    }
  }

  return captionTrackOrder;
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

function summarizeProjectRecord(record: PersistedProjectRecord): SavedProjectSummary {
  const project = hydrateStoredProject(record.project);

  return {
    id: record.id,
    projectId: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: record.updatedAt || project.updatedAt,
    coverImageDataUrl: record.coverImageDataUrl,
    assetCount: project.mediaAssetOrder.length,
    clipCount: countTimelineClips(project),
    transcriptCount: project.transcriptOrder.length,
    duration: computeStoredProjectDuration(project),
    workspaceType: projectWorkspaceTypeFromMetadata(project.metadata),
  };
}

function projectWorkspaceTypeFromMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
): ProjectWorkspaceType | undefined {
  const workspaceType = metadata?.workspaceType;
  if (isProjectWorkspaceType(workspaceType)) {
    return workspaceType;
  }

  if (metadata?.workspacePreset === 'fast-ai-clip-maker') {
    return 'fast ai clip maker';
  }

  return metadata?.workspacePreset === 'fast-ai-editor' ? 'fast ai editor' : undefined;
}

function isProjectWorkspaceType(value: unknown): value is ProjectWorkspaceType {
  return (
    value === 'editing' ||
    value === 'ai editing' ||
    value === 'captions' ||
    value === 'clipping' ||
    value === 'fast ai clip maker' ||
    value === 'fast ai editor'
  );
}

function countTimelineClips(project: EditorProject) {
  return project.timeline.tracks.reduce((count, track) => count + track.clips.length, 0);
}

function computeStoredProjectDuration(project: EditorProject) {
  return project.timeline.tracks.reduce(
    (duration, track) => Math.max(duration, ...track.clips.map((clip) => clip.start + clip.duration)),
    0,
  );
}

function cloneProjectForDuplicate(project: EditorProject, projectId: ProjectId, now: string): EditorProject {
  return {
    ...project,
    id: projectId,
    name: `${project.name} Copy`,
    createdAt: now,
    updatedAt: now,
  };
}

function createBrowserProjectId(): ProjectId {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `project_${globalThis.crypto.randomUUID()}`;
  }

  return `project_${Date.now().toString(36)}`;
}

async function getLatestProjectRecord(store: IDBObjectStore) {
  const records = await getAllRecords<PersistedProjectRecord>(store, READ_PROJECT_ASSETS_ERROR);
  return records
    .filter((record) => Boolean(record.project))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
}

async function loadScopedProjectAssets(
  db: IDBDatabase,
  projectRecord: PersistedProjectRecord,
  project: EditorProject,
) {
  const transaction = db.transaction(PROJECT_ASSET_STORE, 'readonly');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const assetStore = transaction.objectStore(PROJECT_ASSET_STORE);
  const candidateProjectIds = uniqueValues([projectRecord.id, project.id]);
  const assetsById = new Map<string, PersistedAssetBlob>();

  for (const candidateProjectId of candidateProjectIds) {
    const assets = await getAssetsForProject(assetStore, candidateProjectId);
    for (const asset of assets) {
      if (project.mediaAssets[asset.assetId]) {
        assetsById.set(asset.assetId, asset);
      }
    }
  }

  await done;
  return orderAssetsForProject(project, [...assetsById.values()]);
}

async function loadLegacyProjectAssets(db: IDBDatabase, project: EditorProject) {
  const transaction = db.transaction(LEGACY_ASSET_STORE, 'readonly');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const legacyAssets = await getAllRecords<LegacyPersistedAssetBlob>(
    transaction.objectStore(LEGACY_ASSET_STORE),
    READ_PROJECT_ASSETS_ERROR,
  );
  await done;

  return orderAssetsForProject(
    project,
    legacyAssets
      .filter((asset) => Boolean(project.mediaAssets[asset.assetId]))
      .map((asset) => ({
        projectId: project.id,
        assetId: asset.assetId,
        blob: asset.blob,
        name: asset.name,
        type: asset.type,
        size: asset.blob.size,
        updatedAt: asset.updatedAt,
      })),
  );
}

function orderAssetsForProject(project: EditorProject, assets: readonly PersistedAssetBlob[]) {
  const assetsById = new Map(assets.map((asset) => [asset.assetId, asset]));
  return project.mediaAssetOrder.map((assetId) => assetsById.get(assetId)).filter((asset): asset is PersistedAssetBlob => Boolean(asset));
}

function getAssetsForProject(store: IDBObjectStore, projectId: ProjectId) {
  return getAllRecords<PersistedAssetBlob>(
    store.index(PROJECT_ASSET_PROJECT_INDEX),
    READ_PROJECT_ASSETS_ERROR,
    IDBKeyRange.only(projectId),
  );
}

function uniqueValues<TValue>(values: readonly TValue[]) {
  return [...new Set(values)];
}

function openProjectDatabase() {
  return openDatabase({
    name: DB_NAME,
    version: DB_VERSION,
    errorMessage: 'Could not open project database.',
    upgrade: (db, request) => {
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(LEGACY_ASSET_STORE)) {
        db.createObjectStore(LEGACY_ASSET_STORE, { keyPath: 'assetId' });
      }

      const projectAssetStore = getOrCreateObjectStoreForUpgrade(db, request, PROJECT_ASSET_STORE, {
        keyPath: ['projectId', 'assetId'],
      });

      if (projectAssetStore) {
        createIndexIfMissing(projectAssetStore, PROJECT_ASSET_PROJECT_INDEX, 'projectId', { unique: false });
      }
    },
  });
}
