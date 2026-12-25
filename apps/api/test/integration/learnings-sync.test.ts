import { afterEach, describe, expect, it } from 'vitest'
import { collect, sync } from '../../../../packages/collector/src'
import { DECOY, tempHome } from '../../../../packages/collector/test/fixtures'
import { closeServers, TOKEN } from '../support/app'
import { accept, capture } from '../support/collector'

// Acceptance tests of what the learnings send to the cloud. Everything here is invented.
const NOTE = `---
tipo: ${DECOY}-frontmatter
---
# ${DECOY}-title

${DECOY}-prose

| Lección | Ámbito | Veces | Proyectos | Estado |
|---|---|---|---|---|
| Cierra lo que abras. | general | 2 | demo | activa |
| ${DECOY}-badrow | general | muchas | demo | activa |

## Otra tabla

| Privado | Valor |
|---|---|
| ${DECOY}-other | 1 |
`

let home: Awaited<ReturnType<typeof tempHome>>
afterEach(async () => {
  closeServers()
  await home.cleanup()
})

const run = async (url: string) => {
  await collect(home.config())
  return sync(home.config(), { endpoint: `${url}/api/ingest`, token: TOKEN }, { retryDelays: [] })
}
const sentLearnings = (bodies: string[]) => bodies.map((b) => JSON.parse(b).learnings).filter(Boolean)

describe('learnings sent to the cloud', () => {
  it('carry only the named fields of the rows of the known table', async () => {
    home = await tempHome()
    await home.put('vault/Aprendizajes/Agentes/coder.md', NOTE)
    const cloud = await capture()
    await run(cloud.url)
    expect(cloud.bodies.join('')).not.toContain(DECOY)
    const [sent] = sentLearnings(cloud.bodies)
    expect(Object.keys(sent).sort()).toEqual(['coder', 'qa', 'routes'])
    expect(Object.keys(sent.coder.rows[0]).sort()).toEqual(['added', 'projects', 'repeated', 'scope', 'state', 'text', 'times'])
    expect(sent.coder.skippedRows).toBe(1)
  })

  it('are sent again after a failed delivery, and not again once stored', async () => {
    home = await tempHome()
    await home.put('vault/Aprendizajes/Agentes/coder.md', NOTE)
    let down = true
    const cloud = await capture((_body, res) => (down ? void res.writeHead(500).end() : accept(res)))
    await run(cloud.url).catch(() => {})
    down = false
    cloud.bodies.length = 0
    expect(await run(cloud.url)).toMatchObject({ learnings: true })
    expect(sentLearnings(cloud.bodies)).toHaveLength(1)
    cloud.bodies.length = 0
    expect(await run(cloud.url)).toMatchObject({ learnings: false })
    expect(sentLearnings(cloud.bodies)).toHaveLength(0)
  })

  it('tell of a first note that cannot be read, with nothing sent before', async () => {
    home = await tempHome()
    const cloud = await capture()
    await run(cloud.url)
    expect(sentLearnings(cloud.bodies)).toHaveLength(0)
    await home.put('vault/Aprendizajes/Agentes/qa.md', '| Otra | Tabla |\n|---|---|\n')
    await run(cloud.url)
    expect(sentLearnings(cloud.bodies)).toMatchObject([{ qa: { rows: null, unreadable: true } }])
  })
})
