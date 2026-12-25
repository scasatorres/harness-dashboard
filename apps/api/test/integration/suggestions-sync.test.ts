import { afterEach, describe, expect, it } from 'vitest'
import { collect, sync } from '../../../../packages/collector/src'
import { tempHome } from '../../../../packages/collector/test/fixtures'
import { fileStore } from '../../src/data/file-store'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, get, listen, TOKEN } from '../support/app'
import { testDatabase } from '../support/cloud-fixtures'

// Everything here is invented.
const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10)
const row = (d: number, serious: number, i: number) =>
  `| ${day(d)} | demo | https://example.com/demo/pull/${i} | 0/${serious}/0 | — | — | — | anotada |`
/** 0,7 before and 0,9 after the 11th: exactly the 0,2 of the hint. Nine before the 1st. */
const LOG = [
  '| Fecha | Proyecto | PR | coder | qa | Halla | Rondas | Origen |',
  '|---|---|---|---|---|---|---|---|',
  ...Array.from({ length: 10 }, (_, i) => row(i + 1, i < 7 ? 1 : 0, i + 1)),
  row(11, 9, 100),
  ...Array.from({ length: 20 }, (_, i) => row(12 + i, i < 9 ? 1 : 0, 20 + i)),
  '',
].join('\n')
const lesson = (text: string, added: string) => `| ${text} | general | 1 | demo | ${added} | | activa |`
const CODER = [
  '| Lección | Ámbito | Veces | Proyectos | Desde | Repetida | Estado |',
  '|---|---|---|---|---|---|---|',
  lesson('Vieja', day(11)),
  ...Array.from({ length: 16 }, (_, i) => lesson(`Relleno ${i}`, '')),
  '',
].join('\n')

let home: Awaited<ReturnType<typeof tempHome>>
afterEach(async () => {
  closeServers()
  await home?.cleanup()
})

describe('lesson suggestions through the cloud copy', { timeout: 30_000 }, () => {
  it('gives the same candidates and batch figures as the local panel, whatever the filters', async () => {
    home = await tempHome()
    await home.put('vault/Aprendizajes/Agentes/Defectos.md', LOG)
    await home.put('vault/Aprendizajes/Agentes/coder.md', CODER)
    const config = home.config()
    await collect(config)
    const db = await testDatabase()
    const store = pgStore(db)
    const cloud = await listen(createApp({
      store,
      cloud: { store, ingestToken: TOKEN, authenticate: (_req, _res, next) => next() },
      vaultDir: null,
      mandatorySkills: [],
    }))
    await sync(config, { endpoint: `http://127.0.0.1:${cloud.port}/api/ingest`, token: TOKEN }, { retryDelays: [] })
    const local = await listen(createApp({ store: fileStore(config.dataDir), vaultDir: null, mandatorySkills: [] }))

    const coder = async (port: number, query: string) => {
      const { lessons, batches } = (await get(port, `/api/learnings${query}`)).body.agents.coder
      return { candidates: lessons.map((l: { prunePrs: number | null }) => l.prunePrs).filter((n: number | null) => n !== null), batches }
    }
    const expected = { candidates: [20], batches: [{ added: day(11), before: { prs: 10, serious: 7 }, after: { prs: 10, serious: 9 } }, expect.anything()] }
    for (const query of ['?period=all', '?period=7d&project=otro']) {
      const got = await coder(local.port, query)
      expect(await coder(cloud.port, query)).toEqual(got)
      expect(got.batches[0]).toEqual(expected.batches[0])
      if (!query.includes('project')) expect(got.candidates).toEqual(expected.candidates)
    }
    await db.end()
  })
})
