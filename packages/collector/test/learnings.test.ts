import { chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collect } from '../src/collect'
import { toCloudLearnings } from '../src/cloud-summary'
import { parseDefects } from '../src/defects'
import { parseLessons, parseRoutes } from '../src/learnings'
import { readLearnings } from '../src/storage'
import { DECOY, tempHome } from './fixtures'

// Everything here is invented.
const HEAD = '| Lección | Ámbito | Veces | Proyectos | Estado |\n| --- | --- | --- | --- | --- |\n'
const DATED = '| Lección | Ámbito | Veces | Proyectos | Desde | Repetida | Estado |\n|---|---|---|---|---|---|---|\n'
const ROUTES = '| Situación | Ruta | Resultado | Veces | Proyectos | Estado |\n|---|---|---|---|---|---|\n'
const lesson = (extra = {}) => ({
  text: 'Cierra lo que abras.',
  scope: 'general',
  times: 2,
  projects: ['demo', 'otro'],
  added: null,
  repeated: null,
  state: 'activa',
  ...extra,
})
const LINE = '| Cierra lo que abras. | general | 2 | demo, otro | activa |\n'

describe('lessons note', () => {
  it('reads the current format', () => {
    expect(parseLessons(`# Lecciones\n\n${HEAD}${LINE}`)).toEqual({ rows: [lesson()], skippedRows: 0, unreadable: false })
  })

  it('reads the format with dates, empty or with a dash', () => {
    const note = `${DATED}| Cierra lo que abras. | general | 2 | demo, otro | 2026-03-01 | 2026-03-09 | activa |
| Cierra lo que abras. | general | 2 | demo, otro | 2026-03-01 | — | reforzada |
| Cierra lo que abras. | general | 2 | demo, otro |  |  | retirada |
`
    expect(parseLessons(note).rows).toEqual([
      lesson({ added: '2026-03-01', repeated: '2026-03-09' }),
      lesson({ added: '2026-03-01', state: 'reforzada' }),
      lesson({ state: 'retirada' }),
    ])
  })

  it('accepts what a person writes by hand', () => {
    const note = `${HEAD}| Usa \`a \\| b\`. | general | 1 | demo | Activa

Sin barra inicial. | qa | 3 | | reforzada
| Cierra lo que abras. | general | 2 | demo, otro | activa |
| Cierra lo que abras. | general | 2 | demo, otro | activa |
`
    const { rows, skippedRows } = parseLessons(note)
    expect(skippedRows).toBe(0)
    expect(rows).toMatchObject([
      { text: 'Usa `a | b`.', state: 'activa' },
      { text: 'Sin barra inicial.', projects: [], state: 'reforzada' },
      lesson(),
      lesson(),
    ])
  })

  it('counts bad rows and does not keep their text', () => {
    const note = `${DATED}| ${DECOY} | general | muchas | demo |  |  | activa |
| ${DECOY} | general | 1 | demo |  |  | pendiente |
| ${DECOY} | general | 1 | demo | 2026-02-30 |  | activa |
| ${DECOY} | general | 1 | demo | activa |
`
    expect(parseLessons(note)).toEqual({ rows: [], skippedRows: 4, unreadable: false })
  })

  it('cannot read a note with text but no table it knows, unlike an empty one or one with only the header', () => {
    const unread = { rows: null, skippedRows: 0, unreadable: true }
    const renamed = `${HEAD}${LINE}`.replace('Veces', 'Número')
    for (const note of [renamed, '# Lecciones\n']) {
      expect(parseLessons(note)).toEqual(unread)
      expect(parseRoutes(note)).toEqual(unread)
    }
    for (const note of ['', ' \n\n', HEAD]) expect(parseLessons(note)).toEqual({ rows: [], skippedRows: 0, unreadable: false })
  })

  it('reads routes', () => {
    const note = `${ROUTES}| Falla la CI | \`coder\` | Arreglado | 3 | demo | confirmado |\n| ${DECOY} | x | y | 1 | demo | dudoso |\n`
    expect(parseRoutes(note)).toEqual({
      rows: [{ situation: 'Falla la CI', route: '`coder`', result: 'Arreglado', times: 3, projects: ['demo'], state: 'confirmado' }],
      skippedRows: 1,
      unreadable: false,
    })
  })

  it('leaves out of what is sent anything not named', () => {
    const note = { rows: [{ ...lesson(), note: DECOY }], skippedRows: 0, unreadable: false, path: DECOY }
    const sent = toCloudLearnings({ coder: note, qa: note, routes: { rows: [], skippedRows: 0, unreadable: false } } as any)
    expect(JSON.stringify(sent)).not.toContain(DECOY)
    expect(sent.coder).toEqual({ rows: [lesson()], skippedRows: 0, unreadable: false })
  })
})

describe('defect log with who found each defect and the rounds', () => {
  it('reads the eight columns and counts a short row as unreadable', () => {
    const note = `| Fecha | Proyecto | PR | coder | qa | Halla | Rondas | Origen |
|---|---|---|---|---|---|---|---|
| 2026-03-10 | demo | https://example.com/demo/pull/1 | 1/0/2 | — | 1/0/0/0/0 | 2 | anotada |
| 2026-03-10 | demo | https://example.com/demo/pull/2 | 1/0/2 | — | anotada |
`
    expect(parseDefects(note)).toMatchObject({
      rows: [{ pr: 'https://example.com/demo/pull/1', coder: { blocking: 1 }, qa: null, reconstructed: false, rounds: 2 }],
      skippedRows: 1,
    })
  })
})

describe('collect of the learnings', () => {
  let home: Awaited<ReturnType<typeof tempHome>>
  const CODER = 'vault/Aprendizajes/Agentes/coder.md'
  beforeEach(async () => (home = await tempHome()))
  afterEach(async () => home.cleanup())

  const run = async () => {
    await collect(home.config())
    return readLearnings(home.config().dataDir)
  }

  it('reads the three notes of the vault', async () => {
    await home.put(CODER, HEAD + LINE)
    await home.put('vault/Aprendizajes/Agentes/qa.md', HEAD + LINE)
    await home.put('vault/Aprendizajes/Enrutado.md', `${ROUTES}| a | b | c | 1 | demo | norma |\n`)
    const read = await run()
    expect([read.coder.rows?.length, read.qa.rows?.length, read.routes.rows?.length]).toEqual([1, 1, 1])
  })

  it('reads them from the harness folder without a vault', async () => {
    await rm(join(home.home, '.claude/CLAUDE.md'))
    await home.put('.config/claude-harness/agentes/coder.md', HEAD + LINE)
    await home.put('.config/claude-harness/Enrutado.md', `${ROUTES}| a | b | c | 1 | demo | norma |\n`)
    const read = await run()
    expect([read.coder.rows?.length, read.qa.rows?.length, read.routes.rows?.length]).toEqual([1, 0, 1])
  })

  it('keeps the last data of a note that cannot be read, and empties that of a missing one', async () => {
    const path = await home.put(CODER, HEAD + LINE)
    await run()
    await chmod(path, 0o000)
    expect((await run()).coder).toEqual({ rows: [lesson()], skippedRows: 0, unreadable: true })
    await chmod(path, 0o600)
    await rm(path)
    expect((await run()).coder).toEqual({ rows: [], skippedRows: 0, unreadable: false })
  })

  it('keeps the last data of a note that loses its table', async () => {
    await home.put(CODER, HEAD + LINE)
    await run()
    await home.put(CODER, '# Lecciones\n\nsin tabla\n')
    expect((await run()).coder).toEqual({ rows: [lesson()], skippedRows: 0, unreadable: true })
    await home.put(CODER, HEAD)
    expect((await run()).coder).toEqual({ rows: [], skippedRows: 0, unreadable: false })
  })

  it('gives no rows for a note it has never been able to read', async () => {
    await chmod(await home.put(CODER, HEAD + LINE), 0o000)
    expect((await run()).coder).toEqual({ rows: null, skippedRows: 0, unreadable: true })
  })

  it('gives no rows for a note that did not exist before turning unreadable', async () => {
    await run()
    await home.put(CODER, '| Otra | Tabla |\n|---|---|\n')
    expect((await run()).coder).toEqual({ rows: null, skippedRows: 0, unreadable: true })
  })

  it('drops the damaged entries of what it stored', async () => {
    await home.put(
      '.local/share/harness-dashboard/learnings.json',
      JSON.stringify({ coder: { rows: [lesson(), { text: 1 }], skippedRows: 0, unreadable: false }, qa: 7 }),
    )
    const read = await readLearnings(home.config().dataDir)
    expect(read.coder).toEqual({ rows: [lesson()], skippedRows: 1, unreadable: false })
    expect(read.qa).toEqual({ rows: null, skippedRows: 0, unreadable: true })
  })
})
