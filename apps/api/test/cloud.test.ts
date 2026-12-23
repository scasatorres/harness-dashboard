import { spawn } from 'node:child_process'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { collect, loadSyncTarget, sync, toCloudSummary, readSummaries } from '@harness-dashboard/collector'
import { buildOverview, buildSkills } from '@harness-dashboard/shared'
import { assistant, jsonl, tempHome, user } from '../../../packages/collector/test/fixtures'
import { createApp } from '../src/http/app'
import { createCloudApp } from '../src/cloud'
import type { Database } from '../src/data/db'
import { parseIngest } from '../src/services/ingest-payload'
import { pgStore } from '../src/data/pg-store'
import { summary, testDatabase } from './cloud-fixtures'

const TOKEN = 'invented-token-'.repeat(4)

let db: Database
const servers: Server[] = []

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => {
  for (const s of servers) s.close()
  await db.end()
})

async function serve(open: boolean) {
  const store = pgStore(db)
  const app = createApp({
    store,
    // The test-only authenticator: nothing in the app provides one.
    cloud: { store, ingestToken: TOKEN, authenticate: open ? (_req, _res, next) => next() : undefined },
    vaultDir: null,
    mandatorySkills: [],
  })
  const server = app.listen(0, '127.0.0.1')
  servers.push(server)
  await new Promise((done) => server.once('listening', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const ingest = (url: string, body: unknown, token: string | null = TOKEN, type = 'application/json') =>
  fetch(`${url}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': type, ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const json = async (url: string): Promise<any> => (await fetch(url)).json()

const count = async () => Number((await db.query('SELECT count(*) AS n FROM sessions')).rows[0].n)

const READ_ROUTES = ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', 'sessions/a', 'nothing', 'ingest']

describe('cloud access', () => {
  it('answers 401 to every read without a login', async () => {
    const url = await serve(false)
    for (const route of [...READ_ROUTES, 'META', 'meta/', 'Sessions/a']) {
      const response = await fetch(`${url}/api/${route}`)
      expect(response.status, route).toBe(401)
      expect(await response.json()).toEqual({ error: 'unauthorized' })
    }
    // The ingest token does not open them.
    const withToken = await fetch(`${url}/api/meta`, { headers: { authorization: `Bearer ${TOKEN}` } })
    expect(withToken.status).toBe(401)
  })

  it('ingests only with the right token, before reading the body', async () => {
    const url = await serve(false)
    for (const token of [null, '', 'x'.repeat(60), TOKEN.slice(0, -1), `${TOKEN}x`]) {
      expect((await ingest(url, { sessions: [summary('z')] }, token)).status).toBe(401)
    }
    expect((await ingest(url, '{not json', 'wrong')).status).toBe(401)
    expect(await count()).toBe(0)
    expect((await ingest(url, { sessions: [summary('z')] })).status).toBe(200)
    expect(await count()).toBe(1)
  })

  it('refuses to start without a long token, before touching the database', async () => {
    const env = { HARNESS_DASHBOARD_DATABASE_URL: 'postgres://user@nowhere.invalid/db' }
    await expect(createCloudApp(env)).rejects.toThrow('32')
    await expect(createCloudApp({ ...env, HARNESS_DASHBOARD_INGEST_TOKEN: 'corto' })).rejects.toThrow('32')
    const store = pgStore(db)
    expect(() => createApp({ store, cloud: { store, ingestToken: 'corto' }, vaultDir: null, mandatorySkills: [] })).toThrow()
  })
})

describe('database setting', () => {
  const generic = 'postgres://nobody@127.0.0.1:1/foreign'

  it('ignores a generic DATABASE_URL', async () => {
    const env = { DATABASE_URL: generic, HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN }
    await expect(createCloudApp(env)).rejects.toThrow('HARNESS_DASHBOARD_DATABASE_URL is missing')
  })

  it('starts the local panel with a generic DATABASE_URL in the shell', async () => {
    const home = await tempHome()
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/start.ts'], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env: {
        PATH: process.env.PATH,
        HOME: home.home,
        DATABASE_URL: generic,
        HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
        // Any free port.
        HARNESS_DASHBOARD_PORT: String(20_000 + (process.pid % 20_000)),
        HARNESS_DASHBOARD_NO_OPEN: '1',
      },
    })
    let output = ''
    child.stdout.on('data', (c) => (output += c))
    child.stderr.on('data', (c) => (output += c))
    const closed = new Promise((done) => child.once('close', done))
    try {
      await expect.poll(() => output, { timeout: 15_000 }).toContain('http://127.0.0.1:')
    } finally {
      child.kill('SIGKILL')
      await closed
      await home.cleanup()
    }
  }, 20_000)
})

describe('ingest validation', () => {
  const broken: [string, (s: any) => void][] = [
    ['unknown session field', (s) => (s.messageIds = [])],
    ['unknown part field', (s) => (s.parts.main.messageIds = [])],
    ['unknown usage field', (s) => (s.parts.main.usage[0].note = 'x')],
    ['path as part key', (s) => (s.parts['subagents/agent-1.jsonl'] = s.parts.main)],
    ['bad id', (s) => (s.id = '../x')],
    ['negative figure', (s) => (s.parts.main.usage[0].input = -1)],
    ['text as figure', (s) => (s.parts.main.usage[0].input = '1')],
    ['bad day', (s) => (s.parts.main.usage[0].day = '0001-01-01')],
    ['bad instant', (s) => (s.parts.main.lastAt = 'ayer')],
    ['long title', (s) => (s.parts.main.aiTitle = 'x'.repeat(501))],
    ['NUL', (s) => (s.project = 'a\0b')],
    ['lone surrogate', (s) => (s.project = '\ud800')],
    ['script link', (s) => (s.parts.main.prs[0].url = 'javascript:alert(1)')],
    ['missing field', (s) => delete s.parts.main.usage],
    ['reserved key', (s) => (s.parts.main.costState.models = JSON.parse('{"__proto__": {}}'))],
  ]

  it.each(broken)('rejects a %s and writes nothing', async (_name, damage) => {
    const url = await serve(false)
    const before = await count()
    const bad = structuredClone(summary('bad')) as any
    damage(bad)
    const response = await ingest(url, { sessions: [summary('good'), bad] })
    expect(response.status).toBe(400)
    expect(await count()).toBe(before)
  })

  it('rejects unknown kinds of data, wrong bodies and large ones', async () => {
    const url = await serve(false)
    expect((await ingest(url, { reports: [] })).status).toBe(400)
    expect((await ingest(url, [])).status).toBe(400)
    expect((await ingest(url, '{nope')).status).toBe(400)
    expect((await ingest(url, '{}', TOKEN, 'text/plain')).status).toBe(400)
    expect((await ingest(url, { sessions: Array(101).fill(summary('many')) })).status).toBe(400)
    expect((await ingest(url, `{"x":"${'x'.repeat(4_100_000)}"}`)).status).toBe(413)
    expect('payload' in parseIngest({ quota: [{ at: 1 }], catalog: { skills: [], preloadedBy: {} } })).toBe(true)
  })
})

describe('data keys named like object properties', () => {
  it('accepts them as skill names', () => {
    const catalog = { skills: ['prototype', 'constructor'], preloadedBy: { prototype: ['a'], constructor: ['b'] } }
    expect(parseIngest({ catalog })).toEqual({ payload: { catalog } })
    const polluting = JSON.parse('{"catalog":{"skills":[],"preloadedBy":{"__proto__":["a"]}}}')
    expect(parseIngest(polluting)).toHaveProperty('invalid')
  })

  it('does not take them for preloaded skills', () => {
    const skills = buildSkills([], { skills: ['constructor'], preloadedBy: {} }, [], {
      period: 'all',
      project: null,
      includeTests: false,
    })
    expect(skills.chosen[0]).toMatchObject({ name: 'constructor', preloadedBy: [] })
  })
})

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
