import { describe, expect, it, vi } from 'vitest'
import { createCloudApp } from '../../src/cloud'

// The database URL is not used: an in-process Postgres stands in for it.
vi.mock('../../src/data/db', async (original) => {
  const real = await original<typeof import('../../src/data/db')>()
  const { PGlite } = await import('@electric-sql/pglite')
  return {
    ...real,
    pgDatabase: () => {
      const lite = new PGlite()
      return {
        query: (sql: string, params?: unknown[]) => lite.query(sql, params),
        transaction: (work: any) =>
          lite.transaction((tx) => work({ query: (s: string, p?: unknown[]) => tx.query(s, p), exec: (s: string) => tx.exec(s) })),
        end: () => lite.close(),
      }
    },
  }
})

const good = {
  HARNESS_DASHBOARD_DATABASE_URL: 'postgres://invented',
  HARNESS_DASHBOARD_INGEST_TOKEN: 'invented-token-'.repeat(4),
  HARNESS_DASHBOARD_SESSION_SECRET: 's'.repeat(32),
  GOOGLE_CLIENT_ID: 'invented',
  ALLOWED_EMAIL: 'ana.pruebas@example.com',
}

describe('deployed app from the environment', () => {
  it('starts with every setting (control)', async () => {
    const { db } = await createCloudApp(good)
    await db.end()
  }, 60_000)

  it.each([
    ['GOOGLE_CLIENT_ID', undefined],
    ['GOOGLE_CLIENT_ID', ''],
    ['ALLOWED_EMAIL', undefined],
    ['ALLOWED_EMAIL', '   '],
    ['HARNESS_DASHBOARD_SESSION_SECRET', undefined],
    ['HARNESS_DASHBOARD_SESSION_SECRET', 's'.repeat(31)],
  ])('refuses to start with %s = %j', async (name, value) => {
    await expect(createCloudApp({ ...good, [name]: value })).rejects.toThrow(name)
  }, 60_000)
})

