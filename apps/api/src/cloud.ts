import type { RequestHandler } from 'express'
import { loadConfig } from '@harness-dashboard/collector'
import { MIN_TOKEN_LENGTH } from '@harness-dashboard/shared'
import { createApp } from './http/app'
import { googleVerifier, type TokenVerifier } from './services/google'
import { createLogin } from './services/session'
import { migrate, pgDatabase } from './data/db'
import { pgStore } from './data/pg-store'

/**
 * The deployed app, from the environment: any Node host can serve it. It does not
 * start without the variables of the Google sign-in, unless another authenticator
 * is given.
 */
export async function createCloudApp(
  env: NodeJS.ProcessEnv,
  webDir?: string,
  authenticate?: RequestHandler,
  verify: TokenVerifier = googleVerifier,
) {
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
    const login = authenticate
      ? undefined
      : createLogin({
          clientId: env.GOOGLE_CLIENT_ID ?? '',
          allowedEmail: env.ALLOWED_EMAIL ?? '',
          secret: env.HARNESS_DASHBOARD_SESSION_SECRET ?? '',
          verify,
        })
    const store = pgStore(db)
    const { mandatorySkills, stableDefectsPerPr } = loadConfig(env)
    const app = createApp({
      store,
      cloud: { store, ingestToken, login, authenticate },
      vaultDir: null,
      mandatorySkills,
      stableDefectsPerPr,
      webDir,
    })
    return { app, db }
  } catch (error) {
    await db.end()
    throw error
  }
}
