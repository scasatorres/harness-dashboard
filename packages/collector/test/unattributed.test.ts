import { mkdir, readFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildAgents,
  buildOverview,
  buildSessionDetail,
  buildSessions,
  UNATTRIBUTED,
  type Filters,
} from '@harness-dashboard/shared'
import { collect } from '../src/collect'
import { writeDigest } from '../src/digest'
import { readSummaries } from '../src/storage'
import { assistant, jsonl, tempHome } from './fixtures'

const DAY = '2026-03-10'
const NOW = new Date(`${DAY}T18:00:00`)
const ALL: Filters = { period: 'all', project: null, includeTests: false }
// One fixture message: 1000 input and 100 output tokens of Sonnet 5.6.
const MESSAGE_USD = (1000 * 2 + 100 * 10) / 1e6

let env: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => {
  env = await tempHome()
})
afterEach(() => env.cleanup())

const costState = (totalCostUSD: number, extra: object = {}) => ({
  type: 'cost-state',
  totalCostUSD,
  modelUsage: {
    'claude-sonnet-5-6': { inputTokens: 1500, outputTokens: 100, cacheReadInputTokens: 0, costUSD: totalCostUSD },
    ...extra,
  },
})
const log = (id: string, ...lines: unknown[]) => env.put(`.claude/projects/demo/${id}.jsonl`, jsonl(...lines))
const load = async () => {
  await collect(env.config())
  return readSummaries(env.config().dataDir)
}

describe('unattributed cost', () => {
  it('is its own row, part of totals, shares and the daily series', async () => {
    await log('s1', assistant(DAY, 'm1'), costState(1))
    const sessions = await load()
    const overview = buildOverview(sessions, ALL, NOW)
    expect(overview.total.costUsd).toBeCloseTo(1)
    expect(overview.total.tokens.input).toBe(1500)
    const row = overview.agents.find((a) => a.isUnattributed)!
    expect(row).toMatchObject({ agent: UNATTRIBUTED, launches: null, models: [] })
    expect(row.costUsd).toBeCloseTo(1 - MESSAGE_USD)
    expect(overview.agents.find((a) => a.isMain)!.costUsd).toBeCloseTo(MESSAGE_USD)
    expect(overview.agents.reduce((s, a) => s + a.sharePercentage!, 0)).toBeCloseTo(100)
    expect(overview.models.reduce((s, m) => s + m.costUsd!, 0)).toBeCloseTo(1)
    expect(overview.daily.at(-1)).toMatchObject({ day: DAY, unattributedUsd: row.costUsd })
    expect(overview.daily.at(-1)!.costUsd).toBeCloseTo(1)
    expect(buildAgents(sessions, ALL, NOW).total.costUsd).toBeCloseTo(1)
    expect(buildSessions(sessions, ALL, NOW).sessions[0]!.unattributedUsd).toBeCloseTo(row.costUsd!)
    const detail = buildSessionDetail(sessions[0]!, [])
    expect(detail.agents.find((a) => a.isUnattributed)).toMatchObject({ model: null })
    expect(detail.costUsd).toBeCloseTo(1)
  })

  it('is never negative and ignores rounding', async () => {
    await log('low', assistant(DAY, 'a'), costState(0))
    await log('near', assistant(DAY, 'b'), costState(MESSAGE_USD + 0.00005))
    const overview = buildOverview(await load(), ALL, NOW)
    expect(overview.agents.some((a) => a.isUnattributed)).toBe(false)
    expect(overview.total.costUsd).toBeCloseTo(2 * MESSAGE_USD)
  })

  it('follows period, project and test filters', async () => {
    await log('old', assistant('2026-01-01', 'o'), costState(1))
    await log('t', assistant(DAY, 't', { extra: { cwd: '/tmp/x' } }), costState(2))
    const sessions = await load()
    const week = buildOverview(sessions, { ...ALL, period: '7d' }, NOW)
    expect(week.total.costUsd).toBe(0)
    expect(week.tests.costUsd).toBeCloseTo(2)
    expect(buildOverview(sessions, ALL, NOW).total.costUsd).toBeCloseTo(1)
    expect(buildOverview(sessions, { ...ALL, includeTests: true }, NOW).total.costUsd).toBeCloseTo(3)
    expect(buildOverview(sessions, { ...ALL, project: 'other' }, NOW).total.costUsd).toBe(0)
  })

  it('leaves unpriced models out and skips forked sessions', async () => {
    await log(
      's1',
      assistant(DAY, 'm1'),
      assistant(DAY, 'u', { model: 'claude-future-9' }),
      costState(MESSAGE_USD + 5, { 'claude-future-9': { costUSD: 5 } }),
    )
    expect(buildOverview(await load(), ALL, NOW).agents.some((a) => a.isUnattributed)).toBe(false)
    await log('fork', assistant(DAY, 'm1'), assistant(DAY, 'f'), costState(9))
    expect(buildOverview(await load(), ALL, NOW).agents.some((a) => a.isUnattributed)).toBe(false)
  })

  it('appears in the vault digest', async () => {
    await mkdir(env.vault, { recursive: true })
    await log('s1', assistant(DAY, 'm1'), costState(1))
    await load()
    await writeDigest(env.config(), false, NOW)
    expect(await readFile(env.config().digestFile!, 'utf8')).toContain('| Sin atribuir |')
  })
})
