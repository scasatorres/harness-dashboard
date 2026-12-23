import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express'
import {
  PRICES_DATE,
  TEST_PROJECT,
  buildAgents,
  buildOverview,
  buildQuota,
  buildSessionDetail,
  buildSessions,
  buildSkills,
  daysOfData,
  firstDay,
  realSessions,
  type Filters,
  type MetaResponse,
  type Period,
  type SessionDetailResponse,
} from '@harness-dashboard/shared'
import type { Login } from './auth'
import { findReports, vaultAvailable } from './reports'
import { ingestRoute } from './ingest'
import { securityHeaders } from './security'
import type { CloudStore, SummaryStore } from './store'

export interface CloudOptions {
  store: CloudStore
  ingestToken: string
  /** The Google sign-in: its `/api/session` routes and the guard of every read. */
  login?: Login
  /**
   * Guards every read route instead of the login's: it must call `next` only for an
   * allowed user. Without either, all of them answer 401.
   */
  authenticate?: RequestHandler
}

const denyAll: RequestHandler = (_req, res) => {
  res.status(401).json({ error: 'unauthorized' })
}

export interface AppOptions {
  store: SummaryStore
  /** Set for a deployed app, fed by /api/ingest and open to the network. */
  cloud?: CloudOptions
  vaultDir: string | null
  mandatorySkills: string[]
  webDir?: string
  collectedAt?: () => string | null
}

const PERIODS: Period[] = ['7d', '30d', 'all']

function filtersOf(req: Request): Filters {
  const { period, project, includeTests } = req.query
  return {
    period: PERIODS.find((p) => p === period) ?? '7d',
    project: typeof project === 'string' && project ? project : null,
    includeTests: includeTests === '1' || includeTests === 'true',
  }
}

export function createApp(options: AppOptions) {
  const { store, vaultDir, mandatorySkills, cloud } = options
  const app = express()
  app.disable('x-powered-by')

  const webDir = options.webDir ? resolve(options.webDir) : null
  const indexFile = webDir ? join(webDir, 'index.html') : null
  const hasWeb = !!indexFile && existsSync(indexFile)

  if (cloud) {
    const headers = securityHeaders(hasWeb ? readFileSync(indexFile, 'utf8') : '')
    app.use((_req, res, next) => {
      res.set(headers)
      next()
    })
    app.use('/api', (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store')
      next()
    })
    // Its own token, so it goes before the user's authentication.
    app.post('/api/ingest', ...ingestRoute(cloud.store, cloud.ingestToken))
    // Signing in and out is open to anyone; everything after it is not.
    if (cloud.login) app.use('/api', cloud.login.routes)
    app.use('/api', cloud.authenticate ?? cloud.login?.authenticate ?? denyAll)
  } else {
    // Only answer requests addressed to this machine, against DNS rebinding.
    app.use((req, res, next) => {
      const port = req.socket.localPort
      if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
        res.status(403).json({ error: 'forbidden-host' })
        return
      }
      res.setHeader('X-Content-Type-Options', 'nosniff')
      next()
    })
  }

  const send = async (res: Response, body: object) => {
    res.json(cloud ? { ...body, syncedAt: await cloud.store.syncedAt() } : body)
  }

  // Tells the web page that there is nothing to sign in to.
  if (!cloud) {
    app.get('/api/session', (_req, res) => {
      res.json({ mode: 'local' })
    })
  }
  app.get('/api/meta', async (_req, res) => {
    const sessions = await store.list()
    const real = realSessions(sessions)
    const projects = new Set(sessions.filter((s) => !s.isTest).map((s) => s.project))
    projects.delete(TEST_PROJECT)
    const body: MetaResponse = {
      projects: [...projects].sort((a, b) => a.localeCompare(b)),
      sessionCount: sessions.length,
      firstDay: firstDay(real),
      daysOfData: daysOfData(real, new Date()),
      vaultAvailable: await vaultAvailable(vaultDir),
      hasQuotaReadings: (await store.quota()).length > 0,
      collectedAt: options.collectedAt?.() ?? null,
      pricesDate: PRICES_DATE,
    }
    await send(res, body)
  })
  app.get('/api/quota', async (_req, res) => {
    await send(res, buildQuota(await store.quota()))
  })
  app.get('/api/overview', async (req, res) => {
    await send(res, buildOverview(await store.list(), filtersOf(req)))
  })
  app.get('/api/agents', async (req, res) => {
    await send(res, buildAgents(await store.list(), filtersOf(req)))
  })
  app.get('/api/skills', async (req, res) => {
    await send(res, buildSkills(await store.list(), await store.catalog(), mandatorySkills, filtersOf(req)))
  })
  app.get('/api/sessions', async (req, res) => {
    await send(res, buildSessions(await store.list(), filtersOf(req)))
  })
  app.get('/api/sessions/:id', async (req, res) => {
    const session = await store.get(String(req.params.id))
    if (!session) {
      res.status(404).json({ error: 'not-found' })
      return
    }
    const body: SessionDetailResponse = {
      ...buildSessionDetail(session, mandatorySkills),
      vaultAvailable: await vaultAvailable(vaultDir),
      reports: await findReports(vaultDir, session.id),
    }
    await send(res, body)
  })
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'not-found' })
  })

  if (hasWeb) {
    app.use(express.static(webDir!))
    // Client-side routes of the single page app.
    app.get('/{*path}', (_req, res) => {
      res.sendFile('index.html', { root: webDir! })
    })
  }

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    // Rejected request bodies: their content is not logged.
    if (error.status >= 400 && error.status < 500) {
      res.status(error.status).json({ error: 'bad-request' })
      return
    }
    console.error(error)
    res.status(500).json({ error: 'internal' })
  }
  app.use(onError)
  return app
}
