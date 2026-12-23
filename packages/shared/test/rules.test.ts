import { describe, expect, it } from 'vitest'
import { buildSkills } from '../src/aggregate'
import { bucketCost } from '../src/pricing'
import { buildQuota } from '../src/quota'
import type { SessionSummary, UsageBucket } from '../src/types'

const bucket = (over: Partial<UsageBucket>): UsageBucket => ({
  day: '2026-03-10',
  model: 'claude-sonnet-5-6',
  longPrompt: false,
  usOnly: false,
  fast: false,
  webSearches: 0,
  input: 1_000_000,
  cacheWrite5m: 1_000_000,
  cacheWrite1h: 1_000_000,
  cacheRead: 1_000_000,
  output: 1_000_000,
  ...over,
})

describe('prices', () => {
  it('prices every kind of token', () => {
    expect(bucketCost(bucket({}))).toBeCloseTo(2 + 2.5 + 4 + 0.1 + 10)
    expect(bucketCost(bucket({ model: 'claude-haiku-4-5-20251001', webSearches: 2 }))).toBeCloseTo(9.35 + 0.02)
  })

  it('applies long prompt, region and fast rates', () => {
    expect(bucketCost(bucket({ model: 'claude-haiku-5-5', longPrompt: true }))).toBeCloseTo(4.675)
    expect(bucketCost(bucket({ usOnly: true }))).toBeCloseTo(18.6 * 1.1)
    expect(bucketCost(bucket({ model: 'claude-opus-5-6', fast: true }))).toBeCloseTo(8 + 10 + 16 + 0.4 + 40)
  })

  it('has no price for unknown models', () => {
    expect(bucketCost(bucket({ model: 'claude-future-9' }))).toBeNull()
    expect(bucketCost(bucket({ fast: true }))).toBeNull()
  })
})

describe('quota', () => {
  const five = (at: number, usedPercentage: number, resetsAt: number) => ({ at, fiveHour: { usedPercentage, resetsAt } })

  it('takes the highest value of the latest window', () => {
    const q = buildQuota([five(1, 90, 500), five(2, 40, 20000), five(3, 30, 20000), five(4, 95, 500)], 2000)
    expect(q.fiveHour).toMatchObject({ status: 'current', usedPercentage: 40, freePercentage: 60, readAt: 2 })
    expect(q.sevenDay).toEqual({ status: 'none' })
  })

  it('says there is no reading after a reset instead of zero', () => {
    expect(buildQuota([five(1, 91, 500)], 600).fiveHour).toMatchObject({ status: 'reset', lastUsedPercentage: 91 })
  })
})

describe('skill status', () => {
  const session = (days: string[], isTest = false): SessionSummary => ({
    schemaVersion: 3,
    id: days.join(),
    project: 'demo',
    projectFromGit: false,
    isTest,
    parts: {
      main: {
        size: 0,
        mtimeMs: 0,
        agent: 'main',
        firstAt: null,
        lastAt: null,
        usage: [],
        skills: days.map((day) => ({ name: 'used', day, uses: 1 })),
        messageIds: [],
      invocationIds: [],
        skippedLines: 0,
        aiTitle: null,
        customTitle: null,
        prs: [],
        costState: null,
        foreignMessages: false,
      },
    },
  })
  const catalog = { skills: ['used', 'idle', 'code'], preloadedBy: { code: ['coder'] } }
  const filters = { period: '7d' as const, project: 'other', includeTests: false }
  const statuses = (sessions: SessionSummary[]) =>
    Object.fromEntries(
      buildSkills(sessions, catalog, [], filters, new Date('2026-03-10T12:00:00')).chosen.map((s) => [s.name, s.status]),
    )

  it('ignores filters and waits for 30 days of data', () => {
    expect(statuses([session(['2026-03-01'])])).toEqual({ used: 'used', idle: 'insufficient', code: 'unknown' })
    expect(statuses([session(['2026-01-01'])])).toEqual({ used: 'candidate', idle: 'candidate', code: 'unknown' })
  })
})
