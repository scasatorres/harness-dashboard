import type { RequestHandler } from 'express'
import { loadConfig } from '@harness-dashboard/collector'
import { MIN_TOKEN_LENGTH } from '@harness-dashboard/shared'
import { createApp } from './app'
import { migrate, pgDatabase } from './db'
import { pgStore } from './pg-store'

/**
 * The deployed app, from the environment: any Node host can serve it. Reads stay
 * closed unless an authenticator is given.
 */
export async function createCloudApp(env: NodeJS.ProcessEnv, webDir?: string, authenticate?: RequestHandler) {
  const ingestToken = env.HARNESS_DASHBOARD_INGEST_TOKEN ?? ''
  // Checked before connecting, so no database is touched by a bad setup.
  if (ingestToken.length < MIN_TOKEN_LENGTH) {
    throw new Error(`HARNESS_DASHBOARD_INGEST_TOKEN needs ${MIN_TOKEN_LENGTH} characters or more.`)
  }
  if (!env.HARNESS_DASHBOARD_DATABASE_URL) throw new Error('HARNESS_DASHBOARD_DATABASE_URL is missing.')
  // Days and periods must be counted in the time zone of the machine that sends.
  if (env.HARNESS_DASHBOARD_TZ) process.env.TZ = env.HARNESS_DASHBOARD_TZ
  const db = pgDatabase(env.HARNESS_DASHBOARD_DATABASE_URL)
  try {
    await migrate(db)
  } catch (error) {
    await db.end()
    throw error
  }
  const store = pgStore(db)
  const app = createApp({
    store,
    cloud: { store, ingestToken, authenticate },
    vaultDir: null,
    mandatorySkills: loadConfig(env).mandatorySkills,
    webDir,
  })
  return { app, db }
}
