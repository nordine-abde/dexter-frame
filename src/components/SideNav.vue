<script setup lang="ts">
import { CircleHelp, Clapperboard, FileText, Folder, Scissors, Settings } from '@lucide/vue';

type WorkspaceId = 'projects' | 'editor' | 'transcription' | 'clips';

defineProps<{
  activeWorkspace: WorkspaceId;
}>();

const emit = defineEmits<{
  workspaceChange: [workspace: WorkspaceId];
}>();

const navItems: readonly { id: WorkspaceId; label: string; title: string; icon: typeof Clapperboard }[] = [
  { id: 'projects', label: 'Projects', title: 'Projects', icon: Folder },
  { id: 'editor', label: 'Editor', title: 'Editor', icon: Clapperboard },
  { id: 'transcription', label: 'Transcription', title: 'Transcription', icon: FileText },
  { id: 'clips', label: 'Clips', title: 'Clips', icon: Scissors },
];
</script>

<template>
  <nav class="side-nav" aria-label="Primary">
    <div class="brand-mark" aria-label="Dexter Frame">DF</div>

    <div class="nav-group">
      <button
        v-for="item in navItems"
        :key="item.id"
        class="nav-button"
        :class="{ active: activeWorkspace === item.id }"
        type="button"
        :title="item.title"
        :aria-label="item.label"
        :aria-current="activeWorkspace === item.id ? 'page' : undefined"
        @click="emit('workspaceChange', item.id)"
      >
        <component :is="item.icon" :size="item.id === 'editor' ? 22 : 21" />
      </button>
    </div>

    <div class="nav-group nav-bottom">
      <button class="nav-button" type="button" title="Settings">
        <Settings :size="20" />
      </button>
      <button class="nav-button" type="button" title="Help">
        <CircleHelp :size="20" />
      </button>
    </div>
  </nav>
</template>
