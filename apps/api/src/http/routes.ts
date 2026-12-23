import type { Express } from 'express'
import type { Dashboard } from '../services/dashboard'
import { filtersOf } from './filters'

/** The read routes, and the 404 of everything else under /api. */
export function readRoutes(app: Express, dashboard: Dashboard) {
  app.get('/api/meta', async (_req, res) => {
    res.json(await dashboard.meta())
  })
  app.get('/api/quota', async (_req, res) => {
    res.json(await dashboard.quota())
  })
  app.get('/api/overview', async (req, res) => {
    res.json(await dashboard.overview(filtersOf(req)))
  })
  app.get('/api/agents', async (req, res) => {
    res.json(await dashboard.agents(filtersOf(req)))
  })
  app.get('/api/skills', async (req, res) => {
    res.json(await dashboard.skills(filtersOf(req)))
  })
  app.get('/api/sessions', async (req, res) => {
    res.json(await dashboard.sessions(filtersOf(req)))
  })
  app.get('/api/sessions/:id', async (req, res) => {
    const session = await dashboard.session(String(req.params.id))
    if (!session) {
      res.status(404).json({ error: 'not-found' })
      return
    }
    res.json(session)
  })
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not-found' })
  })
}
