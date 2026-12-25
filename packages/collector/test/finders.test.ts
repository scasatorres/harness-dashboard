import { describe, expect, it } from 'vitest'
import { parseDefects } from '../src/defects'

// Everything here is invented.
const HEAD = '| Fecha | Proyecto | PR | coder | qa | Halla | Rondas | Origen |\n|---|---|---|---|---|---|---|---|\n'
const line = (finders: string, rounds: string) =>
  `| 2026-03-10 | demo | https://example.com/demo/pull/1 | 0/3/0 | — | ${finders} | ${rounds} | anotada |\n`
const read = (finders: string, rounds: string) => parseDefects(HEAD + line(finders, rounds))

describe('who found and review rounds', () => {
  it('reads the five origins in order and the rounds, with or without spaces and closing pipe', () => {
    const expected = { foundBy: { qa: 1, review: 2, designer: 3, ci: 4, user: 5 }, rounds: 2 }
    expect(read('1/2/3/4/5', '2').rows[0]).toMatchObject(expected)
    expect(parseDefects(HEAD + line('1 / 2 / 3 / 4 / 5', '2').replace(/ \|\n$/, '\n')).rows[0]).toMatchObject(expected)
  })

  it('leaves unknown what says «—», never as 0', () => {
    const [row] = read('—', '—').rows
    expect(row).not.toHaveProperty('foundBy')
    expect(row).not.toHaveProperty('rounds')
    expect(read('—', '0').rows[0]!.rounds).toBe(0)
  })

  it('keeps a row whose origins do not add up', () => {
    expect(read('1/0/0/0/0', '1')).toMatchObject({ skippedRows: 0, rows: [{ foundBy: { qa: 1 } }] })
  })

  it.each(['', '1/2/3/4', '1/2/3/4/5/6', 'a/0/0/0/0', '-1/0/0/0/0', '1,0,0,0,0'])('skips the row with Halla «%s»', (cell) => {
    expect(read(cell, '1')).toEqual({ rows: [], skippedRows: 1 })
  })

  it.each(['', 'dos', '1.5', '-1', '1/2'])('skips the row with Rondas «%s»', (cell) => {
    expect(read('—', cell)).toEqual({ rows: [], skippedRows: 1 })
  })

  it('reads the six column table as before', () => {
    const note = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n| 2026-03-10 | demo | https://example.com/demo/pull/1 | 0/1/0 | — | anotada |\n'
    expect(Object.keys(parseDefects(note).rows[0]!).sort()).toEqual(['coder', 'date', 'pr', 'project', 'qa', 'reconstructed'])
  })
})
