<script setup lang="ts">
import { computed } from 'vue';
import { KeyRound, Save } from '@lucide/vue';

import type {
  AiTokenCostPerMillion,
  ChatCompletionsProviderId,
  ChatCompletionsProviderPreset,
} from '../ai/chat-completions-presets';

const CUSTOM_MODEL_VALUE = '__custom_model__';

const props = withDefaults(
  defineProps<{
    aiEditProviderId: ChatCompletionsProviderId | string;
    aiEditProviderPresets: readonly ChatCompletionsProviderPreset[];
    aiEditBaseUrl: string;
    aiEditModel: string;
    aiEditApiKey: string;
    disabled?: boolean;
    isAiEditVaultUnlocked?: boolean;
    canSaveAiEditApiKeyToVault?: boolean;
  }>(),
  {
    disabled: false,
    isAiEditVaultUnlocked: false,
    canSaveAiEditApiKeyToVault: false,
  },
);

const emit = defineEmits<{
  'update:aiEditProviderId': [providerId: ChatCompletionsProviderId | string];
  'update:aiEditBaseUrl': [baseUrl: string];
  'update:aiEditModel': [model: string];
  'update:aiEditApiKey': [apiKey: string];
  openApiKeyVault: [];
  saveAiEditApiKeyToVault: [];
}>();

const selectedProvider = computed(
  () => props.aiEditProviderPresets.find((provider) => provider.id === props.aiEditProviderId) ?? props.aiEditProviderPresets[0] ?? null,
);
const modelPresets = computed(() => selectedProvider.value?.models ?? []);
const selectedKnownModel = computed(() => modelPresets.value.find((model) => model.id === props.aiEditModel) ?? null);
const modelSelectValue = computed(() => selectedKnownModel.value?.id ?? CUSTOM_MODEL_VALUE);
const showCustomModelInput = computed(() => selectedKnownModel.value === null);
const tokenCountingLabel = computed(() => {
  const counters = selectedKnownModel.value?.tokenCounting ?? selectedProvider.value?.tokenCounting ?? [];
  const labels = counters.map((counter) => counter.label).filter(Boolean);
  return labels.length > 0 ? labels.join(' / ') : 'Fallback estimate';
});
const limitItems = computed(() => {
  const model = selectedKnownModel.value;
  const provider = selectedProvider.value;
  const items: string[] = [];
  const contextWindow = model?.contextWindowTokens ?? provider?.defaultContextWindowTokens;
  if (contextWindow) {
    items.push(`Context ${formatTokens(contextWindow)}`);
  }
  if (model?.maxInputTokens) {
    items.push(`Input ${formatTokens(model.maxInputTokens)}`);
  }
  if (model?.maxOutputTokens) {
    items.push(`Output ${formatTokens(model.maxOutputTokens)}`);
  }
  const costLabel = formatCosts(model?.costsPerMillionTokens);
  if (costLabel) {
    items.push(costLabel);
  }
  return items;
});

function updateModelSelect(value: string) {
  emit('update:aiEditModel', value === CUSTOM_MODEL_VALUE ? '' : value);
}

function formatTokens(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function formatCostValue(value: string | number | undefined) {
  if (value === undefined) {
    return '';
  }
  return typeof value === 'number' ? `$${value}` : `$${value}`;
}

function formatCosts(costs: AiTokenCostPerMillion | undefined) {
  if (!costs) {
    return '';
  }

  const parts = [
    costs.input !== undefined ? `${formatCostValue(costs.input)} in` : '',
    costs.cachedInput !== undefined ? `${formatCostValue(costs.cachedInput)} cached` : '',
    costs.output !== undefined ? `${formatCostValue(costs.output)} out` : '',
  ].filter(Boolean);

  return parts.length > 0 ? `${parts.join(' / ')} per 1M` : costs.notes ?? '';
}
</script>

<template>
  <label class="export-field compact">
    <span>Provider</span>
    <select
      :value="aiEditProviderId"
      :disabled="disabled"
      @change="emit('update:aiEditProviderId', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="provider in aiEditProviderPresets" :key="provider.id" :value="provider.id">
        {{ provider.label }}
      </option>
    </select>
  </label>

  <label class="export-field compact">
    <span>Model</span>
    <select :value="modelSelectValue" :disabled="disabled" @change="updateModelSelect(($event.target as HTMLSelectElement).value)">
      <option v-for="model in modelPresets" :key="model.id" :value="model.id">
        {{ model.label }}
      </option>
      <option :value="CUSTOM_MODEL_VALUE">Custom model...</option>
    </select>
  </label>

  <label v-if="showCustomModelInput" class="export-field compact full">
    <span>Custom model</span>
    <input
      class="text-control"
      type="text"
      spellcheck="false"
      :value="aiEditModel"
      :disabled="disabled"
      @input="emit('update:aiEditModel', ($event.target as HTMLInputElement).value)"
    />
  </label>

  <div class="llm-metadata-note full">
    <span>Token estimate: {{ tokenCountingLabel }}. Provider usage is final.</span>
    <small v-if="limitItems.length > 0">{{ limitItems.join(' · ') }}</small>
  </div>

  <label class="export-field compact full">
    <span>Endpoint</span>
    <input
      class="text-control"
      type="url"
      spellcheck="false"
      :value="aiEditBaseUrl"
      :disabled="disabled"
      @input="emit('update:aiEditBaseUrl', ($event.target as HTMLInputElement).value)"
    />
  </label>

  <label class="export-field compact">
    <span>API key</span>
    <input
      class="text-control"
      type="password"
      autocomplete="off"
      spellcheck="false"
      :value="aiEditApiKey"
      :disabled="disabled"
      @input="emit('update:aiEditApiKey', ($event.target as HTMLInputElement).value)"
    />
  </label>

  <div class="llm-key-actions">
    <button class="secondary-action compact transcription-vault-action" type="button" :disabled="disabled" @click="emit('openApiKeyVault')">
      <KeyRound :size="14" />
      <span>Vault</span>
    </button>
    <button
      v-if="isAiEditVaultUnlocked"
      class="secondary-action compact transcription-vault-action"
      type="button"
      title="Save current provider key to vault"
      :disabled="disabled || !canSaveAiEditApiKeyToVault"
      @click="emit('saveAiEditApiKeyToVault')"
    >
      <Save :size="14" />
      <span>Save</span>
    </button>
  </div>
</template>

<style scoped>
.llm-metadata-note {
  display: grid;
  gap: 3px;
  padding: 8px 10px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 6px;
  color: #cbd5e1;
  background: rgba(15, 23, 42, 0.24);
  font-size: 0.76rem;
  line-height: 1.35;
}

.llm-metadata-note small {
  color: #94a3b8;
  font-size: 0.72rem;
}

.llm-key-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 8px;
}
</style>
