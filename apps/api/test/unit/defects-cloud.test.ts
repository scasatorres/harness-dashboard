import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, get, listen } from '../support/app'
import { summary, testDatabase } from '../support/cloud-fixtures'

// Everything here is invented.
const TOKEN = 'invented-token-'.repeat(4)
let db: Database
let port: number

beforeAll(async () => {
  db = await testDatabase()
  const store = pgStore(db)
  const app = createApp({
    store,
    cloud: { store, ingestToken: TOKEN, authenticate: (_req, _res, next) => next() },
    vaultDir: null,
    mandatorySkills: [],
  })
  port = (await listen(app)).port
})
afterAll(async () => {
  closeServers()
  await db.end()
})

const send = (body: object) =>
  fetch(`http://127.0.0.1:${port}/api/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.status)

const row = (n: number) => ({
  date: '2026-03-10',
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: { blocking: 0, important: 1, minor: 0 },
  qa: null,
  reconstructed: false,
})
const defects = async () => (await get(port, '/api/defects?period=all')).body

describe('defect log in the cloud copy', () => {
  it('is replaced as a whole, dates the sync and feeds the unlogged notice', async () => {
    expect(await defects()).toMatchObject({ logged: false, unlogged: [], syncedAt: null })

    expect(await send({ defects: { rows: [row(1), row(2)], skippedRows: 1 } })).toBe(200)
    const first = await defects()
    expect(first).toMatchObject({ logged: true, skippedRows: 1, rows: [row(1), row(2)] })
    expect(Date.parse(first.syncedAt)).toBeGreaterThan(0)

    // The session, a week old and with coder, opened a pull request without a row.
    expect(await send({ sessions: [summary('a', 7)], defects: { rows: [row(2)], skippedRows: 0 } })).toBe(200)
    expect(await defects()).toMatchObject({ rows: [row(2)], skippedRows: 0, unlogged: [{ number: 3 }] })

    // A body without the log leaves it, and an invalid one changes nothing.
    expect(await send({ quota: [] })).toBe(200)
    expect(await send({ defects: { rows: [{ ...row(3), pr: 'http://example.com/x' }], skippedRows: 0 } })).toBe(400)
    expect((await defects()).rows).toEqual([row(2)])

    expect(await send({ defects: { rows: [], skippedRows: 0 } })).toBe(200)
    expect(await defects()).toMatchObject({ logged: false, rows: [], unlogged: [] })
  })
})
