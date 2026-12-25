import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collect, loadConfig, readDefects } from '../src'
import { DECOY, tempHome } from './fixtures'

// Everything here is invented.
let home: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => (home = await tempHome()))
afterEach(() => home.cleanup())

const NOTE = 'vault/Aprendizajes/Agentes/Defectos.md'
const URL = 'https://github.com/ejemplo/demo/pull'
const HEAD = '| Fecha | Proyecto | PR | coder | qa | Origen |\n| --- | --- | --- | --- | --- | --- |\n'
const collected = async () => {
  const config = home.config()
  await collect(config)
  return readDefects(config.dataDir)
}

describe('defect note', () => {
  it('reads the rows of the table, after the frontmatter and the prose', async () => {
    await home.put(
      NOTE,
      `---\ntipo: registro\n---\n# Defectos\n\nUna fila por PR, como \`| Fecha |\`.\n\n${HEAD}` +
        `| 2026-12-01 | demo | ${URL}/1 | 0/2/1 | — | anotada |\n` +
        `|2026-12-02|demo|${URL}/2|—|0/0/0|reconstruida\n` +
        `  |  2026-12-03  |  demo  |  [#3](${URL}/3)  |  1 / 0 / 0  |  —  |  anotada  |  \n` +
        `\n2026 es un año cualquiera.\n`,
    )
    expect(await collected()).toEqual({
      skippedRows: 0,
      rows: [
        { date: '2026-12-01', project: 'demo', pr: `${URL}/1`, coder: { blocking: 0, important: 2, minor: 1 }, qa: null, reconstructed: false },
        { date: '2026-12-02', project: 'demo', pr: `${URL}/2`, coder: null, qa: { blocking: 0, important: 0, minor: 0 }, reconstructed: true },
        { date: '2026-12-03', project: 'demo', pr: `${URL}/3`, coder: { blocking: 1, important: 0, minor: 0 }, qa: null, reconstructed: false },
      ],
    })
  })

  it('skips and counts unreadable rows without keeping their text', async () => {
    const good = `| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |`
    const bad = [
      `| 2026-02-30 | ${DECOY} | ${URL}/2 | 0/1/0 | — | anotada |`,
      `| 2026-12-02 | ${DECOY} | http://example.com/2 | 0/1/0 | — | anotada |`,
      `| 2026-12-02 | ${DECOY} | javascript:alert(1) | 0/1/0 | — | anotada |`,
      `| 2026-12-02 | ${DECOY} | ${URL}/2 | 1 | — | anotada |`,
      `| 2026-12-02 | ${DECOY} | ${URL}/2 | 0/1/0 | — | otra |`,
      `| 2026-12-02 | ${DECOY} | ${URL}/2 |`,
      DECOY,
    ]
    // The blank line in the middle does not hide the last row.
    await home.put(NOTE, `${HEAD}${good}\n${bad.join('\n')}\n\n${good}\n`)
    const config = home.config()
    const log = await collected()
    expect(log.rows).toHaveLength(2)
    expect(log.skippedRows).toBe(7)
    expect(await readFile(join(config.dataDir, 'defects.json'), 'utf8')).not.toContain(DECOY)
  })

  it('does not read an address without both slashes, which the cloud would refuse', async () => {
    await home.put(NOTE, `${HEAD}| 2026-12-01 | demo | https:/github.com/ejemplo/demo/pull/1 | 0/1/0 | — | anotada |\n`)
    expect(await collected()).toEqual({ rows: [], skippedRows: 1 })
  })

  it('has no rows without a note, with an empty one, or once it is removed', async () => {
    const none = { rows: [], skippedRows: 0 }
    expect(await collected()).toEqual(none)
    const file = await home.put(NOTE, '')
    expect(await collected()).toEqual(none)
    await home.put(NOTE, `${HEAD}| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |\n`)
    expect((await collected()).rows).toHaveLength(1)
    await rm(file)
    expect(await collected()).toEqual(none)
  })

  it('reads or counts rows without a leading pipe after a blank line', async () => {
    const bare = `2026-12-02 | demo | ${URL}/2 | 0/1/0 | — | anotada`
    await home.put(NOTE, `${HEAD}| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |\n\n${bare}\n${bare.replace('0/1/0', '1')}\n`)
    const log = await collected()
    expect(log.rows).toHaveLength(2)
    expect(log.skippedRows).toBe(1)
  })

  it('does not take later prose with pipes for a row', async () => {
    await home.put(NOTE, `${HEAD}| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |\n\nVer [[Coder|coder]] y [[QA|qa]]\n`)
    expect((await collected()).skippedRows).toBe(0)
  })

  it('keeps what it had when the note cannot be read', async () => {
    const file = await home.put(NOTE, `${HEAD}| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |\n`)
    expect((await collected()).rows).toHaveLength(1)
    // A folder in its place cannot be read, and is not a missing note.
    await rm(file)
    await mkdir(file)
    expect((await collected()).rows).toHaveLength(1)
  })

  it('is looked for in the harness folder without a vault', async () => {
    await home.put('.claude/CLAUDE.md', '')
    await home.put('.config/claude-harness/agentes/Defectos.md', `${HEAD}| 2026-12-01 | demo | ${URL}/1 | 0/1/0 | — | anotada |\n`)
    expect((await collected()).rows).toHaveLength(1)
    expect(loadConfig({ HOME: home.home }).stableDefectsPerPr).toBe(0.5)
  })
})
