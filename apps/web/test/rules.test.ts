import type { AgentRow, ChosenSkillRow, DayRow, SessionListRow } from '@harness-dashboard/shared'
import { describe, expect, it } from 'vitest'
import { agentRank, sortAgents } from '../src/lib/agents'
import { withFilters } from '../src/lib/api'
import { dailySeries, dayDescription } from '../src/lib/daily'
import { paceOf, readingAge, ticks } from '../src/lib/quota'
import { searchSessions, startedBeforePeriod } from '../src/lib/sessions'
import { skillNote, sortSkills } from '../src/lib/skills'

const agent = (over: Partial<AgentRow>): AgentRow => ({
  agent: 'coder',
  isMain: false,
  launches: 1,
  models: [],
  unpricedModels: [],
  sharePercentage: 50,
  tokens: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
  totalTokens: 0,
  costUsd: 1,
  unpricedTokens: 0,
  ...over,
})

describe('quota pace', () => {
  it('uses a five point margin on both sides', () => {
    expect(paceOf(60, 55)).toBe('on')
    expect(paceOf(60.1, 55)).toBe('above')
    expect(paceOf(50, 55)).toBe('on')
    expect(paceOf(49.9, 55)).toBe('under')
  })
  it('marks the window in five steps and ages the reading', () => {
    const resetsAt = new Date(2026, 11, 23, 17, 30).getTime() / 1000
    expect(ticks('fiveHour', resetsAt, 5 * 3600)).toEqual(['12:30', '13:45', '15:00', '16:15', '17:30'])
    expect(readingAge(100, 130)).toBe('de hace un momento')
    expect(readingAge(0, 240)).toContain('de hace 4')
  })
})

describe('rankings', () => {
  const rows = [
    agent({ agent: 'main', isMain: true, launches: null, costUsd: 2 }),
    agent({ agent: 'qa', launches: 5, costUsd: 1 }),
    agent({ agent: 'preview', costUsd: null, sharePercentage: null }),
    agent({
      agent: 'general-purpose',
      costUsd: 0.5,
      bySkill: [{ ...agent({}), label: 'Investigación', launches: 1, costUsd: 0.5 }],
    }),
  ]
  it('names the special rows and leaves unpriced ones out', () => {
    expect(agentRank(rows).map((r) => r.name)).toEqual(['Sesión principal', 'qa', 'Agente genérico'])
    expect(agentRank(rows)[2]!.parts).toEqual([{ name: 'Investigación', costUsd: 0.5, share: 50 }])
  })
  it('sorts by cost, launches and name, without changing the input', () => {
    expect(sortAgents(rows, 'cost').map((r) => r.agent)).toEqual(['main', 'qa', 'general-purpose', 'preview'])
    expect(sortAgents(rows, 'launches')[0]!.agent).toBe('qa')
    expect(sortAgents(rows, 'name')[0]!.agent).toBe('general-purpose')
    expect(rows[0]!.agent).toBe('main')
  })
})

describe('daily chart data', () => {
  const days: DayRow[] = [
    { day: '2020-01-01', costUsd: 3, byModel: { 'claude-sonnet-5-6': 1, 'claude-opus-5-6': 1.5 }, unattributedUsd: 0.5, attributedUsd: 2.5, unpriced: [] },
    { day: '2020-01-02', costUsd: 0, byModel: {}, unattributedUsd: 0, attributedUsd: 0, unpriced: [] },
  ]
  it('has a series per model and none for unattributed cost', () => {
    const series = dailySeries(days)
    expect(series.map((s) => s.name)).toEqual(['Opus 5.6', 'Sonnet 5.6'])
    expect(dayDescription(days[0]!, 0, series)).toContain('2,50')
    expect(dayDescription(days[0]!, 0, series)).toContain('Opus 5.6 1,50, Sonnet 5.6 1,00')
    expect(dayDescription(days[0]!, 0, series)).not.toContain('Sin atribuir')
    expect(dayDescription(days[1]!, 1, series)).not.toContain('Opus')
  })
})

describe('skills', () => {
  const skill = (over: Partial<ChosenSkillRow>): ChosenSkillRow => ({
    name: 'a',
    installed: true,
    uses: 0,
    sessions: 0,
    lastUsed: null,
    preloadedBy: [],
    status: 'candidate',
    ...over,
  })
  it('explains why a zero may mean nothing', () => {
    expect(skillNote(skill({ preloadedBy: ['coder'] }))).toContain('La precarga coder')
    expect(skillNote(skill({}))).toBe('Instalada, nunca usada')
    expect(skillNote(skill({ lastUsed: '2020-01-01' }))).toBeNull()
  })
  it('sorts by use both ways', () => {
    const rows = [skill({ name: 'b', uses: 1 }), skill({ name: 'a', uses: 3 })]
    expect(sortSkills(rows, 'most').map((r) => r.name)).toEqual(['a', 'b'])
    expect(sortSkills(rows, 'least').map((r) => r.name)).toEqual(['b', 'a'])
  })
})

describe('sessions and filters', () => {
  const row = (title: string | null, project: string) => ({ title, project }) as SessionListRow
  it('searches title and project ignoring accents and case', () => {
    const rows = [row('Catálogo CSV', 'tienda-demo'), row(null, 'notas-demo')]
    expect(searchSessions(rows, 'CATALOGO')).toEqual([rows[0]])
    expect(searchSessions(rows, 'notas')).toEqual([rows[1]])
    expect(searchSessions(rows, 'sin titulo')).toEqual([rows[1]])
    expect(searchSessions(rows, ' ')).toEqual(rows)
  })
  it('notices sessions that started before the period', () => {
    const session = { startedAt: new Date(2020, 0, 1, 12).toISOString(), periodFirstDay: '2020-01-02' } as SessionListRow
    expect(startedBeforePeriod(session)).toBe(true)
  })
  it('builds the query of the API', () => {
    expect(withFilters('/api/agents', { period: '30d', project: 'a b', includeTests: true })).toBe(
      '/api/agents?period=30d&project=a+b&includeTests=1',
    )
    expect(withFilters('/api/agents', { period: '7d', project: null, includeTests: false })).toBe(
      '/api/agents?period=7d',
    )
  })
})
