import { rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INGEST_LIMITS } from '@harness-dashboard/shared'
import { toCloudDefects } from '../src/cloud-summary'
import { collect } from '../src/collect'
import { sync, type SyncTarget } from '../src/sync'
import { DECOY, tempHome } from './fixtures'

// Everything here is invented.
const NOTE = 'vault/Aprendizajes/Agentes/Defectos.md'
const HEAD = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n'
const line = (n: number) => `| 2026-03-10 | demo | https://example.com/demo/pull/${n} | 1/0/2 | — | anotada |\n`
const row = (n: number, date = '2026-03-10') => ({
  date,
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: { blocking: 1, important: 0, minor: 2 },
  qa: null,
  reconstructed: false,
})

describe('sync of the defect log', () => {
  let home: Awaited<ReturnType<typeof tempHome>>
  let server: Server
  let target: SyncTarget
  let bodies: any[]

  beforeEach(async () => {
    home = await tempHome()
    bodies = []
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        bodies.push(JSON.parse(body))
        res.end('{"ok":true}')
      })
    }).listen(0, '127.0.0.1')
    await new Promise((done) => server.once('listening', done))
    target = { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest`, token: 'invented' }
  })
  afterEach(async () => {
    server.close()
    await home.cleanup()
  })

  const run = async (options = {}) => {
    bodies = []
    await collect(home.config())
    await sync(home.config(), target, options)
    return bodies.flatMap((b) => (b.defects ? [b.defects] : []))
  }

  it('sends nothing without a note', async () => {
    expect(await run()).toEqual([])
  })

  it('sends the whole log only when it changes, or with all', async () => {
    await home.put(NOTE, `${HEAD}${line(1)}${line(2)}| ${DECOY} |\n`)
    expect(await run()).toEqual([{ rows: [row(1), row(2)], skippedRows: 1 }])
    expect(await run()).toEqual([])
    expect(await run({ all: true })).toHaveLength(1)
    await home.put(NOTE, HEAD + line(2))
    expect(await run()).toEqual([{ rows: [row(2)], skippedRows: 0 }])
  })

  it.each(['emptied', 'deleted'])('empties the copy of an %s note', async (how) => {
    await home.put(NOTE, HEAD + line(1))
    await run()
    if (how === 'deleted') await rm(join(home.home, NOTE))
    else await home.put(NOTE, '')
    expect(await run()).toEqual([{ rows: [], skippedRows: 0 }])
  })
})

describe('defect log that leaves the machine', () => {
  it('has only the named fields', () => {
    const extra = { ...row(1), note: DECOY, coder: { blocking: 1, important: 0, minor: 2, note: DECOY } }
    expect(toCloudDefects({ rows: [extra], skippedRows: 0, path: DECOY } as any)).toEqual({ rows: [row(1)], skippedRows: 0 })
  })

  it('counts as skipped what the server would not take', () => {
    const long = { ...row(2), pr: `https://example.com/${'a'.repeat(INGEST_LIMITS.url)}` }
    expect(toCloudDefects({ rows: [row(1), long], skippedRows: 1 })).toEqual({ rows: [row(1)], skippedRows: 2 })
  })

  it('leaves out the oldest rows beyond the limit', () => {
    const rows = Array.from({ length: INGEST_LIMITS.defectRows }, (_, i) => row(i + 2))
    const sent = toCloudDefects({ rows: [...rows, row(1, '2020-01-01')], skippedRows: 0 })
    expect(sent.rows).toHaveLength(INGEST_LIMITS.defectRows)
    expect(sent.rows.some((r) => r.date === '2020-01-01')).toBe(false)
    expect(sent.skippedRows).toBe(1)
  })
})
