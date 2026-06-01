<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue';
import { Bot, Captions, Clapperboard, FolderOpen, Plus, RefreshCw, Scissors, Sparkles, Trash2 } from '@lucide/vue';
import { useRouter } from 'vue-router';

import {
  type ProjectId,
  type ProjectWorkspaceType,
} from '../engine';
import {
  deleteProjectFromBrowser,
  listProjectsFromBrowser,
  type SavedProjectSummary,
} from '../storage/project-store';
import { formatDuration } from '../utils/timecode';

const router = useRouter();
const projects = ref<SavedProjectSummary[]>([]);
const loading = ref(false);
const creatingType = ref<ProjectWorkspaceType | null>(null);
const showNewProject = ref(false);
const error = ref<string | null>(null);
const busy = computed(() => loading.value || creatingType.value !== null);

interface WorkspaceTypeOption {
  readonly id: ProjectWorkspaceType;
  readonly label: string;
  readonly summary: string;
  readonly icon: Component;
}

const standardWorkspaceTypeOptions: readonly WorkspaceTypeOption[] = [
  {
    id: 'editing',
    label: 'Editing',
    summary: 'Manual cutting, timeline assembly, preview, and export.',
    icon: Clapperboard,
  },
  {
    id: 'ai editing',
    label: 'AI Editing',
    summary: 'Start in transcript tools for prompt-assisted rough cuts.',
    icon: Bot,
  },
  {
    id: 'captions',
    label: 'Captions',
    summary: 'Start in transcription for captions and subtitle export.',
    icon: Captions,
  },
  {
    id: 'clipping',
    label: 'Clipping',
    summary: 'Start in clips for short-form candidate generation.',
    icon: Scissors,
  },
];

const fastWorkspaceTypeOptions: readonly WorkspaceTypeOption[] = [
  {
    id: 'fast ai clip maker',
    label: 'Fast AI Clip Maker',
    summary: 'Guided vertical clip generation, review, and export.',
    icon: Sparkles,
  },
  {
    id: 'fast ai editor',
    label: 'Fast AI Editor',
    summary: 'Fast prompt-assisted editing foundation for source-led projects.',
    icon: Bot,
  },
];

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

async function openProject(savedProject: SavedProjectSummary) {
  await router.push({ name: routeNameForWorkspaceType(savedProject.workspaceType), params: { id: savedProject.id } });
}

async function createProject(workspaceType: ProjectWorkspaceType) {
  creatingType.value = workspaceType;
  error.value = null;

  try {
    await router.push({ name: newRouteNameForWorkspaceType(workspaceType), query: { 'workspace-type': workspaceType } });
  } catch (createError) {
    error.value = errorMessage(createError);
  } finally {
    creatingType.value = null;
  }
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

function routeNameForWorkspaceType(workspaceType: ProjectWorkspaceType | undefined) {
  switch (workspaceType) {
    case 'fast ai clip maker':
      return 'fast-ai-clip-maker';
    case 'fast ai editor':
      return 'fast-ai-editor';
    default:
      return 'project';
  }
}

function newRouteNameForWorkspaceType(workspaceType: ProjectWorkspaceType) {
  switch (workspaceType) {
    case 'fast ai clip maker':
      return 'fast-ai-clip-maker-new';
    case 'fast ai editor':
      return 'fast-ai-editor-new';
    default:
      return 'project-new';
  }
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
      <button class="primary-action projects-new-action" type="button" :disabled="busy" @click="showNewProject = !showNewProject">
        <Plus :size="15" />
        <span>New Project</span>
      </button>
      <button class="secondary-action compact" type="button" :disabled="busy" @click="refreshProjects()">
        <RefreshCw :class="{ spin: loading }" :size="15" />
        <span>Refresh</span>
      </button>
    </header>

    <section class="projects-content" aria-label="Saved projects">
      <div v-if="error" class="project-library-error">
        {{ error }}
      </div>

      <section v-if="showNewProject || projects.length === 0" class="new-project-panel" aria-label="New project start mode">
        <div class="new-project-heading">
          <span>New Project</span>
          <h2>Choose a starting point</h2>
        </div>

        <section class="workspace-type-section" aria-label="Full editor presets">
          <div class="workspace-type-section-heading">
            <span>Full editor presets</span>
          </div>

          <div class="workspace-type-grid">
            <button
              v-for="option in standardWorkspaceTypeOptions"
              :key="option.id"
              class="workspace-type-card"
              type="button"
              :disabled="busy"
              @click="createProject(option.id)"
            >
              <component :is="option.icon" :size="22" />
              <strong>{{ option.label }}</strong>
              <span>{{ option.summary }}</span>
              <small v-if="creatingType === option.id">Opening...</small>
            </button>
          </div>
        </section>

        <section class="workspace-type-section" aria-label="Fast modes">
          <div class="workspace-type-section-heading">
            <span>Fast modes</span>
          </div>

          <div class="workspace-type-grid fast-mode-grid">
            <button
              v-for="option in fastWorkspaceTypeOptions"
              :key="option.id"
              class="workspace-type-card fast-mode-card"
              type="button"
              :disabled="busy"
              @click="createProject(option.id)"
            >
              <component :is="option.icon" :size="22" />
              <strong>{{ option.label }}</strong>
              <span>{{ option.summary }}</span>
              <small v-if="creatingType === option.id">Opening...</small>
            </button>
          </div>
        </section>
      </section>

      <div v-if="projects.length === 0 && !loading" class="empty-state projects-empty">
        <p>No saved browser projects.</p>
      </div>

      <div v-else class="projects-grid">
        <article v-for="savedProject in projects" :key="savedProject.id" class="project-card">
          <div class="project-card-cover" :class="{ placeholder: !savedProject.coverImageDataUrl }" aria-hidden="true">
            <img v-if="savedProject.coverImageDataUrl" :src="savedProject.coverImageDataUrl" alt="" loading="lazy" />
            <span v-else>Cover</span>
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
            <button class="primary-action project-open-action" type="button" :disabled="busy" @click="openProject(savedProject)">
              <FolderOpen :size="15" />
              <span>Open</span>
            </button>
            <button class="icon-button danger" type="button" :disabled="busy" title="Delete project" @click="deleteProject(savedProject.id)">
              <Trash2 :size="16" />
            </button>
          </div>
        </article>
      </div>
    </section>
  </main>
</template>
