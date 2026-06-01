export const API_KEY_VAULT_META_ID = 'default';

const DB_NAME = 'dexter-frame-api-key-vault';
const DB_VERSION = 1;
const VAULT_META_STORE = 'vault-meta';
const CREDENTIAL_STORE = 'credentials';
const CREDENTIAL_SCOPE_INDEX = 'byScope';

export type ApiKeyVaultKdf = 'PBKDF2-SHA-256';
export type ApiKeyVaultCipher = 'AES-GCM';

export interface StoredApiKeyVaultMetadata {
  readonly id: typeof API_KEY_VAULT_META_ID;
  readonly version: 1;
  readonly vaultId: string;
  readonly kdf: ApiKeyVaultKdf;
  readonly cipher: ApiKeyVaultCipher;
  readonly iterations: number;
  readonly salt: ArrayBuffer;
  readonly verifierIv: ArrayBuffer;
  readonly verifierCiphertext: ArrayBuffer;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StoredApiKeyCredentialRecord {
  readonly id: string;
  readonly label: string;
  readonly scope: string;
  readonly providerId?: string;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
  readonly iv: ArrayBuffer;
  readonly ciphertext: ArrayBuffer;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type StoredApiKeyCredentialMetadata = Omit<StoredApiKeyCredentialRecord, 'iv' | 'ciphertext'>;

export async function hasStoredApiKeyVault(): Promise<boolean> {
  return Boolean(await getStoredApiKeyVaultMetadata());
}

export async function getStoredApiKeyVaultMetadata(): Promise<StoredApiKeyVaultMetadata | null> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(VAULT_META_STORE, 'readonly');
  const done = transactionDone(transaction);
  const metadata = (await get<StoredApiKeyVaultMetadata>(
    transaction.objectStore(VAULT_META_STORE),
    API_KEY_VAULT_META_ID,
  )) ?? null;
  await done;
  db.close();
  return metadata;
}

export async function putStoredApiKeyVaultMetadata(metadata: StoredApiKeyVaultMetadata): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(VAULT_META_STORE, 'readwrite');
  const done = transactionDone(transaction);
  await put(transaction.objectStore(VAULT_META_STORE), metadata);
  await done;
  db.close();
}

export async function getStoredApiKeyCredential(id: string): Promise<StoredApiKeyCredentialRecord | null> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readonly');
  const done = transactionDone(transaction);
  const credential = (await get<StoredApiKeyCredentialRecord>(transaction.objectStore(CREDENTIAL_STORE), id)) ?? null;
  await done;
  db.close();
  return credential;
}

export async function putStoredApiKeyCredential(record: StoredApiKeyCredentialRecord): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readwrite');
  const done = transactionDone(transaction);
  await put(transaction.objectStore(CREDENTIAL_STORE), record);
  await done;
  db.close();
}

export async function listStoredApiKeyCredentialMetadata(): Promise<StoredApiKeyCredentialMetadata[]> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readonly');
  const done = transactionDone(transaction);
  const records = await getAll<StoredApiKeyCredentialRecord>(transaction.objectStore(CREDENTIAL_STORE));
  await done;
  db.close();

  return records
    .map(({ iv: _iv, ciphertext: _ciphertext, ...metadata }) => metadata)
    .sort((a, b) => a.scope.localeCompare(b.scope) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

export async function deleteStoredApiKeyCredential(id: string): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readwrite');
  const done = transactionDone(transaction);
  await deleteRecord(transaction.objectStore(CREDENTIAL_STORE), id);
  await done;
  db.close();
}

export async function clearStoredApiKeyVault(): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction([VAULT_META_STORE, CREDENTIAL_STORE], 'readwrite');
  const done = transactionDone(transaction);
  await clearStore(transaction.objectStore(CREDENTIAL_STORE));
  await clearStore(transaction.objectStore(VAULT_META_STORE));
  await done;
  db.close();
}

function openApiKeyVaultDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VAULT_META_STORE)) {
        db.createObjectStore(VAULT_META_STORE, { keyPath: 'id' });
      }

      const credentialStore = db.objectStoreNames.contains(CREDENTIAL_STORE)
        ? request.transaction?.objectStore(CREDENTIAL_STORE)
        : db.createObjectStore(CREDENTIAL_STORE, { keyPath: 'id' });

      if (credentialStore && !credentialStore.indexNames.contains(CREDENTIAL_SCOPE_INDEX)) {
        credentialStore.createIndex(CREDENTIAL_SCOPE_INDEX, 'scope', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open API key vault database.'));
  });
}

function get<TResult>(store: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
  return new Promise<TResult | undefined>((resolve, reject) => {
    const request = store.get(query);
    request.onsuccess = () => resolve(request.result as TResult | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read API key vault record.'));
  });
}

function getAll<TResult>(store: IDBObjectStore | IDBIndex, query?: IDBValidKey | IDBKeyRange) {
  return new Promise<TResult[]>((resolve, reject) => {
    const request = store.getAll(query);
    request.onsuccess = () => resolve(request.result as TResult[]);
    request.onerror = () => reject(request.error ?? new Error('Could not read API key vault records.'));
  });
}

function put(store: IDBObjectStore, value: unknown) {
  return new Promise<void>((resolve, reject) => {
    const request = store.put(value);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Could not save API key vault record.'));
  });
}

function deleteRecord(store: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
  return new Promise<void>((resolve, reject) => {
    const request = store.delete(query);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Could not delete API key vault record.'));
  });
}

function clearStore(store: IDBObjectStore) {
  return new Promise<void>((resolve, reject) => {
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Could not clear API key vault records.'));
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('API key vault transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('API key vault transaction aborted.'));
  });
}
