import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collect } from '../../../../packages/collector/src'
import { tempHome } from '../../../../packages/collector/test/fixtures'
import { fileStore } from '../../src/data/file-store'
import { createApp } from '../../src/http/app'
import { closeServers, get, listen } from '../support/app'

// Everything here is invented.
let home: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => (home = await tempHome()))
afterEach(async () => {
  closeServers()
  await home.cleanup()
})

describe('GET /api/defects', () => {
  it('serves the collected note with the filters of the address', async () => {
    await home.put(
      'vault/Aprendizajes/Agentes/Defectos.md',
      '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n' +
        '| 2020-01-01 | demo | https://example.com/demo/pull/1 | 1/2/5 | — | anotada |\n' +
        '| 2020-01-02 | other | https://example.com/other/pull/2 | 0/0/0 | 0/1/0 | reconstruida |\n' +
        '| roto |\n',
    )
    const config = home.config()
    await collect(config)
    const app = createApp({ store: fileStore(config.dataDir), vaultDir: config.vaultDir, mandatorySkills: [] })
    const { port } = await listen(app)

    const { body } = await get(port, '/api/defects?period=all&project=demo')
    expect(body).toMatchObject({ logged: true, skippedRows: 1, threshold: 0.5, scaleMax: 4 })
    expect(body.agents.coder.points).toMatchObject([{ counts: { blocking: 1, important: 2, minor: 5 } }])
    expect(body.agents.qa).toMatchObject({ points: [], lastDate: null, status: { kind: 'few', count: 0 } })
    expect(body.rows).toHaveLength(1)

    // The default period hides old rows, but they still count for the status.
    const week = (await get(port, '/api/defects')).body
    expect(week.rows).toEqual([])
    expect(week.agents.coder).toMatchObject({ lastDate: '2020-01-02', status: { count: 2 } })
  })
})
