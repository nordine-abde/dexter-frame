export interface OpenDatabaseOptions {
  readonly name: string;
  readonly version: number;
  readonly errorMessage: string;
  readonly unavailableMessage?: string;
  readonly upgrade?: (database: IDBDatabase, request: IDBOpenDBRequest) => void;
}

export interface TransactionErrorMessages {
  readonly failed: string;
  readonly aborted: string;
}

export function openDatabase({
  name,
  version,
  errorMessage,
  unavailableMessage,
  upgrade,
}: OpenDatabaseOptions): Promise<IDBDatabase> {
  if (unavailableMessage !== undefined && typeof indexedDB === 'undefined') {
    return Promise.reject(new Error(unavailableMessage));
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, version);

    if (upgrade) {
      request.onupgradeneeded = () => upgrade(request.result, request);
    }

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(errorMessage));
  });
}

export function requestToPromise<TValue>(request: IDBRequest<TValue>, errorMessage: string): Promise<TValue> {
  return new Promise<TValue>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(errorMessage));
  });
}

export function transactionDone(
  transaction: IDBTransaction,
  { failed, aborted }: TransactionErrorMessages,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error(failed));
    transaction.onabort = () => reject(transaction.error ?? new Error(aborted));
  });
}

export function getRecord<TValue>(
  store: IDBObjectStore,
  query: IDBValidKey | IDBKeyRange,
  errorMessage: string,
): Promise<TValue | undefined> {
  return requestToPromise(store.get(query) as IDBRequest<TValue | undefined>, errorMessage);
}

export function getAllRecords<TValue>(
  source: IDBObjectStore | IDBIndex,
  errorMessage: string,
  query?: IDBValidKey | IDBKeyRange,
): Promise<TValue[]> {
  return requestToPromise(source.getAll(query) as IDBRequest<TValue[]>, errorMessage);
}

export async function putRecord(
  store: IDBObjectStore,
  value: unknown,
  errorMessage: string,
): Promise<void> {
  await requestToPromise(store.put(value), errorMessage);
}

export async function deleteRecord(
  store: IDBObjectStore,
  query: IDBValidKey | IDBKeyRange,
  errorMessage: string,
): Promise<void> {
  await requestToPromise(store.delete(query), errorMessage);
}

export async function clearStore(store: IDBObjectStore, errorMessage: string): Promise<void> {
  await requestToPromise(store.clear(), errorMessage);
}

export function getOrCreateObjectStoreForUpgrade(
  database: IDBDatabase,
  request: IDBOpenDBRequest,
  name: string,
  options?: IDBObjectStoreParameters,
): IDBObjectStore | undefined {
  return database.objectStoreNames.contains(name)
    ? request.transaction?.objectStore(name)
    : database.createObjectStore(name, options);
}

export function createIndexIfMissing(
  store: IDBObjectStore,
  name: string,
  keyPath: string | string[],
  options?: IDBIndexParameters,
): void {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, options);
  }
}
