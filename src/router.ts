import { createRouter, createWebHistory } from 'vue-router';

const EditorView = () => import('./views/EditorView.vue');
const ProjectsView = () => import('./views/ProjectsView.vue');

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
      path: '/project/new-project',
      name: 'project-new',
      component: EditorView,
      props: true,
    },
    {
      path: '/project/:id',
      name: 'project',
      component: EditorView,
      props: true,
    },
    {
      path: '/fast-ai-clip-maker/new-project',
      name: 'fast-ai-clip-maker-new',
      component: EditorView,
      props: true,
    },
    {
      path: '/fast-ai-clip-maker/:id',
      name: 'fast-ai-clip-maker',
      component: EditorView,
      props: true,
    },
    {
      path: '/fast-ai-editor/new-project',
      name: 'fast-ai-editor-new',
      component: EditorView,
      props: true,
    },
    {
      path: '/fast-ai-editor/:id',
      name: 'fast-ai-editor',
      component: EditorView,
      props: true,
    },
  ],
});
