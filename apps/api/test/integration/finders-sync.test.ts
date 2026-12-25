import { afterEach, describe, expect, it } from 'vitest'
import { collect, sync } from '../../../../packages/collector/src'
import { DECOY, tempHome } from '../../../../packages/collector/test/fixtures'
import { fileStore } from '../../src/data/file-store'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, get, listen, TOKEN } from '../support/app'
import { testDatabase } from '../support/cloud-fixtures'

// Everything here is invented.
const URL = 'https://example.com/demo/pull'
const NOTE = `| Fecha | Proyecto | PR | coder | qa | Halla | Rondas | Origen |
|---|---|---|---|---|---|---|---|
| 2026-03-10 | demo | ${URL}/1 | 0/3/0 | — | 1/2/0/0/0 | 2 | anotada |
| 2026-03-11 | demo | ${URL}/2 | 0/1/0 | — | — | — | anotada |
| 2026-03-12 | demo | ${URL}/3 | 0/1/0 | — | ${DECOY} | 1 | anotada |
`

let home: Awaited<ReturnType<typeof tempHome>>
afterEach(async () => {
  closeServers()
  await home?.cleanup()
})

async function cloud() {
  const db = await testDatabase()
  const store = pgStore(db)
  const app = createApp({
    store,
    cloud: { store, ingestToken: TOKEN, authenticate: (_req, _res, next) => next() },
    vaultDir: null,
    mandatorySkills: [],
  })
  const { port } = await listen(app)
  return { db, port, url: `http://127.0.0.1:${port}` }
}

describe('who found and rounds, through the cloud copy', { timeout: 30_000 }, () => {
  it('gives the same figures as the local panel for the same note', async () => {
    home = await tempHome()
    await home.put('vault/Aprendizajes/Agentes/Defectos.md', NOTE)
    const config = home.config()
    await collect(config)
    const server = await cloud()
    await sync(config, { endpoint: `${server.url}/api/ingest`, token: TOKEN }, { retryDelays: [] })

    const local = createApp({ store: fileStore(config.dataDir), vaultDir: null, mandatorySkills: [] })
    const figures = async (port: number) => {
      const { finders, rows, skippedRows } = (await get(port, '/api/defects?period=all')).body
      return { finders, rows, skippedRows }
    }
    const sent = await figures(server.port)
    expect(sent).toEqual(await figures((await listen(local)).port))
    expect(sent).toMatchObject({
      skippedRows: 1,
      finders: { coderPrs: 2, withData: 1, mismatched: 0, sums: { qa: 1, review: 2 }, rounds: { sum: 2, prs: 1 } },
    })
    await server.db.end()
  })

  it('accepts a log without them from an older sender, and nothing not named', async () => {
    const server = await cloud()
    const row = { date: '2026-03-10', project: 'demo', pr: `${URL}/1`, coder: null, qa: null, reconstructed: false }
    const send = (extra: object) =>
      fetch(`${server.url}/api/ingest`, {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ defects: { rows: [{ ...row, ...extra }], skippedRows: 0 } }),
      }).then((r) => r.status)
    expect(await send({})).toBe(200)
    expect(await send({ foundBy: { qa: 1, review: 0, designer: 0, ci: 0, user: 0, note: DECOY } })).toBe(400)
    expect(await send({ foundBy: { qa: 1 } })).toBe(400)
    expect(await send({ rounds: -1 })).toBe(400)
    await server.db.end()
  })
})
