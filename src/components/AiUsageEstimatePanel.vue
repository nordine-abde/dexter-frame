<script setup lang="ts">
import { computed } from 'vue';
import { Calculator, Loader2 } from '@lucide/vue';

import type { AiUsageEstimateView } from '../ai/usage-estimate';

const props = withDefaults(
  defineProps<{
    estimate: AiUsageEstimateView | null;
    pending?: boolean;
    error?: string | null;
  }>(),
  {
    pending: false,
    error: null,
  },
);

const showPanel = computed(() => props.pending || props.estimate !== null || props.error !== null);
const chunkLabel = computed(() => {
  const estimate = props.estimate;
  if (!estimate) {
    return '-';
  }

  return estimate.chunkCount === 1 ? '1 chunk' : `${formatWholeNumber(estimate.chunkCount)} chunks`;
});
const callLabel = computed(() => {
  const estimate = props.estimate;
  if (!estimate) {
    return '-';
  }

  const base = estimate.totalCalls === 1 ? '1 call' : `${formatWholeNumber(estimate.totalCalls)} calls`;
  return estimate.optionalDedupCalls > 0 ? `${base} (+${estimate.optionalDedupCalls} dedup optional)` : base;
});
const costLabel = computed(() => {
  const estimate = props.estimate;
  if (!estimate) {
    return '-';
  }

  if (estimate.estimatedCostUsd !== undefined) {
    return `<= ${formatUsd(estimate.estimatedCostUsd)}`;
  }

  return estimate.costBasis === 'variable-pricing' ? 'Variable pricing' : 'Unavailable';
});
const detailLabel = computed(() => {
  const estimate = props.estimate;
  if (!estimate) {
    return props.pending ? 'Estimating context budget and chunks.' : null;
  }

  const parts = [
    `${formatWholeNumber(estimate.availableInputTokens)} input tokens available`,
    `${formatWholeNumber(estimate.contextWindowTokens)} context`,
  ];
  if (estimate.usesFallbackContextWindow) {
    parts.push('fallback context');
  }

  return parts.join(' · ');
});
const visibleWarnings = computed(() => props.estimate?.warnings.slice(0, 2) ?? []);

function formatWholeNumber(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
}

function formatUsd(value: number) {
  if (value < 0.01) {
    return `$${value.toFixed(4)}`;
  }

  if (value < 1) {
    return `$${value.toFixed(3)}`;
  }

  return `$${value.toFixed(2)}`;
}
</script>

<template>
  <div v-if="showPanel" class="ai-usage-estimate" :class="{ pending, error: Boolean(error) }">
    <div class="ai-usage-estimate-header">
      <div>
        <span>Run estimate</span>
        <strong>{{ estimate?.mode === 'chunked' ? 'Chunked request' : 'Single request' }}</strong>
      </div>
      <Loader2 v-if="pending" class="spin" :size="15" />
      <Calculator v-else :size="15" />
    </div>

    <p v-if="error" class="ai-usage-estimate-error">{{ error }}</p>

    <template v-else-if="estimate">
      <dl>
        <div>
          <dt>Input</dt>
          <dd>{{ formatWholeNumber(estimate.estimatedInputTokens) }}</dd>
        </div>
        <div>
          <dt>Output max</dt>
          <dd>{{ formatWholeNumber(estimate.estimatedMaxOutputTokens) }}</dd>
        </div>
        <div>
          <dt>Chunks</dt>
          <dd>{{ chunkLabel }}</dd>
        </div>
        <div>
          <dt>Calls</dt>
          <dd>{{ callLabel }}</dd>
        </div>
        <div>
          <dt>Cost</dt>
          <dd>{{ costLabel }}</dd>
        </div>
      </dl>

      <small>{{ detailLabel }}. Estimate only; provider usage is final.</small>
      <small v-if="estimate.costBasis !== 'calculated' && estimate.costNote">{{ estimate.costNote }}</small>
      <small v-for="warning in visibleWarnings" :key="warning" class="ai-usage-estimate-warning">{{ warning }}</small>
    </template>

    <small v-else>{{ detailLabel }}</small>
  </div>
</template>

<style scoped>
.ai-usage-estimate {
  display: grid;
  gap: 9px;
  border: 1px solid color-mix(in srgb, var(--accent-color, #60dda8) 24%, #444656);
  border-radius: 6px;
  background: color-mix(in srgb, var(--surface-1, #201f1f) 88%, var(--accent-color, #60dda8) 12%);
  padding: 10px;
}

.ai-usage-estimate-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--muted-text, #9aa0ad);
}

.ai-usage-estimate-header > div {
  display: grid;
  gap: 2px;
}

.ai-usage-estimate-header span,
.ai-usage-estimate dt,
.ai-usage-estimate small {
  color: var(--muted-text, #9aa0ad);
  font-size: 11px;
  font-weight: 700;
}

.ai-usage-estimate-header strong {
  color: var(--text-strong, #f1f1f5);
  font-size: 13px;
}

.ai-usage-estimate dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
  gap: 6px;
  margin: 0;
}

.ai-usage-estimate dl div {
  display: grid;
  min-width: 0;
  gap: 2px;
  border-radius: 4px;
  background: rgba(19, 19, 19, 0.34);
  padding: 7px;
}

.ai-usage-estimate dt,
.ai-usage-estimate dd {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-usage-estimate dd {
  margin: 0;
  color: var(--text-strong, #f1f1f5);
  font-size: 12px;
  font-weight: 800;
}

.ai-usage-estimate small {
  line-height: 1.35;
}

.ai-usage-estimate-error,
.ai-usage-estimate-warning {
  color: #ffb4a8;
}

.ai-usage-estimate-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.35;
}

</style>
