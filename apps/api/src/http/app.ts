import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import express, { type RequestHandler } from 'express'
import type { CloudStore, SummaryStore } from '../data/store'
import { createDashboard } from '../services/dashboard'
import type { Login } from './auth'
import { ingestRoute } from './ingest'
import { denyAll, localHostOnly, noStore, onError, setHeaders } from './middleware'
import { readRoutes } from './routes'
import { securityHeaders } from './security'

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

export interface AppOptions {
  store: SummaryStore
  /** Set for a deployed app, fed by /api/ingest and open to the network. */
  cloud?: CloudOptions
  vaultDir: string | null
  mandatorySkills: string[]
  webDir?: string
  collectedAt?: () => string | null
}

export function createApp(options: AppOptions) {
  const { store, vaultDir, mandatorySkills, collectedAt, cloud } = options
  const app = express()
  app.disable('x-powered-by')

  const webDir = options.webDir ? resolve(options.webDir) : null
  const indexFile = webDir ? join(webDir, 'index.html') : null
  const hasWeb = !!indexFile && existsSync(indexFile)

  if (cloud) {
    app.use(setHeaders(securityHeaders(hasWeb ? readFileSync(indexFile, 'utf8') : '')))
    app.use('/api', noStore)
    // Its own token, so it goes before the user's authentication.
    app.post('/api/ingest', ...ingestRoute(cloud.store, cloud.ingestToken))
    // Signing in and out is open to anyone; everything after it is not.
    if (cloud.login) app.use('/api', cloud.login.routes)
    app.use('/api', cloud.authenticate ?? cloud.login?.authenticate ?? denyAll)
  } else {
    app.use(localHostOnly)
    // Tells the web page that there is nothing to sign in to.
    app.get('/api/session', (_req, res) => {
      res.json({ mode: 'local' })
    })
  }

  const syncedAt = cloud && (() => cloud.store.syncedAt())
  readRoutes(app, createDashboard({ store, vaultDir, mandatorySkills, collectedAt, syncedAt }))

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
