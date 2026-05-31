import { createRouter, createWebHistory } from 'vue-router';

import EditorView from './views/EditorView.vue';
import ProjectsView from './views/ProjectsView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/projects',
    },
    {
      path: '/projects',
      name: 'projects',
      component: ProjectsView,
    },
    {
      path: '/project/:id',
      name: 'project',
      component: EditorView,
      props: true,
    },
    {
      path: '/fast-ai-clip-maker/:id',
      name: 'fast-ai-clip-maker',
      component: EditorView,
      props: true,
    },
  ],
});
