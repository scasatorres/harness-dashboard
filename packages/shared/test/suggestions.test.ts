import { describe, expect, it } from 'vitest'
import {
  buildDefects,
  buildLearnings,
  gotWorse,
  noLearnings,
  type DefectRow,
  type Filters,
  type Learnings,
  type Lesson,
} from '../src'

// Everything here is invented.
const NOW = new Date('2026-12-20T12:00:00')
const all: Filters = { period: 'all', project: null, includeTests: false }
const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10)

const row = (n: number, serious: number | null, extra: Partial<DefectRow> = {}): DefectRow => ({
  date: day(n),
  project: 'demo',
  pr: `https://example.com/demo/pull/${n}`,
  coder: serious === null ? null : { blocking: 0, important: serious, minor: 0 },
  qa: null,
  reconstructed: false,
  ...extra,
})
const origins = (qa: number, review = 0) => ({ qa, review, designer: 0, ci: 0, user: 0 })

describe('who finds the serious defects of coder', () => {
  const finders = (rows: DefectRow[], filters: Partial<Filters> = {}) =>
    buildDefects({ rows, skippedRows: 0 }, [], { ...all, ...filters }, 0.5, NOW).finders

  it('shares out only the rows that add up, and averages the known rounds', () => {
    const rows = [
      row(1, 3, { foundBy: origins(1, 2), rounds: 3 }),
      row(2, 2, { foundBy: origins(1), rounds: 1 }),
      row(3, 1),
      row(4, null, { rounds: 9 }),
    ]
    expect(finders(rows)).toEqual({
      known: true,
      coderPrs: 3,
      withData: 2,
      withFinders: 2,
      mismatched: 1,
      sums: origins(1, 2),
      rounds: { sum: 4, prs: 2 },
    })
  })

  it('follows the project and the period, and tells no data from none in the period', () => {
    const rows = [row(1, 1, { foundBy: origins(1) }), row(2, 1, { project: 'otro' })]
    expect(finders(rows, { period: '7d' })).toMatchObject({ known: true, coderPrs: 0, withData: 0 })
    expect(finders(rows, { project: 'otro' })).toMatchObject({ known: false, coderPrs: 1, withData: 0 })
    expect(finders(rows, { project: 'demo' }).rounds).toEqual({ sum: 0, prs: 0 })
  })
})

const lesson = (extra: Partial<Lesson> = {}): Lesson => ({
  text: 'Invented.',
  scope: '',
  times: 1,
  projects: ['demo'],
  added: day(10),
  repeated: null,
  state: 'activa',
  ...extra,
})
const notes = (coder: Lesson[]): Learnings => ({
  ...noLearnings(),
  coder: { rows: coder, skippedRows: 0, unreadable: false },
})
const filler = (n: number) => Array.from({ length: n }, () => lesson({ added: null }))
/** Pull requests of coder on the days after the 10th, one each, plus one on the 10th itself. */
const after = (n: number) => [row(10, 9), ...Array.from({ length: n }, (_, i) => row(11 + i, 0))]
const coderOf = (lessons: Lesson[], rows: DefectRow[], filters: Partial<Filters> = {}) =>
  buildLearnings(notes(lessons), { ...all, ...filters }, { rows, skippedRows: 0 }).agents.coder
const candidates = (lessons: Lesson[], rows: DefectRow[]) => coderOf(lessons, rows).lessons.map((l) => l.prunePrs)

describe('lessons to retire or merge', () => {
  it('needs 17 loaded lessons and 20 pull requests opened after the day it was added', () => {
    expect(candidates([lesson(), ...filler(16)], after(20))[0]).toBe(20)
    expect(candidates([lesson(), ...filler(15), lesson({ state: 'retirada' })], after(20))[0]).toBeNull()
    expect(candidates([lesson(), ...filler(16)], after(19))[0]).toBeNull()
  })

  it('leaves out those repeated, reinforced, retired or without a date', () => {
    const lessons = [
      lesson({ repeated: day(12) }),
      lesson({ state: 'reforzada' }),
      lesson({ state: 'retirada' }),
      lesson({ added: null }),
      ...filler(16),
    ]
    expect(candidates(lessons, after(25)).filter((n) => n !== null)).toEqual([])
  })

  it('counts the pull requests of all the projects, whatever the filters', () => {
    const rows = after(20).map((r) => ({ ...r, project: 'otro' }))
    const [first] = coderOf([lesson(), ...filler(16)], rows, { project: 'demo', period: '7d' }).lessons
    expect(first!.prunePrs).toBe(20)
  })
})

describe('before and after a batch', () => {
  // 1 to 9 and 10th day: before. Serious defects: 12 pull requests before, 11 after.
  const rows = [
    ...[5, 5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1].map((n, i) => row(i + 1, n)),
    row(13, 50),
    ...[2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 7].map((n, i) => row(14 + i, n)),
  ]
  const added = day(13)

  it('takes the 10 on each side, leaving out those of the day, also under a project filter', () => {
    const { batches, lessons } = coderOf([lesson({ added })], rows, { project: 'otro' })
    expect(lessons).toEqual([])
    expect(batches).toEqual([{ added, before: { prs: 10, serious: 10 }, after: { prs: 10, serious: 12 } }])
  })

  it('got worse from 2 more serious defects in the 10, only with both sides complete', () => {
    const side = (serious: number, prs = 10) => ({ prs, serious })
    expect(gotWorse({ added, before: side(10), after: side(12) })).toBe(true)
    expect(gotWorse({ added, before: side(10), after: side(11) })).toBe(false)
    expect(gotWorse({ added, before: side(0, 9), after: side(20) })).toBe(false)
  })

  it('has no figures without a log, and none for retired lessons', () => {
    expect(coderOf([lesson()], []).batches).toBeNull()
    expect(buildLearnings(notes([lesson()]), all).agents.coder.batches).toBeNull()
    expect(coderOf([lesson({ state: 'retirada' })], rows).batches).toEqual([])
  })
})
