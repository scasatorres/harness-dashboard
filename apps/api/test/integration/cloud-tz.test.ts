import { afterEach, expect, it, vi } from 'vitest'
import { createCloudApp } from '../../src/cloud'
import { pgDatabase } from '../../src/data/db'
import { summary, testDatabase } from '../support/cloud-fixtures'
import { closeServers, listen, TOKEN } from '../support/app'

// Everything here is invented. The app gets the test database instead of a server.
vi.mock('../../src/data/db', async (original) => {
  const actual = await original<typeof import('../../src/data/db')>()
  return { ...actual, pgDatabase: vi.fn(actual.pgDatabase) }
})

const zone = process.env.TZ

afterEach(() => {
  vi.useRealTimers()
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

it('counts days and periods in HARNESS_DASHBOARD_TZ, not in the zone of the process', async () => {
  const db = await testDatabase()
  vi.mocked(pgDatabase).mockReturnValue(db)
  process.env.TZ = 'UTC'
  // Half an hour before midnight in UTC; already 11 March in Kiritimati (UTC+14).
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T23:30:00Z') })
  const env = {
    HARNESS_DASHBOARD_DATABASE_URL: 'postgres://invented',
    HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
    HARNESS_DASHBOARD_TZ: 'Pacific/Kiritimati',
  }
  const { app } = await createCloudApp(env, undefined, (_req, _res, next) => next())
  try {
    const { url } = await listen(app)
    // The last seven days start on 4 March in UTC and on 5 March there.
    const session = summary('edge')
    for (const part of Object.values(session.parts)) {
      for (const u of part.usage) u.day = '2026-03-04'
      for (const k of part.skills) k.day = '2026-03-04'
      part.costState = null
    }
    const sent = await fetch(`${url}/api/ingest`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sessions: [session] }),
    })
    expect(sent.status).toBe(200)
    const tokens = async (period: string) =>
      ((await (await fetch(`${url}/api/overview?period=${period}`)).json()) as any).total.totalTokens
    expect(await tokens('all')).toBeGreaterThan(0)
    expect(await tokens('7d')).toBe(0)
  } finally {
    closeServers()
    await db.end()
  }
}, 30_000)
