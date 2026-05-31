<script setup lang="ts">
import { ChevronLeft, ChevronRight, Minus, Plus } from '@lucide/vue';

import type { WorkspaceSectionId } from '../workspace/layout';

defineProps<{
  id: WorkspaceSectionId;
  title: string;
  canMoveEarlier: boolean;
  canMoveLater: boolean;
}>();

const emit = defineEmits<{
  moveEarlier: [id: WorkspaceSectionId];
  moveLater: [id: WorkspaceSectionId];
  resizeSmaller: [id: WorkspaceSectionId];
  resizeLarger: [id: WorkspaceSectionId];
}>();
</script>

<template>
  <section class="workspace-panel" :class="`workspace-panel-${id}`">
    <header class="panel-header workspace-panel-header">
      <h2>{{ title }}</h2>
      <div class="panel-control-group">
        <button class="icon-button small" type="button" title="Move earlier" :disabled="!canMoveEarlier" @click="emit('moveEarlier', id)">
          <ChevronLeft :size="15" />
        </button>
        <button class="icon-button small" type="button" title="Move later" :disabled="!canMoveLater" @click="emit('moveLater', id)">
          <ChevronRight :size="15" />
        </button>
        <span class="toolbar-separator" />
        <button class="icon-button small" type="button" title="Reduce section" @click="emit('resizeSmaller', id)">
          <Minus :size="14" />
        </button>
        <button class="icon-button small" type="button" title="Enlarge section" @click="emit('resizeLarger', id)">
          <Plus :size="14" />
        </button>
      </div>
    </header>
    <div class="workspace-panel-body">
      <slot />
    </div>
  </section>
</template>
