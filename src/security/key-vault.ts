import {
  API_KEY_VAULT_META_ID,
  clearStoredApiKeyVault,
  deleteStoredApiKeyCredential,
  getStoredApiKeyCredential,
  getStoredApiKeyVaultMetadata,
  hasStoredApiKeyVault,
  listStoredApiKeyCredentialMetadata,
  putStoredApiKeyCredential,
  putStoredApiKeyVaultMetadata,
  type StoredApiKeyCredentialMetadata,
  type StoredApiKeyCredentialRecord,
  type StoredApiKeyVaultMetadata,
} from '../storage/api-key-vault-store';

const VAULT_VERSION = 1;
const DEFAULT_KDF_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const AES_GCM_IV_BYTES = 12;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const activeVaultSessions = new Set<{ lock: () => void }>();
let sharedApiKeyVaultSession: ApiKeyVaultSession | null = null;

export type ApiKeyVaultCredentialScope = string;
export type ApiKeyVaultCredentialId = `${ApiKeyVaultCredentialScope}:${string}` | string;
export type ApiKeyVaultCredentialMetadataValue = string | number | boolean | null;
export type ApiKeyVaultCredentialMetadataMap = Readonly<Record<string, ApiKeyVaultCredentialMetadataValue>>;

export interface ApiKeyVaultCredentialTarget {
  readonly id: ApiKeyVaultCredentialId;
  readonly label: string;
  readonly scope?: ApiKeyVaultCredentialScope;
  readonly providerId?: string;
  readonly metadata?: ApiKeyVaultCredentialMetadataMap;
}

export interface SaveApiKeyVaultCredentialInput extends ApiKeyVaultCredentialTarget {
  readonly apiKey: string;
}

export interface ApiKeyVaultCredential extends Required<Pick<ApiKeyVaultCredentialTarget, 'id' | 'label'>> {
  readonly scope: ApiKeyVaultCredentialScope;
  readonly providerId?: string;
  readonly metadata?: ApiKeyVaultCredentialMetadataMap;
  readonly apiKey: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ApiKeyVaultCredentialMetadata = StoredApiKeyCredentialMetadata;

export interface ApiKeyVaultStatus {
  readonly exists: boolean;
  readonly unlocked: boolean;
  readonly credentials: readonly ApiKeyVaultCredentialMetadata[];
}

export interface ApiKeyVaultSession {
  readonly isUnlocked: () => boolean;
  readonly getStatus: () => Promise<ApiKeyVaultStatus>;
  readonly create: (password: string) => Promise<ApiKeyVaultStatus>;
  readonly unlock: (password: string) => Promise<ApiKeyVaultStatus>;
  readonly lock: () => void;
  readonly saveCredential: (input: SaveApiKeyVaultCredentialInput) => Promise<ApiKeyVaultCredentialMetadata>;
  readonly loadCredential: (id: ApiKeyVaultCredentialId) => Promise<ApiKeyVaultCredential>;
  readonly deleteCredential: (id: ApiKeyVaultCredentialId) => Promise<void>;
  readonly listCredentials: () => Promise<ApiKeyVaultCredentialMetadata[]>;
  readonly clearVault: () => Promise<void>;
}

interface VaultRuntimeState {
  readonly key: CryptoKey;
  readonly metadata: StoredApiKeyVaultMetadata;
}

interface EncryptedCredentialPayload {
  readonly id: ApiKeyVaultCredentialId;
  readonly label: string;
  readonly scope: ApiKeyVaultCredentialScope;
  readonly providerId?: string;
  readonly metadata?: ApiKeyVaultCredentialMetadataMap;
  readonly apiKey: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export async function hasApiKeyVault(): Promise<boolean> {
  return hasStoredApiKeyVault();
}

export async function listApiKeyVaultCredentialMetadata(): Promise<ApiKeyVaultCredentialMetadata[]> {
  return listStoredApiKeyCredentialMetadata();
}

export async function clearApiKeyVault(): Promise<void> {
  for (const session of activeVaultSessions) {
    session.lock();
  }
  await clearStoredApiKeyVault();
}

export function createApiKeyVaultSession(): ApiKeyVaultSession {
  let runtimeState: VaultRuntimeState | null = null;

  async function getStatus(): Promise<ApiKeyVaultStatus> {
    const exists = await hasStoredApiKeyVault();
    const credentials = exists ? await listStoredApiKeyCredentialMetadata() : [];
    return {
      exists,
      unlocked: Boolean(runtimeState),
      credentials,
    };
  }

  async function create(password: string): Promise<ApiKeyVaultStatus> {
    assertUsablePassword(password);
    if (await hasStoredApiKeyVault()) {
      throw new Error('An API key vault already exists.');
    }

    const vaultId = createVaultId();
    const salt = randomBytes(SALT_BYTES);
    const key = await deriveVaultKey(password, salt, DEFAULT_KDF_ITERATIONS);
    const verifierIv = randomBytes(AES_GCM_IV_BYTES);
    const verifierCiphertext = await encryptText(
      key,
      verifierText(vaultId),
      verifierIv,
      verifierAdditionalData(vaultId),
    );
    const now = new Date().toISOString();
    const metadata: StoredApiKeyVaultMetadata = {
      id: API_KEY_VAULT_META_ID,
      version: VAULT_VERSION,
      vaultId,
      kdf: 'PBKDF2-SHA-256',
      cipher: 'AES-GCM',
      iterations: DEFAULT_KDF_ITERATIONS,
      salt,
      verifierIv,
      verifierCiphertext,
      createdAt: now,
      updatedAt: now,
    };

    await putStoredApiKeyVaultMetadata(metadata);
    runtimeState = { key, metadata };
    return getStatus();
  }

  async function unlock(password: string): Promise<ApiKeyVaultStatus> {
    assertUsablePassword(password);
    const metadata = await getStoredApiKeyVaultMetadata();
    if (!metadata) {
      throw new Error('No API key vault has been created on this device.');
    }

    const key = await deriveVaultKey(password, metadata.salt, metadata.iterations);
    const verifier = await decryptText(key, metadata.verifierCiphertext, metadata.verifierIv, verifierAdditionalData(metadata.vaultId));
    if (verifier !== verifierText(metadata.vaultId)) {
      throw new Error('The vault password is incorrect.');
    }

    runtimeState = { key, metadata };
    return getStatus();
  }

  function lock() {
    runtimeState = null;
  }

  async function saveCredential(input: SaveApiKeyVaultCredentialInput): Promise<ApiKeyVaultCredentialMetadata> {
    const state = requireUnlockedState(runtimeState);
    const id = normalizeCredentialId(input.id);
    const label = normalizeLabel(input.label, id);
    const scope = normalizeScope(input.scope ?? inferApiKeyCredentialScope(id));
    const existing = await getStoredApiKeyCredential(id);
    const now = new Date().toISOString();
    const payload: EncryptedCredentialPayload = {
      id,
      label,
      scope,
      providerId: normalizeOptionalString(input.providerId),
      metadata: input.metadata,
      apiKey: input.apiKey,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const iv = randomBytes(AES_GCM_IV_BYTES);
    const ciphertext = await encryptJson(state.key, payload, iv, credentialAdditionalData(state.metadata.vaultId, id));
    const record: StoredApiKeyCredentialRecord = {
      id,
      label,
      scope,
      providerId: payload.providerId,
      metadata: payload.metadata,
      iv,
      ciphertext,
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
    };

    await putStoredApiKeyCredential(record);
    return credentialRecordMetadata(record);
  }

  async function loadCredential(id: ApiKeyVaultCredentialId): Promise<ApiKeyVaultCredential> {
    const state = requireUnlockedState(runtimeState);
    const normalizedId = normalizeCredentialId(id);
    const record = await getStoredApiKeyCredential(normalizedId);
    if (!record) {
      throw new Error('Saved API key was not found.');
    }

    const payload = await decryptJson<EncryptedCredentialPayload>(
      state.key,
      record.ciphertext,
      record.iv,
      credentialAdditionalData(state.metadata.vaultId, normalizedId),
    );
    if (payload.id !== record.id) {
      throw new Error('Saved API key payload did not match its record.');
    }

    return {
      id: payload.id,
      label: payload.label,
      scope: payload.scope,
      providerId: payload.providerId,
      metadata: payload.metadata,
      apiKey: payload.apiKey,
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
    };
  }

  async function deleteCredential(id: ApiKeyVaultCredentialId): Promise<void> {
    requireUnlockedState(runtimeState);
    await deleteStoredApiKeyCredential(normalizeCredentialId(id));
  }

  async function listCredentials(): Promise<ApiKeyVaultCredentialMetadata[]> {
    return listStoredApiKeyCredentialMetadata();
  }

  async function clearVault(): Promise<void> {
    await clearApiKeyVault();
  }

  const session: ApiKeyVaultSession = {
    isUnlocked: () => Boolean(runtimeState),
    getStatus,
    create,
    unlock,
    lock,
    saveCredential,
    loadCredential,
    deleteCredential,
    listCredentials,
    clearVault,
  };

  activeVaultSessions.add(session);
  return session;
}

export function getSharedApiKeyVaultSession(): ApiKeyVaultSession {
  sharedApiKeyVaultSession ??= createApiKeyVaultSession();
  return sharedApiKeyVaultSession;
}

export async function createApiKeyVault(password: string, session = createApiKeyVaultSession()): Promise<ApiKeyVaultSession> {
  await session.create(password);
  return session;
}

export async function unlockApiKeyVault(password: string, session = createApiKeyVaultSession()): Promise<ApiKeyVaultSession> {
  await session.unlock(password);
  return session;
}

export function lockApiKeyVault(session: ApiKeyVaultSession): void {
  session.lock();
}

export function saveApiKeyVaultCredential(
  session: ApiKeyVaultSession,
  input: SaveApiKeyVaultCredentialInput,
): Promise<ApiKeyVaultCredentialMetadata> {
  return session.saveCredential(input);
}

export function loadApiKeyVaultCredential(
  session: ApiKeyVaultSession,
  id: ApiKeyVaultCredentialId,
): Promise<ApiKeyVaultCredential> {
  return session.loadCredential(id);
}

export function deleteApiKeyVaultCredential(session: ApiKeyVaultSession, id: ApiKeyVaultCredentialId): Promise<void> {
  return session.deleteCredential(id);
}

export function inferApiKeyCredentialScope(id: ApiKeyVaultCredentialId): ApiKeyVaultCredentialScope {
  const separatorIndex = id.indexOf(':');
  return separatorIndex > 0 ? id.slice(0, separatorIndex) : 'custom';
}

function assertUsablePassword(password: string) {
  if (password.length < 12) {
    throw new Error('Use at least 12 characters for the local vault password.');
  }
}

function requireUnlockedState(state: VaultRuntimeState | null): VaultRuntimeState {
  if (!state) {
    throw new Error('Unlock the local API key vault before using saved keys.');
  }
  return state;
}

async function deriveVaultKey(password: string, salt: ArrayBuffer, iterations: number) {
  const passwordMaterial = await crypto.subtle.importKey('raw', TEXT_ENCODER.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    passwordMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptJson(key: CryptoKey, value: unknown, iv: ArrayBuffer, additionalData: ArrayBuffer): Promise<ArrayBuffer> {
  return encryptText(key, JSON.stringify(value), iv, additionalData);
}

async function decryptJson<TResult>(
  key: CryptoKey,
  ciphertext: ArrayBuffer,
  iv: ArrayBuffer,
  additionalData: ArrayBuffer,
): Promise<TResult> {
  return JSON.parse(await decryptText(key, ciphertext, iv, additionalData)) as TResult;
}

async function encryptText(key: CryptoKey, text: string, iv: ArrayBuffer, additionalData: ArrayBuffer): Promise<ArrayBuffer> {
  return crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData,
    },
    key,
    encodeBuffer(text),
  );
}

async function decryptText(
  key: CryptoKey,
  ciphertext: ArrayBuffer,
  iv: ArrayBuffer,
  additionalData: ArrayBuffer,
): Promise<string> {
  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData,
      },
      key,
      ciphertext,
    );
    return TEXT_DECODER.decode(plaintext);
  } catch {
    throw new Error('The vault password is incorrect or the saved key could not be decrypted.');
  }
}

function verifierText(vaultId: string) {
  return `dexter-frame-api-key-vault:${vaultId}`;
}

function verifierAdditionalData(vaultId: string) {
  return encodeBuffer(`dexter-frame-api-key-vault-verifier:v1:${vaultId}`);
}

function credentialAdditionalData(vaultId: string, credentialId: ApiKeyVaultCredentialId) {
  return encodeBuffer(`dexter-frame-api-key-vault-credential:v1:${vaultId}:${credentialId}`);
}

function normalizeCredentialId(id: ApiKeyVaultCredentialId): ApiKeyVaultCredentialId {
  const normalizedId = id.trim();
  if (!normalizedId) {
    throw new Error('Saved API keys need a credential id.');
  }
  return normalizedId;
}

function normalizeScope(scope: ApiKeyVaultCredentialScope): ApiKeyVaultCredentialScope {
  const normalizedScope = scope.trim();
  if (!normalizedScope) {
    throw new Error('Saved API keys need a credential scope.');
  }
  return normalizedScope;
}

function normalizeLabel(label: string, id: ApiKeyVaultCredentialId) {
  return label.trim() || id;
}

function normalizeOptionalString(value: string | undefined) {
  const normalizedValue = value?.trim();
  return normalizedValue ? normalizedValue : undefined;
}

function credentialRecordMetadata(record: StoredApiKeyCredentialRecord): ApiKeyVaultCredentialMetadata {
  const { iv: _iv, ciphertext: _ciphertext, ...metadata } = record;
  return metadata;
}

function randomBytes(length: number): ArrayBuffer {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function encodeBuffer(value: string): ArrayBuffer {
  const bytes = TEXT_ENCODER.encode(value);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function createVaultId() {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return Array.from(new Uint8Array(randomBytes(16)))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
