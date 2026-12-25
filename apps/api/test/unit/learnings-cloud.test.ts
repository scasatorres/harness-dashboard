import { chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { collect, sync } from '../../../../packages/collector/src'
import { tempHome } from '../../../../packages/collector/test/fixtures'
import type { Database } from '../../src/data/db'
import { fileStore } from '../../src/data/file-store'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, get, listen } from '../support/app'
import { emptyTables, testDatabase } from '../support/cloud-fixtures'

// Everything here is invented.
const TOKEN = 'invented-token-'.repeat(4)
const CODER = 'vault/Aprendizajes/Agentes/coder.md'
const ROUTES = 'vault/Aprendizajes/Enrutado.md'
const note = (...lines: string[]) =>
  ['| Lección | Ámbito | Veces | Proyectos | Estado |', '|---|---|---|---|---|', ...lines, ''].join('\n')
const routes =
  '| Situación | Ruta | Resultado | Veces | Proyectos | Estado |\n|---|---|---|---|---|---|\n| a | b | c | 3 | demo | confirmado |\n'

let db: Database
let home: Awaited<ReturnType<typeof tempHome>>
let local: number
let cloud: number

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => {
  home = await tempHome()
  await emptyTables(db)
  await db.query('DELETE FROM learnings')
  const config = home.config()
  local = (await listen(createApp({ store: fileStore(config.dataDir), vaultDir: config.vaultDir, mandatorySkills: [] }))).port
  const store = pgStore(db)
  const app = createApp({
    store,
    cloud: { store, ingestToken: TOKEN, authenticate: (_req, _res, next) => next() },
    vaultDir: null,
    mandatorySkills: [],
  })
  cloud = (await listen(app)).port
})
afterEach(async () => {
  closeServers()
  await home.cleanup()
})

const send = async (options = {}) => {
  await collect(home.config())
  return sync(home.config(), { endpoint: `http://127.0.0.1:${cloud}/api/ingest`, token: TOKEN }, options)
}
const learnings = async (port: number, query = '') => {
  const { syncedAt: _, ...body } = (await get(port, `/api/learnings${query}`)).body
  return body
}
const post = (body: object) =>
  fetch(`http://127.0.0.1:${cloud}/api/ingest`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.status)

describe('learnings in the cloud copy', () => {
  it('shows the same as the local panel, with the filter of project and the count of all of them', async () => {
    await home.put(CODER, note('| Uno | general | 1 | demo | activa |', '| Uno | general | 1 | otro | reforzada |', '| rota |'))
    await home.put(ROUTES, routes)
    expect(await send()).toMatchObject({ learnings: true, rejected: 0 })

    for (const query of ['', '?project=demo&period=all']) expect(await learnings(cloud, query)).toEqual(await learnings(local, query))
    const demo = await learnings(cloud, '?project=demo')
    expect(demo.agents.coder).toMatchObject({ loaded: 2, known: 2, skippedRows: 1, lessons: [{ text: 'Uno', projects: ['demo'] }] })
    expect(demo.routes.rows).toHaveLength(1)
    expect((await get(cloud, '/api/learnings')).body.syncedAt).toBeTruthy()
    expect(await send()).toMatchObject({ learnings: false })
  })

  it('keeps what it has of a note that cannot be read, even if the local state is lost', async () => {
    const path = await home.put(CODER, note('| Uno | general | 1 | demo | activa |'))
    await send()
    await chmod(path, 0o000)
    await send()
    expect((await learnings(cloud)).agents.coder).toMatchObject({ unreadable: true, loaded: 1 })
    expect(await learnings(cloud)).toEqual(await learnings(local))

    await rm(join(home.home, '.local/share/harness-dashboard'), { recursive: true })
    await send({ all: true })
    expect((await learnings(cloud)).agents.coder).toMatchObject({ unreadable: true, loaded: 1 })
  })

  it('is emptied by a full resend with the local state lost', async () => {
    await home.put(CODER, note('| Uno | general | 1 | demo | activa |'))
    await send()
    await rm(join(home.home, '.local/share/harness-dashboard'), { recursive: true })
    await rm(join(home.home, CODER))
    await send({ all: true })
    expect((await learnings(cloud)).agents.coder).toMatchObject({ read: true, known: 0, lessons: [] })
  })

  it('rejects a field it does not know and changes nothing', async () => {
    const empty = { rows: [], skippedRows: 0, unreadable: false }
    const row = { text: 'x', scope: '', times: 1, projects: [], added: null, repeated: null, state: 'activa' }
    const body = (extra: object) => ({ learnings: { coder: { ...empty, rows: [{ ...row, ...extra }] }, qa: empty, routes: empty } })
    expect(await post(body({ path: '/x' }))).toBe(400)
    expect(await post(body({ state: 'otra' }))).toBe(400)
    expect((await learnings(cloud)).agents.coder.known).toBe(0)
    expect(await post(body({}))).toBe(200)
    expect((await learnings(cloud)).agents.coder.known).toBe(1)
  })
})
