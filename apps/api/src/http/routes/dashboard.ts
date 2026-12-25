import type { Express } from 'express'
import type { DashboardController } from '../controllers/dashboard'

/** The read routes. On the app itself: a router would answer OPTIONS on its own. */
export function dashboardRoutes(app: Express, controller: DashboardController) {
  app.get('/api/meta', controller.meta)
  app.get('/api/quota', controller.quota)
  app.get('/api/overview', controller.overview)
  app.get('/api/agents', controller.agents)
  app.get('/api/defects', controller.defects)
  app.get('/api/learnings', controller.learnings)
  app.get('/api/skills', controller.skills)
  app.get('/api/sessions', controller.sessions)
  app.get('/api/sessions/:id', controller.session)
}
