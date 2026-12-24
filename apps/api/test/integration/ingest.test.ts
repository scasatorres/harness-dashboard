// What the cloud copy accepts and stores. Everything here is invented.
import { gzipSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '../../src/data/db'
import { parseIngest } from '../../src/services/ingest-payload'
import { auth, closeServers, get, ingest, post, raw, serveCloud, TOKEN } from '../support/app'
import { emptyTables, summary, testDatabase } from '../support/cloud-fixtures'

let db: Database

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => emptyTables(db))
afterEach(() => closeServers())

const serve = async (open: boolean) => (await serveCloud(db, open)).url
const cloud = async (open: boolean) => (await serveCloud(db, open)).port

const count = async () => Number((await db.query('SELECT count(*) AS n FROM sessions')).rows[0].n)
const rows = async (table: string) => (await db.query(`SELECT * FROM ${table} ORDER BY 1`)).rows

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

describe('cloud: ingest', () => {
  const good = () => summary('good')

  it('rejects any other credential and writes nothing', async () => {
    const port = await cloud(false)
    const bad = ['', TOKEN, `bearer ${TOKEN}`, `Basic ${TOKEN}`, `Bearer  ${TOKEN}`, `Bearer ${TOKEN.slice(1)}`, `Bearer ${TOKEN},x`]
    for (const authorization of bad) {
      expect((await post(port, { sessions: [good()] }, { ...auth, authorization })).status, authorization).toBe(401)
    }
    expect((await raw(port, `/api/ingest?token=${TOKEN}`, 'POST', { 'content-type': 'application/json' }, '{}')).status).toBe(401)
    expect(await rows('sessions')).toEqual([])
  })

  it('rejects oversized bodies, also compressed or chunked, and writes nothing', async () => {
    const port = await cloud(false)
    const huge = JSON.stringify({ sessions: [good()], junk: ' '.repeat(5_000_000) })
    expect((await post(port, huge)).status).toBe(413)
    expect((await post(port, gzipSync(huge), { ...auth, 'content-encoding': 'gzip' })).status).toBeGreaterThanOrEqual(400)
    expect((await post(port, huge, { ...auth, 'transfer-encoding': 'chunked' })).status).toBe(413)
    expect(await rows('sessions')).toEqual([])
  })

  const malformed: [string, () => string | object][] = [
    ['empty body', () => ''],
    ['null', () => 'null'],
    ['a string', () => '"x"'],
    ['deep nesting', () => `{"sessions":${'['.repeat(100_000)}${']'.repeat(100_000)}}`],
    ['infinite figure', () => JSON.stringify({ sessions: [good()] }).replace('"output":1000', '"output":1e999')],
    ['unknown catalog field', () => ({ catalog: { skills: [], preloadedBy: {}, report: 'x' } })],
    ['unknown quota field', () => ({ quota: [{ at: 1, note: 'x' }] })],
    ['unknown window field', () => ({ quota: [{ at: 1, fiveHour: { usedPercentage: 1, resetsAt: 2, note: 'x' } }] })],
    ['unknown PR field', () => {
      const s: any = good()
      s.parts.main.prs = [{ ...s.parts.main.prs[0], body: 'x' }]
      return { sessions: [s] }
    }],
    ['one bad quota beside good sessions', () => ({ sessions: [good()], quota: [{ at: -1 }] })],
    ['impossible day', () => {
      const s: any = good()
      s.parts.main.usage[0].day = '2026-99-99'
      return { sessions: [s] }
    }],
    ['impossible instant', () => {
      const s: any = good()
      s.parts.main.firstAt = s.parts.main.lastAt = '2026-99-99T99:99:99Z'
      return { sessions: [s] }
    }],
  ]

  it.each(malformed)('rejects %s, writes nothing and keeps serving', async (_name, make) => {
    const port = await cloud(true)
    const status = (await post(port, make())).status
    const reads: Record<string, number> = {}
    for (const route of ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions']) {
      reads[route] = (await raw(port, `/api/${route}?period=all&includeTests=1`)).status
    }
    expect({ status, stored: (await rows('sessions')).length + (await rows('quota_readings')).length, reads }).toEqual({
      status: 400,
      stored: 0,
      reads: { meta: 200, quota: 200, overview: 200, agents: 200, skills: 200, sessions: 200 },
    })
  })

  it('is idempotent and never deletes', async () => {
    const port = await cloud(true)
    const payload = {
      sessions: [summary('a'), summary('b', 2)],
      quota: [{ at: 1, fiveHour: { usedPercentage: 1, resetsAt: 9 } }],
      catalog: { skills: ['alpha'], preloadedBy: {} },
    }
    const state = async () => ({
      overview: (await get(port, '/api/overview?period=all')).body.total,
      sessions: (await rows('sessions')).map((r: any) => [r.id, r.summary]),
      quota: (await rows('quota_readings')).map((r: any) => r.reading),
    })
    await post(port, payload)
    const first = await state()
    for (let i = 0; i < 3; i++) expect((await post(port, payload)).status).toBe(200)
    expect(await state()).toEqual(first)

    expect((await post(port, {})).status).toBe(200)
    expect((await post(port, { sessions: [], quota: [] })).status).toBe(200)
    expect(await state()).toEqual(first)
    for (const route of ['/api/ingest', '/api/sessions/a', '/api/sessions']) {
      await raw(port, route, 'DELETE', auth)
    }
    expect(await state()).toEqual(first)
  })
})
