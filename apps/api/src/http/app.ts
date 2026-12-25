import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import express, { type RequestHandler } from 'express'
import type { CloudStore, SummaryStore } from '../data/store'
import { createDashboard } from '../services/dashboard'
import { createIngest } from '../services/ingest'
import type { Login } from '../services/session'
import { dashboardController } from './controllers/dashboard'
import { ingestController } from './controllers/ingest'
import { sessionController } from './controllers/session'
import { denyAll, requireSession } from './middleware/access'
import { notFound, onError } from './middleware/errors'
import { noStore, setHeaders } from './middleware/headers'
import { localHostOnly } from './middleware/local-host'
import { dashboardRoutes } from './routes/dashboard'
import { ingestRoutes } from './routes/ingest'
import { localSessionRoutes, sessionRoutes } from './routes/session'
import { securityHeaders } from './security'

export interface CloudOptions {
  store: CloudStore
  ingestToken: string
  /** The Google sign-in: serves `/api/session` and guards every read. */
  login?: Login
  /**
   * Guards every read route instead of the login's: it must call `next` only for an
   * allowed user. Without either, all of them answer 401.
   */
  authenticate?: RequestHandler
}

export interface AppOptions {
  store: SummaryStore
  /** Set for a deployed app, fed by /api/ingest and open to the network. */
  cloud?: CloudOptions
  vaultDir: string | null
  mandatorySkills: string[]
  stableDefectsPerPr?: number
  webDir?: string
  collectedAt?: () => string | null
}

export function createApp(options: AppOptions) {
  const { store, vaultDir, mandatorySkills, stableDefectsPerPr, collectedAt, cloud } = options
  const app = express()
  app.disable('x-powered-by')

  const webDir = options.webDir ? resolve(options.webDir) : null
  const indexFile = webDir ? join(webDir, 'index.html') : null
  const hasWeb = !!indexFile && existsSync(indexFile)

  if (cloud) {
    app.use(setHeaders(securityHeaders(hasWeb ? readFileSync(indexFile, 'utf8') : '')))
    app.use('/api', noStore)
    // Its own token, so it goes before the user's authentication.
    ingestRoutes(app, cloud.ingestToken, ingestController(createIngest(cloud.store)))
    // Signing in and out is open to anyone; everything after it is not.
    if (cloud.login) app.use('/api', sessionRoutes(sessionController(cloud.login)))
    app.use('/api', cloud.authenticate ?? (cloud.login ? requireSession(cloud.login) : denyAll))
  } else {
    app.use(localHostOnly)
    localSessionRoutes(app)
  }

  const syncedAt = cloud && (() => cloud.store.syncedAt())
  const dashboard = createDashboard({ store, vaultDir, mandatorySkills, stableDefectsPerPr, collectedAt, syncedAt })
  dashboardRoutes(app, dashboardController(dashboard))
  // Everything else under /api.
  app.use('/api', notFound)

  if (hasWeb) {
    app.use(express.static(webDir!))
    // Client-side routes of the single page app.
    app.get('/{*path}', (_req, res) => {
      res.sendFile('index.html', { root: webDir! })
    })
  }

  app.use(onError)
  return app
}
