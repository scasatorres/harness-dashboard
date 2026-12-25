import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildAgents,
  buildOverview,
  buildQuota,
  buildSessionDetail,
  buildSessions,
  buildSkills,
  type Catalog,
  type Filters,
  type QuotaReading,
} from '@harness-dashboard/shared'
import type { Database } from '../../src/data/db'
import { migrate } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { fileStore } from '../../src/data/file-store'
import type { SummaryStore } from '../../src/data/store'
import { SUMMARIES, summary, testDatabase } from '../support/cloud-fixtures'

const CATALOG: Catalog = { skills: ['alpha', 'beta'], preloadedBy: { beta: ['coder'] } }
const QUOTA: QuotaReading[] = [
  { at: 100, fiveHour: { usedPercentage: 10, resetsAt: 999 } },
  { at: 200, sevenDay: { usedPercentage: 20.5, resetsAt: 999 } },
]

const cleanups: (() => Promise<unknown>)[] = []
let db: Database

const stores: Record<string, () => Promise<SummaryStore>> = {
  async files() {
    const dir = await mkdtemp(join(tmpdir(), 'hd-store-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    await mkdir(join(dir, 'sessions'))
    for (const s of SUMMARIES) await writeFile(join(dir, 'sessions', `${s.id}.json`), JSON.stringify(s))
    await writeFile(join(dir, 'catalog.json'), JSON.stringify(CATALOG))
    await writeFile(join(dir, 'quota.jsonl'), QUOTA.map((r) => JSON.stringify(r)).join('\n'))
    return fileStore(dir)
  },
  async postgres() {
    const store = pgStore(db)
    await store.ingest({ sessions: SUMMARIES, quota: QUOTA, catalog: CATALOG })
    return store
  },
}

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup()
  await db.end()
})

/** Sums may differ in the last bit with the order of the parts. */
const rounded = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (_key, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)))

const NOW = new Date()
const FILTERS: Filters[] = [
  { period: '7d', project: null, includeTests: false },
  { period: 'all', project: null, includeTests: true },
  { period: '30d', project: 'otro', includeTests: false },
]

async function figures(store: SummaryStore) {
  const sessions = (await store.list()).sort((a, b) => a.id.localeCompare(b.id))
  const catalog = await store.catalog()
  return rounded({
    quota: buildQuota(await store.quota(), 300),
    views: FILTERS.map((f) => [
      buildOverview(sessions, f, NOW),
      buildAgents(sessions, f, NOW),
      buildSkills(sessions, catalog, ['alpha'], f, NOW),
      buildSessions(sessions, f, NOW),
    ]),
    detail: buildSessionDetail((await store.get('a'))!, []),
  })
}

describe.each(Object.keys(stores))('%s store', (kind) => {
  let store: SummaryStore
  beforeAll(async () => (store = await stores[kind]!()))

  it('lists and gets the sessions with activity', async () => {
    expect((await store.list()).map((s) => s.id).sort()).toEqual(['a', 'b', 'c', 't'])
    expect((await store.get('a'))?.project).toBe('demo')
    for (const id of ['empty', 'nope', '../a', "a' OR '1'='1"]) expect(await store.get(id), id).toBeNull()
  })

  it('keeps the catalog and the quota readings', async () => {
    expect(await store.catalog()).toEqual(CATALOG)
    expect(await store.quota()).toEqual(QUOTA)
  })
})

describe('both stores', () => {
  it('give the same figures', async () => {
    const [files, postgres] = await Promise.all([figures(await stores.files!()), figures(await stores.postgres!())])
    expect(postgres).toEqual(files)
  })
})

describe('postgres ingest', () => {
  it('can be repeated, updates and never deletes', async () => {
    const store = pgStore(db)
    const payload = { sessions: [summary('a'), summary('a')], quota: QUOTA, catalog: CATALOG }
    await store.ingest(payload)
    await store.ingest(payload)
    expect((await store.list()).map((s) => s.id)).toEqual(['a', 'b', 'c', 't'])
    expect(await store.quota()).toHaveLength(2)
    await store.ingest({ sessions: [summary('a', 0, { project: 'nuevo' })] })
    await store.ingest({})
    expect((await store.get('a'))?.project).toBe('nuevo')
    expect((await store.list()).length).toBe(4)
    expect(await store.catalog()).toEqual(CATALOG)
  })

  it('sends one query per table, however many rows', async () => {
    let queries = 0
    const counted: Database = {
      ...db,
      transaction: (work) =>
        db.transaction((tx) =>
          work({ exec: (sql) => tx.exec(sql), query: (sql, params) => (queries++, tx.query(sql, params)) }),
        ),
    }
    const count = async (rows: number) => {
      queries = 0
      await pgStore(counted).ingest({
        sessions: Array.from({ length: rows }, (_, i) => summary(`lote-${i}`, 0, { parts: {} })),
        quota: Array.from({ length: rows }, (_, i) => ({ at: 1000 + i })),
        catalog: CATALOG,
      })
      return queries
    }
    expect(await count(1)).toBe(3)
    expect(await count(500)).toBe(3)
    expect(await pgStore(db).quota()).toHaveLength(502)
    await db.query("DELETE FROM sessions WHERE id LIKE 'lote-%'")
    await db.query('DELETE FROM quota_readings WHERE at >= 1000')
  })

  it('takes the last of a repeated session and keeps each different reading once', async () => {
    const store = pgStore(db)
    const same = { at: 300, fiveHour: { usedPercentage: 1, resetsAt: 999 } }
    const other = { at: 300, fiveHour: { usedPercentage: 2, resetsAt: 999 } }
    await store.ingest({
      sessions: [summary('dup', 0, { project: 'antes' }), summary('dup', 0, { project: 'despues' })],
      quota: [same, same, other],
    })
    expect((await store.get('dup'))?.project).toBe('despues')
    const stored = (await store.quota()).filter((r) => r.at === 300)
    expect(stored).toHaveLength(2)
    expect(stored).toEqual(expect.arrayContaining([same, other]))
    await db.query("DELETE FROM sessions WHERE id = 'dup'")
    await db.query('DELETE FROM quota_readings WHERE at = 300')
  })

  it('writes all of a request or none', async () => {
    const store = pgStore(db)
    await expect(store.ingest({ sessions: [summary('nueva')], quota: [{ at: -1.5 }] })).rejects.toThrow()
    expect(await store.get('nueva')).toBeNull()
  })

  it('migrates only once', async () => {
    await migrate(db)
    expect((await db.query('SELECT name FROM schema_migrations')).rows).toEqual([{ name: '001_init.sql' }, { name: '002_defects.sql' }, { name: '003_learnings.sql' }])
  })
})
