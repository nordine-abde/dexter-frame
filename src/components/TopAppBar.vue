<script setup lang="ts">
import { FolderOpen, GitBranch, Save, Scissors, Trash2 } from '@lucide/vue';

defineProps<{
  projectName: string;
  canExport: boolean;
}>();

defineEmits<{
  split: [];
  delete: [];
  export: [];
  save: [];
  load: [];
}>();
</script>

<template>
  <header class="top-app-bar">
    <div class="top-app-left">
      <strong>Dexter Frame</strong>
      <span class="divider" />
      <span class="project-context">{{ projectName }}</span>

      <nav class="menu-strip" aria-label="Project menus">
        <button type="button">File</button>
        <button type="button">Edit</button>
        <button type="button">View</button>
        <button type="button">Timeline</button>
        <button type="button">Clip</button>
      </nav>
    </div>

    <div class="top-actions">
      <button class="icon-button" type="button" title="Project graph">
        <GitBranch :size="18" />
      </button>
      <button class="icon-button" type="button" title="Save project in browser" @click="$emit('save')">
        <Save :size="18" />
      </button>
      <button class="icon-button" type="button" title="Load saved browser project" @click="$emit('load')">
        <FolderOpen :size="18" />
      </button>
      <button class="icon-button" type="button" title="Split selected clip" @click="$emit('split')">
        <Scissors :size="18" />
      </button>
      <button class="icon-button" type="button" title="Delete selected clip" @click="$emit('delete')">
        <Trash2 :size="18" />
      </button>
      <button class="primary-action" type="button" :disabled="!canExport" @click="$emit('export')">Export</button>
    </div>
  </header>
</template>
