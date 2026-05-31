<script setup lang="ts">
import { FolderOpen, GitBranch, Save, Scissors, Trash2 } from '@lucide/vue';

import type { WorkspacePresetDefinition, WorkspacePresetId, WorkspaceSectionDefinition, WorkspaceSectionId } from '../workspace/layout';

defineProps<{
  projectName: string;
  canExport: boolean;
  workspaceSections: readonly WorkspaceSectionDefinition[];
  visibleSections: readonly WorkspaceSectionId[];
  workspacePresets: readonly WorkspacePresetDefinition[];
}>();

defineEmits<{
  newProject: [];
  openProjects: [];
  split: [];
  delete: [];
  newLayer: [];
  deleteLayer: [];
  export: [];
  save: [];
  load: [];
  toggleSection: [id: WorkspaceSectionId, visible: boolean];
  applyPreset: [id: WorkspacePresetId];
}>();
</script>

<template>
  <header class="top-app-bar">
    <div class="top-app-left">
      <strong>Dexter Frame</strong>
      <span class="divider" />
      <span class="project-context">{{ projectName }}</span>

      <nav class="menu-strip" aria-label="Project menus">
        <div class="menu-item">
          <button type="button" aria-haspopup="menu">File</button>
          <div class="menu-popover" role="menu">
            <button class="menu-command" type="button" role="menuitem" @click="$emit('newProject')">New Project</button>
            <button class="menu-command" type="button" role="menuitem" @click="$emit('openProjects')">Open Projects</button>
            <div class="menu-divider" />
            <button class="menu-command" type="button" role="menuitem" @click="$emit('save')">Save</button>
            <button class="menu-command" type="button" role="menuitem" @click="$emit('load')">Load Saved Project</button>
            <div class="menu-divider" />
            <button class="menu-command" type="button" role="menuitem" :disabled="!canExport" @click="$emit('export')">Export</button>
          </div>
        </div>
        <div class="menu-item">
          <button type="button" aria-haspopup="menu">View</button>
          <div class="menu-popover" role="menu">
            <div class="menu-section-label">Sections</div>
            <label v-for="section in workspaceSections" :key="section.id" class="menu-check-item" role="menuitemcheckbox">
              <input
                type="checkbox"
                :checked="visibleSections.includes(section.id)"
                @change="$emit('toggleSection', section.id, ($event.target as HTMLInputElement).checked)"
              />
              <span>{{ section.label }}</span>
            </label>

            <div class="menu-divider" />
            <div class="menu-section-label">Presets</div>
            <button
              v-for="preset in workspacePresets"
              :key="preset.id"
              class="menu-command"
              type="button"
              role="menuitem"
              @click="$emit('applyPreset', preset.id)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>
        <div class="menu-item">
          <button type="button" aria-haspopup="menu">Timeline</button>
          <div class="menu-popover" role="menu">
            <button class="menu-command" type="button" role="menuitem" @click="$emit('newLayer')">New Layer</button>
            <button class="menu-command" type="button" role="menuitem" @click="$emit('deleteLayer')">Delete Layer</button>
            <div class="menu-divider" />
            <button class="menu-command" type="button" role="menuitem" @click="$emit('split')">Split Selected Clip</button>
            <button class="menu-command" type="button" role="menuitem" @click="$emit('delete')">Delete Selected Clip</button>
          </div>
        </div>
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
