// From invented logs, through the real client, to the cloud copy.
import { createServer } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { collect, loadSyncTarget, readSummaries, sync, toCloudSummary } from '@harness-dashboard/collector'
import { buildOverview } from '@harness-dashboard/shared'
import { assistant, jsonl, tempHome, toolUse, user } from '../../../../packages/collector/test/fixtures'
import type { Database } from '../../src/data/db'
import { fileStore } from '../../src/data/file-store'
import { createApp } from '../../src/http/app'
import { parseIngest } from '../../src/services/ingest-payload'
import { closeServers, get, listen, serveCloud, TOKEN } from '../support/app'
import { emptyTables, testDatabase } from '../support/cloud-fixtures'
import { envFor as env, today, writeSession } from '../support/collector'

let db: Database
let home: Awaited<ReturnType<typeof tempHome>>

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => {
  home = await tempHome()
  await emptyTables(db)
})
afterEach(async () => {
  closeServers()
  await home.cleanup()
})

const serve = async (open: boolean) => (await serveCloud(db, open)).url
const cloud = async (open: boolean) => (await serveCloud(db, open)).port
const json = async (url: string): Promise<any> => (await fetch(url)).json()

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv')
const session = (id: string, options?: Parameters<typeof writeSession>[2]) => writeSession(home, id, options)
const envFor = (url: string) => env(home, url)

describe('from the logs to the cloud', () => {
  it('shows the same totals as the local panel, and the last sync time', async () => {
    const home = await tempHome()
    try {
      await db.query('DELETE FROM sessions')
      await db.query('DELETE FROM catalog')
      const url = await serve(true)
      expect((await json(`${url}/api/meta`)).syncedAt).toBeNull()

      const today = new Date().toLocaleDateString('sv')
      await home.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\n---\n')
      await home.put('.claude/projects/demo/uno.jsonl', jsonl(user(today, 'hola'), assistant(today, 'm1')))
      await home.put('.claude/projects/demo/uno/subagents/agent-x.jsonl', jsonl(assistant(today, 'm2', { usage: { output_tokens: 7 } })))
      await collect(home.config())
      const target = await loadSyncTarget({ HARNESS_DASHBOARD_SYNC_URL: url, HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN })
      expect(await sync(home.config(), target)).toMatchObject({ sessions: 1, rejected: 0 })

      const local = await readSummaries(home.config().dataDir)
      const filters = { period: 'all', project: null, includeTests: true } as const
      const remote = await json(`${url}/api/overview?period=all&includeTests=1`)
      const { syncedAt, ...overview } = remote
      expect(overview).toEqual(JSON.parse(JSON.stringify(buildOverview(local, filters))))
      expect(overview.total.totalTokens).toBeGreaterThan(0)
      expect(Date.parse(syncedAt)).toBeGreaterThan(0)
      for (const route of ['meta', 'quota', 'agents', 'skills', 'sessions', 'sessions/uno']) {
        expect((await json(`${url}/api/${route}`)).syncedAt, route).toBe(syncedAt)
      }
      // What the client builds is what the server accepts.
      expect('payload' in parseIngest({ sessions: local.map(toCloudSummary) })).toBe(true)
    } finally {
      await home.cleanup()
    }
  })
})

describe('totals after sync', () => {
  it('match the local panel on every screen, period and filter, also after changes', async () => {
    await home.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\n---\n')
    await home.put('.claude/agents/coder.md', '---\nname: coder\nskills: alpha\n---\n')
    await home.put('.local/share/harness-dashboard/quota.jsonl', `{"at":${Math.floor(Date.now() / 1000)},"fiveHour":{"usedPercentage":12,"resetsAt":${Math.floor(Date.now() / 1000) + 999}}}\n`)
    const cost = {
      type: 'cost-state',
      totalCostUSD: 5,
      modelUsage: { 'claude-sonnet-5-6': { inputTokens: 900_000, outputTokens: 100, costUSD: 5 } },
    }
    await session('one', { extra: [cost] })
    await session('two', { day: daysAgo(20), project: 'other' })
    await session('old', { day: daysAgo(80) })
    for (let i = 1; i <= 11; i++) {
      await home.put(
        `.claude/projects/demo/one/subagents/agent-${i}.jsonl`,
        jsonl(assistant(today(), `msg_sub${i}`, { usage: { output_tokens: i }, content: [{ ...toolUse('Skill', { skill: 'alpha' }), id: `toolu_${i}` }] })),
      )
    }
    const config = home.config()
    const cloudPort = await cloud(true)
    const { port: localPort } = await listen(createServer(createApp({ store: fileStore(config.dataDir), vaultDir: null, mandatorySkills: ['alpha'] })))
    const target = await loadSyncTarget(envFor(`http://127.0.0.1:${cloudPort}`))

    const round = (o: object) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)))
    const compare = async () => {
      await collect(config)
      expect((await sync(config, target)).rejected).toBe(0)
      const routes = ['meta', 'quota', 'sessions/one', 'sessions/two']
      for (const period of ['7d', '30d', 'all', '']) {
        for (const filter of ['', '&includeTests=1', '&project=other']) {
          for (const r of ['overview', 'agents', 'skills', 'sessions']) routes.push(`${r}?period=${period}${filter}`)
        }
      }
      for (const route of routes) {
        const here = await get(localPort, `/api/${route}`)
        const there = await get(cloudPort, `/api/${route}`)
        expect(there.status, route).toBe(here.status)
        const { syncedAt, ...remote } = there.body
        expect(syncedAt, route).toBeTruthy()
        expect(here.body, route).not.toHaveProperty('syncedAt')
        // Not data of the logs: when each side collected, and the vault.
        const { collectedAt: _a, vaultAvailable: _b, ...expected } = here.body
        const { collectedAt: _c, vaultAvailable: _d, ...actual } = remote
        // The order of the sums changes the last bits of a float.
        expect(round(actual), route).toEqual(round(expected))
      }
    }
    await compare()
    await session('one', { title: 'Renamed', extra: [cost, assistant(today(), 'msg_more')] })
    await session('three')
    await compare()
  }, 30_000)
})
