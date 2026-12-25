import { describe, expect, it } from 'vitest'
import { buildDefects, defectStatus, type DefectPoint, type DefectRow, type Filters } from '../src'

// Everything here is invented.
const NOW = new Date('2026-12-20T12:00:00')
const all: Filters = { period: 'all', project: null, includeTests: false }

const counts = (serious: number, minor = 0) => ({ blocking: 0, important: serious, minor })
const row = (day: number, coder: number | null, qa: number | null = null, project = 'demo'): DefectRow => ({
  date: `2026-12-${String(day).padStart(2, '0')}`,
  project,
  pr: `https://example.com/${project}/pull/${day}`,
  coder: coder === null ? null : counts(coder),
  qa: qa === null ? null : counts(qa),
  reconstructed: false,
})

// Sums of the last 10: up to the 10th, 17; up to the 11th, 19; up to the 12th, 17.
const TWELVE = [3, 2, 4, 1, 0, 2, 1, 3, 0, 1, 5, 0].map((n, i) => row(i + 1, n))
const build = (rows: DefectRow[], filters: Partial<Filters> = {}) =>
  buildDefects({ rows, skippedRows: 0 }, { ...all, ...filters }, 0.5, NOW)

describe('points and moving average', () => {
  it('draws 12 known rows, with the average from the 10th on', () => {
    const { points } = build(TWELVE).agents.coder
    expect(points.map((p) => p.counts.important)).toEqual([3, 2, 4, 1, 0, 2, 1, 3, 0, 1, 5, 0])
    expect(points.map((p) => p.average)).toEqual([null, null, null, null, null, null, null, null, null, 1.7, 1.9, 1.7])
  })

  it('counts blocking and important, never minor', () => {
    const rows = TWELVE.map((r) => ({ ...r, coder: { blocking: 1, important: 1, minor: 9 } }))
    const { agents, scaleMax } = build(rows)
    expect(agents.coder.points.at(-1)!.average).toBe(2)
    expect(agents.coder.points.at(-1)!.counts.minor).toBe(9)
    expect(scaleMax).toBe(4)
  })

  it('leaves out of an agent the pull requests it did not work on, but not its clean ones', () => {
    // Ten rows where qa worked, all with 2, then one without it and one with 0/0/0.
    const rows = [...Array.from({ length: 10 }, (_, i) => row(i + 1, 0, 2)), row(11, 0, null), row(12, 0, 0)]
    const { points } = build(rows).agents.qa
    expect(points).toHaveLength(11)
    expect(points.at(-1)).toMatchObject({ date: '2026-12-12', average: 1.8 })
    expect(points.at(-1)!.counts).toEqual({ blocking: 0, important: 0, minor: 0 })
  })

  it('sorts by date and keeps the file order of one date', () => {
    const rows = [row(2, 1), { ...row(1, 2), pr: 'https://example.com/b' }, { ...row(1, 3), pr: 'https://example.com/a' }]
    expect(build(rows).agents.coder.points.map((p) => p.counts.important)).toEqual([2, 3, 1])
  })
})

/** The last 10 add up to `last` and the 10 before them to `previous`. */
function points(previous: number, last: number): DefectPoint[] {
  const half = (sum: number) => [sum, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  return [...half(previous), ...half(last)].map((n) => ({
    date: '2026-12-01',
    project: 'demo',
    pr: 'https://example.com/1',
    counts: counts(n),
    reconstructed: false,
    average: null,
  }))
}

describe('status', () => {
  it('needs 20 pull requests', () => {
    expect(defectStatus(points(0, 0).slice(1), 0.5)).toEqual({ kind: 'few', count: 19, needed: 20 })
  })
  it.each([
    ['stable', 5, 5],
    ['stable', 5, 0],
    ['unchanged', 5, 6],
    ['unchanged', 8, 7],
    ['improves', 12, 6],
    ['improves', 8, 6],
    ['worsens', 6, 12],
    ['worsens', 0, 6],
  ] as const)('is %s with %i before and %i last', (kind, previous, last) => {
    expect(defectStatus(points(previous, last), 0.5)).toMatchObject({ kind, previous, last })
  })
})

describe('filters', () => {
  const rows = [...Array.from({ length: 20 }, (_, i) => row(i + 1, 3)), row(20, 6, null, 'other')]

  it('applies the project to points, status and scale', () => {
    expect(build(rows).scaleMax).toBe(6)
    expect(build(rows).agents.coder.points).toHaveLength(21)
    const demo = build(rows, { project: 'demo' })
    expect(demo.scaleMax).toBe(4)
    expect(demo.agents.coder.points).toHaveLength(20)
    expect(demo.agents.coder.status).toMatchObject({ last: 30, previous: 30 })
    expect(build(rows, { project: 'other' }).agents.coder.status).toMatchObject({ kind: 'few', count: 1 })
  })

  it('applies the period only to what is shown', () => {
    const week = build(rows, { period: '7d', project: 'demo' })
    expect(week.agents.coder.points.map((p) => p.date.slice(-2))).toEqual(['14', '15', '16', '17', '18', '19', '20'])
    expect(week.agents.coder.points[0]!.average).toBe(3)
    expect(week.agents.coder.status).toMatchObject({ kind: 'unchanged', last: 30, previous: 30 })
    expect(week.rows).toHaveLength(7)
    expect(build(rows, { period: '7d', includeTests: true, project: 'demo' }).rows).toEqual(week.rows)
  })

  it('rounds an odd scale up to the next even number', () => {
    expect(build([row(1, 5)]).scaleMax).toBe(6)
  })
})

it('keeps a threshold above every point inside the scale', () => {
  const filters = { period: 'all', project: null, includeTests: false } as const
  expect(buildDefects({ rows: [], skippedRows: 0 }, filters, 7.5).scaleMax).toBe(8)
})
