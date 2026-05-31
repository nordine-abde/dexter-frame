<script setup lang="ts">
import { Copy, FolderOpen, RefreshCw, Trash2 } from '@lucide/vue';

import type { ProjectId } from '../engine';
import type { SavedProjectSummary } from '../storage/project-store';
import { formatDuration } from '../utils/timecode';

defineProps<{
  projects: readonly SavedProjectSummary[];
  activeProjectId: ProjectId;
  loading: boolean;
  error: string | null;
}>();

const emit = defineEmits<{
  refresh: [];
  open: [projectId: ProjectId];
  duplicate: [projectId: ProjectId];
  delete: [projectId: ProjectId];
}>();

function formatUpdatedAt(value: string) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    return 'Unknown';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp);
}

function formatProjectStats(project: SavedProjectSummary) {
  return `${project.assetCount} assets · ${project.clipCount} clips · ${project.transcriptCount} transcripts`;
}
</script>

<template>
  <section class="panel project-library-panel">
    <header class="panel-header">
      <h2>Projects</h2>
      <button class="icon-button small" type="button" title="Refresh saved projects" :disabled="loading" @click="emit('refresh')">
        <RefreshCw :class="{ spin: loading }" :size="15" />
      </button>
    </header>

    <div v-if="error" class="project-library-error">
      {{ error }}
    </div>

    <div v-if="projects.length === 0 && !loading" class="empty-state project-library-empty">
      <p>No saved browser projects.</p>
    </div>

    <div v-else class="project-list">
      <article
        v-for="savedProject in projects"
        :key="savedProject.id"
        class="project-list-item"
        :class="{ active: savedProject.projectId === activeProjectId }"
      >
        <div class="project-list-cover" :class="{ placeholder: !savedProject.coverImageDataUrl }" aria-hidden="true">
          <img v-if="savedProject.coverImageDataUrl" :src="savedProject.coverImageDataUrl" alt="" loading="lazy" />
          <span v-else>Cover</span>
        </div>

        <div class="project-list-main">
          <strong>{{ savedProject.name }}</strong>
          <span>{{ formatUpdatedAt(savedProject.updatedAt) }}</span>
        </div>

        <div class="project-list-meta">
          <span>{{ formatProjectStats(savedProject) }}</span>
          <span>{{ formatDuration(savedProject.duration) }}</span>
        </div>

        <div class="project-list-actions">
          <button
            class="secondary-action compact"
            type="button"
            :disabled="loading || savedProject.projectId === activeProjectId"
            title="Open project"
            @click="emit('open', savedProject.id)"
          >
            <FolderOpen :size="14" />
            <span>Open</span>
          </button>
          <button
            class="icon-button small"
            type="button"
            :disabled="loading"
            title="Duplicate project"
            @click="emit('duplicate', savedProject.id)"
          >
            <Copy :size="14" />
          </button>
          <button
            class="icon-button small danger"
            type="button"
            :disabled="loading || savedProject.projectId === activeProjectId"
            title="Delete project"
            @click="emit('delete', savedProject.id)"
          >
            <Trash2 :size="14" />
          </button>
        </div>
      </article>
    </div>
  </section>
</template>
