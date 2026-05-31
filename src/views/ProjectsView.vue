<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { FolderOpen, RefreshCw, Trash2 } from '@lucide/vue';
import { useRouter } from 'vue-router';

import type { ProjectId } from '../engine';
import {
  deleteProjectFromBrowser,
  listProjectsFromBrowser,
  type SavedProjectSummary,
} from '../storage/project-store';
import { formatDuration } from '../utils/timecode';

const router = useRouter();
const projects = ref<SavedProjectSummary[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

onMounted(() => {
  void refreshProjects();
});

async function refreshProjects() {
  loading.value = true;
  error.value = null;
  try {
    projects.value = await listProjectsFromBrowser();
  } catch (refreshError) {
    error.value = errorMessage(refreshError);
  } finally {
    loading.value = false;
  }
}

async function openProject(projectId: ProjectId) {
  await router.push({ name: 'project', params: { id: projectId } });
}

async function deleteProject(projectId: ProjectId) {
  const savedProject = projects.value.find((project) => project.id === projectId);
  const projectName = savedProject?.name ?? 'this project';
  if (!window.confirm(`Delete "${projectName}" from this browser?`)) {
    return;
  }

  loading.value = true;
  error.value = null;
  try {
    await deleteProjectFromBrowser(projectId);
    projects.value = await listProjectsFromBrowser();
  } catch (deleteError) {
    error.value = errorMessage(deleteError);
  } finally {
    loading.value = false;
  }
}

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

function errorMessage(value: unknown) {
  return value instanceof Error ? value.message : 'Unable to load projects.';
}
</script>

<template>
  <main class="projects-view">
    <header class="projects-header">
      <div class="projects-brand" aria-label="Dexter Frame">DF</div>
      <div class="projects-title">
        <span>Dexter Frame</span>
        <h1>Projects</h1>
      </div>
      <button class="secondary-action compact" type="button" :disabled="loading" @click="refreshProjects()">
        <RefreshCw :class="{ spin: loading }" :size="15" />
        <span>Refresh</span>
      </button>
    </header>

    <section class="projects-content" aria-label="Saved projects">
      <div v-if="error" class="project-library-error">
        {{ error }}
      </div>

      <div v-if="projects.length === 0 && !loading" class="empty-state projects-empty">
        <p>No saved browser projects.</p>
      </div>

      <div v-else class="projects-grid">
        <article v-for="savedProject in projects" :key="savedProject.id" class="project-card">
          <div class="project-card-cover" aria-hidden="true">
            <span>Cover</span>
          </div>

          <div class="project-card-body">
            <div class="project-list-main">
              <strong>{{ savedProject.name }}</strong>
              <span>{{ formatUpdatedAt(savedProject.updatedAt) }}</span>
            </div>

            <div class="project-list-meta">
              <span>{{ formatProjectStats(savedProject) }}</span>
              <span>{{ formatDuration(savedProject.duration) }}</span>
            </div>
          </div>

          <div class="project-card-actions">
            <button class="primary-action project-open-action" type="button" :disabled="loading" @click="openProject(savedProject.id)">
              <FolderOpen :size="15" />
              <span>Open</span>
            </button>
            <button class="icon-button danger" type="button" :disabled="loading" title="Delete project" @click="deleteProject(savedProject.id)">
              <Trash2 :size="16" />
            </button>
          </div>
        </article>
      </div>
    </section>
  </main>
</template>
