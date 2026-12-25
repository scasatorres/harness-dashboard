import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import type { UsageSummary } from '@harness-dashboard/shared'
import { migrate, pgDatabase, type Database } from '../../src/data/db'

// Everything here is invented.

/** An in-process Postgres or, with TEST_DATABASE_URL, a schema of its own in a real one. */
export async function testDatabase(): Promise<Database> {
  const url = process.env.TEST_DATABASE_URL
  let db: Database
  if (url) {
    const schema = `hd_test_${randomUUID().replaceAll('-', '')}`
    const admin = pgDatabase(url)
    await admin.query(`CREATE SCHEMA ${schema}`)
    const inSchema = pgDatabase(url, { options: `-c search_path=${schema}` })
    db = {
      ...inSchema,
      end: async () => {
        await inSchema.end()
        await admin.query(`DROP SCHEMA ${schema} CASCADE`)
        await admin.end()
      },
    }
  } else {
    const lite = new PGlite()
    db = {
      query: (sql, params) => lite.query(sql, params),
      transaction: (work) =>
        lite.transaction((tx) => work({ query: (sql, params) => tx.query(sql, params), exec: (sql) => tx.exec(sql) })),
      end: () => lite.close(),
    }
  }
  await migrate(db)
  return db
}

export async function emptyTables(db: Database) {
  await db.query('DELETE FROM sessions')
  await db.query('DELETE FROM quota_readings')
  await db.query('DELETE FROM catalog')
  await db.query('DELETE FROM defects')
  await db.query('DELETE FROM learnings')
}

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('sv')
const at = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString()

export function summary(id: string, ago = 0, extra: Partial<UsageSummary> = {}): UsageSummary {
  const usage = (model: string, input: number) => ({
    day: day(ago),
    model,
    longPrompt: false,
    usOnly: false,
    fast: false,
    webSearches: 0,
    input,
    cacheWrite5m: 10,
    cacheWrite1h: 20,
    cacheRead: 30,
    output: 1000,
  })
  const part = {
    agent: 'main',
    skill: null,
    firstAt: at(ago),
    lastAt: at(ago),
    usage: [usage('claude-sonnet-5-6', 1_000_000)],
    skills: [{ name: 'alpha', day: day(ago), uses: 2 }],
    skippedLines: 1,
    aiTitle: `Título ${id}`,
    customTitle: null,
    prs: [{ number: 3, url: 'https://example.com/pr/3', repository: 'demo/demo' }],
    costState: {
      totalCostUsd: 20,
      models: { 'claude-sonnet-5-6': { input: 2_000_000, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, costUsd: 20 } },
    },
    foreignMessages: false,
  }
  return {
    schemaVersion: 4,
    id,
    project: 'demo',
    isTest: false,
    parts: {
      main: part,
      'sub-1': { ...part, agent: 'general-purpose', skill: 'research', aiTitle: null, prs: [], costState: null, usage: [usage('claude-opus-4-8', 500_000)] },
      'sub-2': { ...part, agent: 'coder', aiTitle: null, prs: [], costState: null, usage: [usage('invented-model', 7)] },
    },
    ...extra,
  }
}

export const SUMMARIES = [
  summary('a', 0),
  summary('b', 3, { project: 'otro' }),
  summary('c', 20),
  summary('t', 1, { project: 'Pruebas', isTest: true }),
  summary('empty', 0, { parts: {} }),
]
