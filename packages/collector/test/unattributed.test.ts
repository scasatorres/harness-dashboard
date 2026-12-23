import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildAgents,
  buildOverview,
  buildSessionDetail,
  buildSessions,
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
  it('is part of totals and the daily figures, but of no row or share', async () => {
    await log('s1', assistant(DAY, 'm1'), costState(1))
    const sessions = await load()
    const overview = buildOverview(sessions, ALL, NOW)
    expect(overview.total.costUsd).toBeCloseTo(1)
    expect(overview.total.tokens.input).toBe(1500)
    expect(overview.unattributedUsd).toBeCloseTo(1 - MESSAGE_USD)
    for (const rows of [overview.agents, overview.models]) {
      expect(rows).toHaveLength(1)
      expect(rows[0]!.costUsd).toBeCloseTo(MESSAGE_USD)
      expect(rows[0]!.sharePercentage).toBeCloseTo(100)
    }
    expect(overview.daily.at(-1)).toMatchObject({ day: DAY, unattributedUsd: overview.unattributedUsd })
    expect(overview.daily.at(-1)!.costUsd).toBeCloseTo(1)
    expect(overview.daily.at(-1)!.attributedUsd).toBeCloseTo(MESSAGE_USD)
    expect(buildAgents(sessions, ALL, NOW).total.costUsd).toBeCloseTo(1)
    expect(buildSessions(sessions, ALL, NOW).sessions[0]!.unattributedUsd).toBeCloseTo(overview.unattributedUsd)
    const detail = buildSessionDetail(sessions[0]!, [])
    expect(detail.agents).toHaveLength(1)
    expect(detail.agents[0]!.sharePercentage).toBeCloseTo(100)
    expect(detail.costUsd).toBeCloseTo(1)
  })

  it('is never negative and ignores rounding', async () => {
    await log('low', assistant(DAY, 'a'), costState(0))
    await log('near', assistant(DAY, 'b'), costState(MESSAGE_USD + 0.00005))
    const overview = buildOverview(await load(), ALL, NOW)
    expect(overview.unattributedUsd).toBe(0)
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
    expect(buildOverview(await load(), ALL, NOW).unattributedUsd).toBe(0)
    await log('fork', assistant(DAY, 'm1'), assistant(DAY, 'f'), costState(9))
    expect(buildOverview(await load(), ALL, NOW).unattributedUsd).toBe(0)
  })

  it('appears in the vault digest', async () => {
    await mkdir(env.vault, { recursive: true })
    await log('s1', assistant(DAY, 'm1'), costState(1))
    await load()
    await writeDigest(env.config(), false, NOW)
    expect(await readFile(env.config().digestFile!, 'utf8')).toMatch(/De ese total, 1,00 US\$ no los asigna/)
  })
})

describe('generic agent', () => {
  const sub = async (name: string, agentType: string, extra: object) => {
    await env.put(`.claude/projects/demo/g/subagents/agent-${name}.jsonl`, jsonl(assistant(DAY, name, { extra })))
    await env.put(`.claude/projects/demo/g/subagents/agent-${name}.meta.json`, JSON.stringify({ agentType }))
  }

  it('is broken down by skill and adds up, also in the digest', async () => {
    await mkdir(env.vault, { recursive: true })
    await log('g', assistant(DAY, 'main'))
    await sub('a', 'general-purpose', { attributionSkill: 'security-review' })
    await sub('b', 'general-purpose', { attributionSkill: 'kit:research' })
    await sub('c', 'general-purpose', { attributionSkill: 'otra' })
    await sub('d', 'general-purpose', { attributionSkill: 'no es un nombre' })
    await sub('e', 'coder', {})
    const sessions = await load()
    const row = buildAgents(sessions, ALL, NOW).agents.find((a) => a.agent === 'general-purpose')!
    expect(row.bySkill!.map((s) => s.label).sort()).toEqual([
      'Investigación',
      'Revisión de seguridad',
      'Sin skill',
      'otra',
    ])
    expect(row.bySkill!.reduce((n, s) => n + s.costUsd!, 0)).toBeCloseTo(row.costUsd!)
    expect(row.bySkill!.reduce((n, s) => n + s.sharePercentage!, 0)).toBeCloseTo(row.sharePercentage!)
    expect(row.bySkill!.reduce((n, s) => n + s.launches, 0)).toBe(row.launches)
    expect(JSON.stringify(sessions)).not.toContain('no es un nombre')
    const detail = buildSessionDetail(sessions[0]!, [])
    expect(detail.agents.filter((a) => a.skill !== null)).toHaveLength(4)

    await writeDigest(env.config(), false, NOW)
    const note = await readFile(env.config().digestFile!, 'utf8')
    expect(note).toContain('| Agente genérico |')
    expect(note).toContain('| Revisión de seguridad |')
    expect(note).not.toContain('general-purpose')
  })

  it('keeps the launch skill, not one loaded half way through', async () => {
    await log('g', assistant(DAY, 'main'))
    await sub('a', 'general-purpose', {})
    const path = join(env.home, '.claude/projects/demo/g/subagents/agent-a.jsonl')
    const later = { ...JSON.parse((await readFile(path, 'utf8')).trim().split('\n')[0]!), attributionSkill: 'research' }
    later.message = { ...later.message, id: 'later' }
    await appendFile(path, `${JSON.stringify(later)}\n`)
    const row = buildAgents(await load(), ALL, NOW).agents.find((a) => a.agent === 'general-purpose')!
    expect(row.bySkill!.map((s) => s.label)).toEqual(['Sin skill'])
  })

  it('says the skill is unknown for an old summary whose log is gone', async () => {
    await log('g', assistant(DAY, 'main'))
    await sub('a', 'general-purpose', { attributionSkill: 'research' })
    const [session] = await load()
    delete session!.parts['subagents/agent-a.jsonl']!.skill
    session!.schemaVersion = 3
    await writeFile(join(env.config().dataDir, 'sessions/g.json'), JSON.stringify(session))
    await rm(join(env.home, '.claude/projects/demo/g'), { recursive: true })
    const row = buildAgents(await load(), ALL, NOW).agents.find((a) => a.agent === 'general-purpose')!
    expect(row.bySkill!.map((s) => s.label)).toEqual(['Skill desconocida'])
  })
})
