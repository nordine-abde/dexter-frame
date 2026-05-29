<script setup lang="ts">
import { computed } from 'vue';
import { MoreVertical, Trash2 } from '@lucide/vue';

import type { EditorAsset, EditorClip, TransformState } from '../types/editor';
import { formatBytes, formatDuration } from '../utils/timecode';

const props = defineProps<{
  clip: EditorClip | null;
  asset: EditorAsset | null;
}>();

const emit = defineEmits<{
  updateTransform: [transform: TransformState];
  updateAudio: [payload: { volume: number; muted: boolean }];
  deleteClip: [];
}>();

const transform = computed(() => props.clip?.transform ?? null);

function patchTransform(key: keyof TransformState, value: number) {
  if (!props.clip || !transform.value) {
    return;
  }

  emit('updateTransform', {
    ...transform.value,
    [key]: value,
  });
}

function patchCrop(key: 'cropTop' | 'cropRight' | 'cropBottom' | 'cropLeft', value: number) {
  if (!props.clip || !transform.value) {
    return;
  }

  const nextTransform = { ...transform.value };
  const oppositeKey = key === 'cropTop' ? 'cropBottom' : key === 'cropBottom' ? 'cropTop' : key === 'cropLeft' ? 'cropRight' : 'cropLeft';
  const maxValue = Math.max(0, 0.95 - nextTransform[oppositeKey]);
  nextTransform[key] = Math.min(Math.max(value, 0), maxValue);
  emit('updateTransform', nextTransform);
}

function patchVolume(volume: number) {
  if (!props.clip) {
    return;
  }

  emit('updateAudio', { volume, muted: props.clip.muted });
}

function patchMuted(muted: boolean) {
  if (!props.clip) {
    return;
  }

  emit('updateAudio', { volume: props.clip.volume, muted });
}
</script>

<template>
  <aside class="panel inspector-panel">
    <header class="panel-header">
      <h2>Inspector</h2>
      <button class="icon-button small" type="button" title="Inspector options">
        <MoreVertical :size="16" />
      </button>
    </header>

    <div v-if="clip && asset" class="inspector-content">
      <section class="property-section">
        <div class="section-title">
          <h3>Clip</h3>
          <button class="icon-button danger small" type="button" title="Delete clip" @click="emit('deleteClip')">
            <Trash2 :size="15" />
          </button>
        </div>
        <dl class="meta-list">
          <div>
            <dt>Name</dt>
            <dd>{{ clip.name }}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{{ asset.width && asset.height ? `${asset.width}x${asset.height}` : asset.kind }}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{{ formatDuration(asset.duration) }} · {{ formatBytes(asset.size) }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="transform" class="property-section">
        <div class="section-title">
          <h3>Transform</h3>
        </div>
        <div class="control-row">
          <label>Scale</label>
          <input
            class="range-control"
            type="range"
            min="0.25"
            max="3"
            step="0.01"
            :value="transform.scale"
            @input="patchTransform('scale', Number(($event.target as HTMLInputElement).value))"
          />
          <input
            class="numeric-control"
            type="number"
            step="0.01"
            :value="transform.scale"
            @input="patchTransform('scale', Number(($event.target as HTMLInputElement).value))"
          />
        </div>

        <div class="xy-grid">
          <label>
            <span>X</span>
            <input
              class="numeric-control"
              type="number"
              :value="transform.x"
              @input="patchTransform('x', Number(($event.target as HTMLInputElement).value))"
            />
          </label>
          <label>
            <span>Y</span>
            <input
              class="numeric-control"
              type="number"
              :value="transform.y"
              @input="patchTransform('y', Number(($event.target as HTMLInputElement).value))"
            />
          </label>
        </div>

        <div class="control-row">
          <label>Rotate</label>
          <input
            class="numeric-control wide"
            type="number"
            :value="transform.rotation"
            @input="patchTransform('rotation', Number(($event.target as HTMLInputElement).value))"
          />
        </div>
      </section>

      <section v-if="transform && clip.kind === 'video'" class="property-section">
        <div class="section-title">
          <h3>Crop</h3>
        </div>
        <div
          v-for="control in [
            { key: 'cropTop', label: 'Top' },
            { key: 'cropRight', label: 'Right' },
            { key: 'cropBottom', label: 'Bottom' },
            { key: 'cropLeft', label: 'Left' },
          ]"
          :key="control.key"
          class="control-row"
        >
          <label>{{ control.label }}</label>
          <input
            class="range-control"
            type="range"
            min="0"
            max="0.8"
            step="0.01"
            :value="transform[control.key as keyof TransformState]"
            @input="patchCrop(control.key as 'cropTop' | 'cropRight' | 'cropBottom' | 'cropLeft', Number(($event.target as HTMLInputElement).value))"
          />
          <input
            class="numeric-control"
            type="number"
            min="0"
            max="0.8"
            step="0.01"
            :value="transform[control.key as keyof TransformState]"
            @input="patchCrop(control.key as 'cropTop' | 'cropRight' | 'cropBottom' | 'cropLeft', Number(($event.target as HTMLInputElement).value))"
          />
        </div>
      </section>

      <section class="property-section">
        <div class="section-title">
          <h3>Audio</h3>
        </div>
        <label class="toggle-row">
          <span>Mute clip</span>
          <input type="checkbox" :checked="clip.muted" @change="patchMuted(($event.target as HTMLInputElement).checked)" />
        </label>
        <div class="control-row">
          <label>Volume</label>
          <input
            class="range-control"
            type="range"
            min="0"
            max="1.5"
            step="0.01"
            :value="clip.volume"
            @input="patchVolume(Number(($event.target as HTMLInputElement).value))"
          />
          <input
            class="numeric-control"
            type="number"
            min="0"
            max="1.5"
            step="0.01"
            :value="clip.volume"
            @input="patchVolume(Number(($event.target as HTMLInputElement).value))"
          />
        </div>
      </section>
    </div>

    <div v-else class="inspector-empty">
      <p>Select a timeline clip to edit transform and audio controls.</p>
    </div>
  </aside>
</template>
