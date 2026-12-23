import { buildOverview, type DayRow, type SessionSummary } from '@harness-dashboard/shared'
import { describe, expect, it } from 'vitest'
import { dailySeries, dayCell, dayDescription, dayTotal } from '../src/lib/daily'
import { NB } from '../src/lib/format'

const bucket = (day: string, model: string, fast = false) => ({
  day, model, fast, longPrompt: false, usOnly: false, webSearches: 0,
  input: 1_000_000, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0,
})

/** Invented session: only the fields the aggregate reads. */
const session = {
  id: 's', project: 'demo', isTest: false,
  parts: {
    main: {
      agent: 'main', skills: [], prs: [], skippedLines: 0, costState: null, foreignMessages: false,
      usage: [
        bucket('2020-01-01', 'claude-inventado-9'),
        bucket('2020-01-02', 'claude-inventado-9'),
        bucket('2020-01-02', 'claude-opus-4-8'),
        bucket('2020-01-04', 'claude-opus-4-8'),
        // Sonnet 4.6 has no fast price.
        bucket('2020-01-04', 'claude-sonnet-4-6', true),
        bucket('2020-01-05', 'claude-sonnet-4-6'),
      ],
    },
  },
} as unknown as SessionSummary

const days: DayRow[] = buildOverview(
  [session],
  { period: 'all', project: null, includeTests: false },
  new Date(2020, 0, 5, 12),
).daily
const series = dailySeries(days)
const opus = series.find((s) => s.key === 'claude-opus-4-8')!
const sonnet = series.find((s) => s.key === 'claude-sonnet-4-6')!

describe('daily cost with unpriced usage', () => {
  it('has no figure for a day with only unpriced usage', () => {
    expect(days[0]).toMatchObject({ costUsd: null, unpriced: ['claude-inventado-9'] })
    expect(dayTotal(days[0]!)).toBe('sin precio')
    expect(dayDescription(days[0]!, 0, series)).toMatch(/: sin precio$/)
  })
  it('says the total is partial when part of the day has no price', () => {
    expect(dayTotal(days[1]!)).toBe(`5,00${NB}US$ (parcial)`)
    expect(dayDescription(days[1]!, 1, series)).toContain('(parcial)')
  })
  it('keeps zero for a day without usage', () => {
    expect(dayTotal(days[2]!)).toBe(`0,00${NB}US$`)
    expect(dayCell(days[2]!, opus, 2)).toBe(`0,00${NB}US$`)
  })
  it('names the missing figure of a model that has a column', () => {
    expect(dayCell(days[3]!, sonnet, 3)).toBe('sin precio')
    expect(dayCell(days[4]!, sonnet, 4)).toBe(`3,00${NB}US$`)
  })
})
