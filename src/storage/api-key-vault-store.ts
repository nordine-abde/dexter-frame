import {
  clearStore,
  createIndexIfMissing,
  deleteRecord,
  getAllRecords,
  getOrCreateObjectStoreForUpgrade,
  getRecord,
  openDatabase,
  putRecord,
  transactionDone,
} from './indexed-db';

export const API_KEY_VAULT_META_ID = 'default';

const DB_NAME = 'dexter-frame-api-key-vault';
const DB_VERSION = 1;
const VAULT_META_STORE = 'vault-meta';
const CREDENTIAL_STORE = 'credentials';
const CREDENTIAL_SCOPE_INDEX = 'byScope';

const TRANSACTION_ERRORS = {
  failed: 'API key vault transaction failed.',
  aborted: 'API key vault transaction aborted.',
};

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
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const metadata = (await getRecord<StoredApiKeyVaultMetadata>(
    transaction.objectStore(VAULT_META_STORE),
    API_KEY_VAULT_META_ID,
    'Could not read API key vault record.',
  )) ?? null;
  await done;
  db.close();
  return metadata;
}

export async function putStoredApiKeyVaultMetadata(metadata: StoredApiKeyVaultMetadata): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(VAULT_META_STORE, 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  await putRecord(transaction.objectStore(VAULT_META_STORE), metadata, 'Could not save API key vault record.');
  await done;
  db.close();
}

export async function getStoredApiKeyCredential(id: string): Promise<StoredApiKeyCredentialRecord | null> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readonly');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const credential =
    (await getRecord<StoredApiKeyCredentialRecord>(
      transaction.objectStore(CREDENTIAL_STORE),
      id,
      'Could not read API key vault record.',
    )) ?? null;
  await done;
  db.close();
  return credential;
}

export async function putStoredApiKeyCredential(record: StoredApiKeyCredentialRecord): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  await putRecord(transaction.objectStore(CREDENTIAL_STORE), record, 'Could not save API key vault record.');
  await done;
  db.close();
}

export async function listStoredApiKeyCredentialMetadata(): Promise<StoredApiKeyCredentialMetadata[]> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readonly');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  const records = await getAllRecords<StoredApiKeyCredentialRecord>(
    transaction.objectStore(CREDENTIAL_STORE),
    'Could not read API key vault records.',
  );
  await done;
  db.close();

  return records
    .map(({ iv: _iv, ciphertext: _ciphertext, ...metadata }) => metadata)
    .sort((a, b) => a.scope.localeCompare(b.scope) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

export async function deleteStoredApiKeyCredential(id: string): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction(CREDENTIAL_STORE, 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  await deleteRecord(transaction.objectStore(CREDENTIAL_STORE), id, 'Could not delete API key vault record.');
  await done;
  db.close();
}

export async function clearStoredApiKeyVault(): Promise<void> {
  const db = await openApiKeyVaultDatabase();
  const transaction = db.transaction([VAULT_META_STORE, CREDENTIAL_STORE], 'readwrite');
  const done = transactionDone(transaction, TRANSACTION_ERRORS);
  await clearStore(transaction.objectStore(CREDENTIAL_STORE), 'Could not clear API key vault records.');
  await clearStore(transaction.objectStore(VAULT_META_STORE), 'Could not clear API key vault records.');
  await done;
  db.close();
}

function openApiKeyVaultDatabase() {
  return openDatabase({
    name: DB_NAME,
    version: DB_VERSION,
    errorMessage: 'Could not open API key vault database.',
    upgrade: (db, request) => {
      if (!db.objectStoreNames.contains(VAULT_META_STORE)) {
        db.createObjectStore(VAULT_META_STORE, { keyPath: 'id' });
      }

      const credentialStore = getOrCreateObjectStoreForUpgrade(db, request, CREDENTIAL_STORE, { keyPath: 'id' });

      if (credentialStore) {
        createIndexIfMissing(credentialStore, CREDENTIAL_SCOPE_INDEX, 'scope', { unique: false });
      }
    },
  });
}
