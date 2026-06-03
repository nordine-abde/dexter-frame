<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { KeyRound, Lock, Save, ShieldAlert, Trash2, Unlock, X } from '@lucide/vue';

import {
  inferApiKeyCredentialScope,
  type ApiKeyVaultCredentialId,
  type ApiKeyVaultCredentialMetadata,
  type ApiKeyVaultCredentialMetadataMap,
  type ApiKeyVaultCredentialTarget,
} from '../security/key-vault';

const props = withDefaults(
  defineProps<{
    open: boolean;
    hasVault: boolean;
    isUnlocked: boolean;
    credentials: readonly ApiKeyVaultCredentialMetadata[];
    currentApiKey: string;
    currentCredentialId: ApiKeyVaultCredentialId;
    currentCredentialLabel: string;
    currentCredentialScope?: string;
    currentCredentialProviderId?: string;
    currentCredentialMetadata?: ApiKeyVaultCredentialMetadataMap;
    busy?: boolean;
    error?: string | null;
    title?: string;
    description?: string;
  }>(),
  {
    currentCredentialScope: undefined,
    currentCredentialProviderId: undefined,
    currentCredentialMetadata: undefined,
    busy: false,
    error: null,
    title: 'API key vault',
    description: 'Save provider keys locally when you want to reuse them without pasting them again.',
  },
);

const emit = defineEmits<{
  close: [];
  createVault: [password: string];
  unlockVault: [password: string];
  lockVault: [];
  clearVault: [];
  saveCurrentKey: [credential: ApiKeyVaultCredentialTarget];
  useSavedKey: [id: ApiKeyVaultCredentialId];
  deleteSavedKey: [id: ApiKeyVaultCredentialId];
}>();

const password = ref('');
const confirmPassword = ref('');
const saveLabel = ref('');

const normalizedCurrentId = computed(() => props.currentCredentialId.trim());
const normalizedCurrentScope = computed(() =>
  (props.currentCredentialScope?.trim() || inferApiKeyCredentialScope(normalizedCurrentId.value)) as string,
);
const saveTargetLabel = computed(() => props.currentCredentialProviderId?.trim() || normalizedCurrentId.value);
const canCreateVault = computed(() => password.value.length >= 12 && password.value === confirmPassword.value && !props.busy);
const canUnlockVault = computed(() => password.value.length > 0 && !props.busy);
const canSaveCurrentKey = computed(() => props.isUnlocked && normalizedCurrentId.value.length > 0 && props.currentApiKey.trim().length > 0 && !props.busy);
const passwordHelp = computed(() => {
  if (!password.value) {
    return 'Use a unique password with at least 12 characters.';
  }
  if (password.value.length < 12) {
    return 'Password is too short for the local vault.';
  }
  if (!props.hasVault && password.value !== confirmPassword.value) {
    return 'Passwords do not match.';
  }
  return 'Dexter Frame cannot recover this password if it is lost.';
});

watch(
  () => props.open,
  (open) => {
    if (!open) {
      password.value = '';
      confirmPassword.value = '';
      return;
    }
    saveLabel.value = props.currentCredentialLabel;
  },
);

watch(
  () => props.currentCredentialLabel,
  (label) => {
    if (props.open) {
      saveLabel.value = label;
    }
  },
);

function createVault() {
  if (canCreateVault.value) {
    emit('createVault', password.value);
  }
}

function unlockVault() {
  if (canUnlockVault.value) {
    emit('unlockVault', password.value);
  }
}

function saveCurrentKey() {
  if (!canSaveCurrentKey.value) {
    return;
  }

  emit('saveCurrentKey', {
    id: normalizedCurrentId.value,
    label: saveLabel.value.trim() || props.currentCredentialLabel || normalizedCurrentId.value,
    scope: normalizedCurrentScope.value,
    providerId: props.currentCredentialProviderId,
    metadata: props.currentCredentialMetadata,
  });
}

function formatCredentialDate(value: string) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed);
}
</script>

<template>
  <div v-if="open" class="api-key-vault-backdrop" role="dialog" aria-modal="true" aria-labelledby="api-key-vault-title">
    <section class="api-key-vault-dialog">
      <header class="api-key-vault-header">
        <div>
          <p class="api-key-vault-kicker">Local encrypted storage</p>
          <h2 id="api-key-vault-title">{{ title }}</h2>
          <p>{{ description }}</p>
        </div>
        <button class="icon-button" type="button" title="Close API key vault" :disabled="busy" @click="emit('close')">
          <X :size="18" />
        </button>
      </header>

      <div class="api-key-vault-warning">
        <ShieldAlert :size="18" />
        <p>
          Keys are encrypted on this device with your password. Forgotten passwords and saved keys cannot be recovered.
          Unlocking makes keys available in browser memory until the vault is locked, the tab reloads, or the tab closes.
        </p>
      </div>

      <p v-if="error" class="api-key-vault-error">{{ error }}</p>

      <form v-if="!hasVault" class="api-key-vault-form" @submit.prevent="createVault">
        <div class="api-key-vault-section-title">
          <Lock :size="16" />
          <h3>Create vault</h3>
        </div>
        <label class="api-key-vault-field">
          <span>Password</span>
          <input v-model="password" type="password" autocomplete="new-password" :disabled="busy" />
        </label>
        <label class="api-key-vault-field">
          <span>Confirm password</span>
          <input v-model="confirmPassword" type="password" autocomplete="new-password" :disabled="busy" />
        </label>
        <p class="api-key-vault-help">{{ passwordHelp }}</p>
        <button class="primary-action" type="submit" :disabled="!canCreateVault">
          <Lock :size="16" />
          Create vault
        </button>
      </form>

      <form v-else-if="!isUnlocked" class="api-key-vault-form" @submit.prevent="unlockVault">
        <div class="api-key-vault-section-title">
          <Unlock :size="16" />
          <h3>Unlock vault</h3>
        </div>
        <label class="api-key-vault-field">
          <span>Password</span>
          <input v-model="password" type="password" autocomplete="current-password" :disabled="busy" />
        </label>
        <p class="api-key-vault-help">{{ passwordHelp }}</p>
        <button class="primary-action" type="submit" :disabled="!canUnlockVault">
          <Unlock :size="16" />
          Unlock vault
        </button>
      </form>

      <div v-else class="api-key-vault-unlocked">
        <section class="api-key-vault-form">
          <div class="api-key-vault-section-title">
            <Save :size="16" />
            <h3>Save current key</h3>
          </div>
          <label class="api-key-vault-field">
            <span>Label</span>
            <input v-model="saveLabel" type="text" autocomplete="off" spellcheck="false" :disabled="busy" />
          </label>
          <dl class="api-key-vault-target">
            <div>
              <dt>Save target</dt>
              <dd>{{ saveTargetLabel }}</dd>
            </div>
            <div>
              <dt>Credential id</dt>
              <dd>{{ normalizedCurrentId }}</dd>
            </div>
            <div>
              <dt>Scope</dt>
              <dd>{{ normalizedCurrentScope }}</dd>
            </div>
          </dl>
          <p class="api-key-vault-help">This saves the current field value for the selected provider target.</p>
          <button class="primary-action" type="button" :disabled="!canSaveCurrentKey" @click="saveCurrentKey">
            <Save :size="16" />
            Save current key
          </button>
          <p v-if="!currentApiKey.trim()" class="api-key-vault-help">Enter an API key in the provider settings before saving it.</p>
        </section>

        <section class="api-key-vault-saved">
          <div class="api-key-vault-section-title">
            <KeyRound :size="16" />
            <h3>Saved keys</h3>
          </div>
          <p v-if="credentials.length === 0" class="api-key-vault-empty">No keys saved in this vault yet.</p>
          <ul v-else class="api-key-vault-list">
            <li v-for="credential in credentials" :key="credential.id">
              <div>
                <strong>{{ credential.label }}</strong>
                <span>{{ credential.id }} · {{ credential.scope }} · updated {{ formatCredentialDate(credential.updatedAt) }}</span>
              </div>
              <div class="api-key-vault-row-actions">
                <button class="secondary-action compact" type="button" :disabled="busy" @click="emit('useSavedKey', credential.id)">
                  <KeyRound :size="14" />
                  Use
                </button>
                <button class="icon-button danger small" type="button" title="Delete saved key" :disabled="busy" @click="emit('deleteSavedKey', credential.id)">
                  <Trash2 :size="14" />
                </button>
              </div>
            </li>
          </ul>
        </section>

        <footer class="api-key-vault-actions">
          <button class="secondary-action" type="button" :disabled="busy" @click="emit('lockVault')">
            <Lock :size="16" />
            Lock
          </button>
          <button class="secondary-action api-key-vault-danger" type="button" :disabled="busy" @click="emit('clearVault')">
            <Trash2 :size="16" />
            Clear vault
          </button>
        </footer>
      </div>
    </section>
  </div>
</template>

<style scoped>
.api-key-vault-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.64);
  backdrop-filter: blur(8px);
}

.api-key-vault-dialog {
  width: min(680px, 100%);
  max-height: min(780px, calc(100vh - 48px));
  overflow: auto;
  border: 1px solid #444656;
  border-radius: 8px;
  background: #131313;
  color: #e5e2e1;
  box-shadow: 0 28px 80px rgb(0 0 0 / 0.42);
}

.api-key-vault-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  padding: 22px 24px 18px;
  border-bottom: 1px solid #444656;
  background: #201f1f;
}

.api-key-vault-header h2,
.api-key-vault-section-title h3 {
  margin: 0;
}

.api-key-vault-header h2 {
  font-size: 1.2rem;
}

.api-key-vault-header p {
  margin: 6px 0 0;
  max-width: 52ch;
  color: #c5c5d9;
  line-height: 1.5;
}

.api-key-vault-kicker {
  margin: 0 0 4px;
  color: #bdc2ff;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0;
  text-transform: uppercase;
}

.api-key-vault-warning {
  display: flex;
  gap: 12px;
  margin: 18px 24px 0;
  padding: 12px;
  border: 1px solid rgba(189, 194, 255, 0.28);
  border-radius: 8px;
  background: rgba(189, 194, 255, 0.09);
  color: #e5e2e1;
}

.api-key-vault-warning p,
.api-key-vault-help,
.api-key-vault-empty {
  margin: 0;
  line-height: 1.45;
}

.api-key-vault-error {
  margin: 14px 24px 0;
  padding: 10px 12px;
  border: 1px solid rgba(248, 113, 113, 0.25);
  border-radius: 8px;
  background: rgba(127, 29, 29, 0.22);
  color: #fecaca;
}

.api-key-vault-form,
.api-key-vault-saved {
  display: grid;
  gap: 14px;
  margin: 18px 24px;
  padding: 16px;
  border: 1px solid #353534;
  border-radius: 8px;
  background: #201f1f;
}

.api-key-vault-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #e5e2e1;
}

.api-key-vault-field {
  display: grid;
  gap: 6px;
  color: #c5c5d9;
  font-size: 0.84rem;
}

.api-key-vault-field input {
  width: 100%;
  min-height: 36px;
  border: 1px solid #444656;
  border-radius: 6px;
  padding: 8px 10px;
  background: #1c1b1b;
  color: #e5e2e1;
}

.api-key-vault-help,
.api-key-vault-empty,
.api-key-vault-target {
  color: #c5c5d9;
  font-size: 0.82rem;
}

.api-key-vault-target {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
}

.api-key-vault-target div {
  min-width: 0;
}

.api-key-vault-target dt {
  color: #858599;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
}

.api-key-vault-target dd {
  overflow-wrap: anywhere;
  margin: 3px 0 0;
}

.api-key-vault-list {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.api-key-vault-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
  padding: 12px;
  border: 1px solid #353534;
  border-radius: 8px;
  background: #131313;
}

.api-key-vault-list strong,
.api-key-vault-list span {
  display: block;
}

.api-key-vault-list span {
  margin-top: 3px;
  color: #c5c5d9;
  font-size: 0.78rem;
  overflow-wrap: anywhere;
}

.api-key-vault-row-actions,
.api-key-vault-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.api-key-vault-actions {
  justify-content: space-between;
  margin: 0 24px 24px;
}

.api-key-vault-danger {
  color: #fecaca;
}

@media (max-width: 640px) {
  .api-key-vault-backdrop {
    padding: 12px;
  }

  .api-key-vault-header,
  .api-key-vault-list li,
  .api-key-vault-actions {
    align-items: stretch;
    flex-direction: column;
  }

  .api-key-vault-target {
    grid-template-columns: 1fr;
  }

  .api-key-vault-row-actions {
    justify-content: flex-end;
  }
}
</style>
