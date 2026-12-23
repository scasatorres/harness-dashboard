import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildOverview } from '../src/aggregate'
import type { Filters, SessionSummary, UsageBucket } from '../src/types'

// Invented data. Sonnet 5.6: 1M input = 2 US$.
const bucket = (day: string, over: Partial<UsageBucket> = {}): UsageBucket => ({
  day,
  model: 'claude-sonnet-5-6',
  longPrompt: false,
  usOnly: false,
  fast: false,
  webSearches: 0,
  input: 1_000_000,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRead: 0,
  output: 0,
  ...over,
})

function session(
  id: string,
  usage: UsageBucket[],
  { project = 'demo', isTest = false, reportedUsd = 0 } = {},
): SessionSummary {
  const lastDay = usage.map((u) => u.day).sort().at(-1)!
  return {
    schemaVersion: 4,
    id,
    project,
    projectFromGit: false,
    isTest,
    parts: {
      main: {
        agent: 'main',
        firstAt: `${lastDay}T12:00:00`,
        lastAt: `${lastDay}T12:00:00`,
        usage,
        skills: [],
        skippedLines: 0,
        aiTitle: null,
        customTitle: null,
        prs: [],
        costState: reportedUsd ? { totalCostUsd: reportedUsd, models: {} } : null,
        foreignMessages: false,
        size: 0,
        mtimeMs: 0,
        messageIds: [],
        invocationIds: [],
      },
    },
  }
}

// Today is Thursday 24 December: 17-23 against 10-16.
const NOW = new Date(2026, 11, 24, 15)
const filters = (over: Partial<Filters> = {}): Filters => ({ period: '7d', project: null, includeTests: false, ...over })
const of = (sessions: SessionSummary[], over: Partial<Filters> = {}, now = NOW) =>
  buildOverview(sessions, filters(over), now)
function ready(sessions: SessionSummary[], over: Partial<Filters> = {}, now = NOW) {
  const { comparison } = of(sessions, over, now)
  if (comparison.status !== 'ready') throw new Error(comparison.status)
  return comparison
}

/** Old enough for both periods to be covered. */
const old = session('old', [bucket('2026-10-01')])

describe('key figures', () => {
  const sessions = [
    old,
    session('a', [bucket('2026-12-24', { input: 100_000, cacheWrite5m: 100_000, cacheWrite1h: 100_000, cacheRead: 700_000 })]),
    session('b', [bucket('2026-12-20')], { project: 'otro' }),
    session('t', [bucket('2026-12-20')], { isTest: true }),
  ]

  it('counts today, and follows the project and test filters', () => {
    // a: 0.2 + 0.25 + 0.4 + 0.07 = 0.92 US$; b: 2 US$.
    const all = of(sessions)
    expect(all.figures.sessions).toBe(2)
    expect(all.figures.costPerSessionUsd).toBeCloseTo(1.46)
    // 700k read out of 2M of input.
    expect(all.figures.cacheUsePercentage).toBeCloseTo(35)
    expect(of(sessions, { project: 'demo' }).figures).toMatchObject({ sessions: 1, cacheUsePercentage: 70 })
    expect(of(sessions, { includeTests: true }).figures.sessions).toBe(3)
  })

  it('includes unattributed cost in the average and the comparison', () => {
    const list = [
      old,
      session('now', [bucket('2026-12-20')], { reportedUsd: 5 }),
      session('before', [bucket('2026-12-12')]),
    ]
    expect(of(list).figures.costPerSessionUsd).toBeCloseTo(5)
    expect(ready(list).cost).toEqual({ current: 5, previous: 2, changePercentage: 150 })
  })

  it('has no average when some tokens have no price, since it would read low', () => {
    const list = [
      session('priced', [bucket('2026-12-20')]),
      session('unknown', [bucket('2026-12-20', { model: 'claude-inventado-9' })]),
    ]
    expect(of(list).figures).toMatchObject({ sessions: 2, costPerSessionUsd: null })
  })

  it('has no average without a price and no cache use without input', () => {
    const list = [session('x', [bucket('2026-12-20', { model: 'claude-inventado-9', input: 0, output: 10 })])]
    expect(of(list).figures).toEqual({ sessions: 1, costPerSessionUsd: null, cacheUsePercentage: null })
  })
})

describe('comparison with the previous days', () => {
  const sessions = [
    old,
    session('today', [bucket('2026-12-24')]),
    session('yesterday', [bucket('2026-12-23')]),
    session('first', [bucket('2026-12-17', { input: 2_000_000 })]),
    session('before', [bucket('2026-12-16')]),
    session('start', [bucket('2026-12-10')]),
    session('older', [bucket('2026-12-09')]),
  ]

  it('takes closed days only, on both sides', () => {
    expect(ready(sessions)).toMatchObject({
      days: 7,
      current: { from: '2026-12-17', to: '2026-12-23' },
      previous: { from: '2026-12-10', to: '2026-12-16' },
      cost: { current: 6, previous: 4, changePercentage: 50 },
      sessions: { current: 2, previous: 2, changePercentage: 0 },
    })
  })

  it('takes 30 days against the 30 before', () => {
    expect(ready(sessions, { period: '30d' })).toMatchObject({
      current: { from: '2026-11-24', to: '2026-12-23' },
      previous: { from: '2026-10-25', to: '2026-11-23' },
      cost: { reason: 'previous-free' },
      sessions: { reason: 'previous-empty' },
    })
  })

  it('has none for all time', () => {
    expect(of(sessions, { period: 'all' }).comparison).toEqual({ status: 'all' })
  })

  it('needs data from the first of the previous days', () => {
    const since = (day: string, period: Filters['period'] = '7d') =>
      of([session('s', [bucket(day)]), session('n', [bucket('2026-12-20')])], { period }).comparison
    expect(since('2026-12-10').status).toBe('ready')
    expect(since('2026-12-11')).toEqual({ status: 'short', neededDays: 14, availableDays: 13 })
    expect(since('2026-10-25', '30d').status).toBe('ready')
    expect(since('2026-10-26', '30d')).toEqual({ status: 'short', neededDays: 60, availableDays: 59 })
    // Test sessions are not data.
    expect(of([session('t', [bucket('2026-10-01')], { isTest: true })], { includeTests: true }).comparison).toEqual({
      status: 'short',
      neededDays: 14,
      availableDays: 0,
    })
  })

  const unpriced = (day: string) => bucket(day, { model: 'claude-inventado-9' })

  it.each([
    ['previous-unpriced', [bucket('2026-12-20')], [unpriced('2026-12-12')]],
    ['previous-partly-unpriced', [bucket('2026-12-20')], [bucket('2026-12-12'), unpriced('2026-12-12')]],
    ['current-unpriced', [bucket('2026-12-20'), unpriced('2026-12-20')], [bucket('2026-12-12')]],
  ])('compares no cost but still sessions: %s', (reason, current, previous) => {
    const result = ready([old, session('c', current), session('p', previous)])
    expect(result.cost).toEqual({ reason })
    expect(result.sessions).toEqual({ current: 1, previous: 1, changePercentage: 0 })
  })

  it('ignores unpriced tokens of today', () => {
    const list = [old, session('c', [bucket('2026-12-20'), unpriced('2026-12-24')]), session('p', [bucket('2026-12-12')])]
    expect(ready(list).cost).toMatchObject({ changePercentage: 0 })
  })

  it('follows the project and test filters', () => {
    const list = [
      old,
      session('c', [bucket('2026-12-20')]),
      session('p', [bucket('2026-12-12')], { project: 'otro' }),
      session('t', [bucket('2026-12-12')], { isTest: true }),
    ]
    expect(ready(list, { project: 'demo' }).cost).toEqual({ reason: 'previous-free' })
    expect(ready(list, { project: 'otro' }).cost).toEqual({ current: 0, previous: 2, changePercentage: -100 })
    expect(ready(list, { includeTests: true }).cost).toEqual({ current: 2, previous: 4, changePercentage: -50 })
  })
})

describe('across daylight saving changes', () => {
  const zone = process.env.TZ
  beforeAll(() => {
    process.env.TZ = 'Europe/Madrid'
  })
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  it.each([
    // Just after midnight of the Monday that follows each change.
    [new Date(Date.UTC(2026, 2, 29, 22, 30)), ['2026-03-23', '2026-03-29'], ['2026-03-16', '2026-03-22']],
    [new Date(Date.UTC(2026, 9, 25, 23, 30)), ['2026-10-19', '2026-10-25'], ['2026-10-12', '2026-10-18']],
  ])('keeps whole days (%s)', (now, current, previous) => {
    expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-60)
    const result = ready([session('o', [bucket('2026-01-01')])], {}, now)
    expect(result.current).toEqual({ from: current[0], to: current[1] })
    expect(result.previous).toEqual({ from: previous[0], to: previous[1] })
  })
})
