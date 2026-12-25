import type { RequestHandler } from 'express'
import type { Dashboard } from '../../services/dashboard'
import { filtersOf } from '../filters'
import { notFound } from '../middleware/errors'

export function dashboardController(dashboard: Dashboard) {
  return {
    meta: async (_req, res) => {
      res.json(await dashboard.meta())
    },
    quota: async (_req, res) => {
      res.json(await dashboard.quota())
    },
    overview: async (req, res) => {
      res.json(await dashboard.overview(filtersOf(req)))
    },
    agents: async (req, res) => {
      res.json(await dashboard.agents(filtersOf(req)))
    },
    defects: async (req, res) => {
      res.json(await dashboard.defects(filtersOf(req)))
    },
    learnings: async (req, res) => {
      res.json(await dashboard.learnings(filtersOf(req)))
    },
    skills: async (req, res) => {
      res.json(await dashboard.skills(filtersOf(req)))
    },
    sessions: async (req, res) => {
      res.json(await dashboard.sessions(filtersOf(req)))
    },
    session: async (req, res, next) => {
      const session = await dashboard.session(String(req.params.id))
      if (!session) return notFound(req, res, next)
      res.json(session)
    },
  } satisfies Record<string, RequestHandler>
}

export type DashboardController = ReturnType<typeof dashboardController>
