import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'

export const SECTIONS = [
  { path: '/', name: 'overview', title: 'Resumen' },
  { path: '/agentes', name: 'agents', title: 'Agentes' },
  { path: '/skills', name: 'skills', title: 'Skills' },
  { path: '/calidad', name: 'quality', title: 'Calidad' },
  { path: '/sesiones', name: 'sessions', title: 'Sesiones' },
] as const

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const sessions = () => import('./views/SessionsView.vue')
  return createRouter({
    history,
    routes: [
      { path: '/', component: () => import('./views/OverviewView.vue'), meta: { section: '/' } },
      { path: '/agentes', component: () => import('./views/AgentsView.vue'), meta: { section: '/agentes' } },
      { path: '/skills', component: () => import('./views/SkillsView.vue'), meta: { section: '/skills' } },
      { path: '/calidad', component: () => import('./views/QualityView.vue'), meta: { section: '/calidad' } },
      { path: '/sesiones/:id?', component: sessions, meta: { section: '/sesiones' } },
      { path: '/:rest(.*)*', redirect: ({ query }) => ({ path: '/', query }) },
    ],
    scrollBehavior: (to, from) => (to.path === from.path ? false : { top: 0 }),
  })
}
