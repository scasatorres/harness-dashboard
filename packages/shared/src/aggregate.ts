import { bucketCost } from './pricing'
import { unattributed, type Unattributed } from './unattributed'
import type {
  AgentRow,
  AgentsResponse,
  Amount,
  Catalog,
  Change,
  ChosenSkillRow,
  Comparison,
  DayRange,
  DayRow,
  Filters,
  KeyFigures,
  ModelRow,
  NoCostChange,
  OverviewResponse,
  PullRequest,
  ResponseContext,
  SessionAgentRow,
  SessionDetailResponse,
  SessionListRow,
  UsagePart,
  SessionRow,
  UsageSummary,
  SessionsResponse,
  SkillRow,
  SkillStatus,
  SkillsResponse,
  UnpricedModel,
  UsageBucket,
} from './types'

export const MAIN_AGENT = 'main'
export const TEST_PROJECT = 'Pruebas'
export const REVIEW_WINDOW_DAYS = 30
/** Claude Code's built-in agent, told apart by the skill it runs under. */
export const GENERIC_AGENT = 'general-purpose'

const SKILL_LABELS: Record<string, string> = {
  'security-review': 'Revisión de seguridad',
  research: 'Investigación',
  'deep-research': 'Investigación',
}

function skillLabel(skill: UsagePart['skill']): string {
  if (skill === undefined) return 'Skill desconocida'
  if (skill === null) return 'Sin skill'
  return SKILL_LABELS[skill.slice(skill.lastIndexOf(':') + 1)] ?? skill
}

export function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return localDay(new Date(y, m - 1, d + delta, 12))
}

/** First day included in a period, or "" for all time. */
export function periodStart(period: Filters['period'], now: Date): string {
  if (period === 'all') return ''
  return addDays(localDay(now), period === '7d' ? -6 : -29)
}

const parts = (s: UsageSummary) => Object.entries(s.parts)

const extraOf = (session: UsageSummary) => unattributed(session, localDay)

function activeDays(session: UsageSummary): string[] {
  const days = parts(session).flatMap(([, p]) => [...p.usage.map((u) => u.day), ...p.skills.map((k) => k.day)])
  const extra = extraOf(session)
  if (extra) days.push(extra.day)
  return days
}

/** Days are compared as text, so these bounds take in any of them. */
const ANY_DAY: DayRange = { from: '', to: '9999-99-99' }

const within = (day: string, { from, to }: DayRange) => day >= from && day <= to

const activeIn = (session: UsageSummary, range: DayRange) => activeDays(session).some((d) => within(d, range))

export function firstDay(sessions: UsageSummary[]): string | null {
  let first: string | null = null
  for (const s of sessions) for (const d of activeDays(s)) if (!first || d < first) first = d
  return first
}

export const realSessions = (sessions: UsageSummary[]) => sessions.filter((s) => !s.isTest)

export function daysOfData(sessions: UsageSummary[], now: Date): number {
  const first = firstDay(sessions)
  if (!first) return 0
  return Math.round((Date.parse(localDay(now)) - Date.parse(first)) / 86_400_000) + 1
}

class Total {
  tokens = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
  cost = 0
  pricedTokens = 0
  unpricedTokens = 0
  /** Those that left some of `unpricedTokens`. */
  unpricedModels = new Set<string>()
  private hasExtra = false

  add(bucket: UsageBucket): this {
    const count = bucket.input + bucket.cacheWrite5m + bucket.cacheWrite1h + bucket.cacheRead + bucket.output
    this.tokens.input += bucket.input
    this.tokens.cacheWrite5m += bucket.cacheWrite5m
    this.tokens.cacheWrite1h += bucket.cacheWrite1h
    this.tokens.cacheRead += bucket.cacheRead
    this.tokens.output += bucket.output
    const cost = bucketCost(bucket)
    if (cost === null) {
      this.unpricedTokens += count
      this.unpricedModels.add(bucket.model)
    } else {
      this.cost += cost
      this.pricedTokens += count
    }
    return this
  }

  addUnattributed(extra: Unattributed): this {
    let count = 0
    for (const kind of ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'] as const) {
      this.tokens[kind] += extra.tokens[kind]
      count += extra.tokens[kind]
    }
    this.cost += extra.costUsd
    this.pricedTokens += count
    // A cost without tokens is still a known cost.
    this.hasExtra = true
    return this
  }

  get costUsd(): number | null {
    return this.pricedTokens === 0 && this.unpricedTokens > 0 && !this.hasExtra ? null : this.cost
  }

  amount(): Amount {
    return {
      tokens: { ...this.tokens },
      totalTokens: this.pricedTokens + this.unpricedTokens,
      costUsd: this.costUsd,
      unpricedTokens: this.unpricedTokens,
    }
  }

  share(of: Total): number | null {
    // Null means unpriced; with nothing to share out, a priced row has none of it.
    if (this.costUsd === null) return null
    return of.cost === 0 ? 0 : (this.cost / of.cost) * 100
  }
}

function totalOf(buckets: UsageBucket[], extras: Unattributed[] = []): Total {
  const total = new Total()
  for (const b of buckets) total.add(b)
  for (const e of extras) total.addUnattributed(e)
  return total
}

function group<T>(map: Map<string, T>, key: string, create: () => T): T {
  let value = map.get(key)
  if (value === undefined) map.set(key, (value = create()))
  return value
}

const byCost = (a: Amount, b: Amount) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.totalTokens - a.totalTokens

interface Selection {
  sessions: UsageSummary[]
  start: string
  context: ResponseContext
  buckets: (s: UsageSummary) => UsageBucket[]
  extras: (sessions: UsageSummary[]) => Unattributed[]
}

/** `range` is the filtered period up to today unless another one is asked for. */
function select(
  all: UsageSummary[],
  filters: Filters,
  now: Date,
  range: DayRange = { ...ANY_DAY, from: periodStart(filters.period, now) },
): Selection {
  const start = range.from
  const buckets = (s: UsageSummary) => parts(s).flatMap(([, p]) => p.usage.filter((u) => within(u.day, range)))
  const extras = (list: UsageSummary[]) =>
    list.flatMap((s) => {
      const extra = extraOf(s)
      return extra && within(extra.day, range) ? [extra] : []
    })
  const inPeriod = all.filter((s) => activeIn(s, range))
  const tests = inPeriod.filter((s) => s.isTest)
  const testCost = totalOf(tests.flatMap(buckets), extras(tests)).cost
  const allCost = totalOf(inPeriod.flatMap(buckets), extras(inPeriod)).cost
  const sessions = inPeriod.filter(
    (s) => (filters.includeTests || !s.isTest) && (!filters.project || s.project === filters.project),
  )
  let lines = 0
  let damaged = 0
  for (const s of sessions) {
    const skipped = parts(s).reduce((n, [, p]) => n + p.skippedLines, 0)
    lines += skipped
    if (skipped > 0) damaged++
  }
  return {
    sessions,
    start,
    buckets,
    extras,
    context: {
      filters,
      tests: {
        included: filters.includeTests,
        sessions: tests.length,
        costUsd: testCost,
        sharePercentage: allCost === 0 ? 0 : (testCost / allCost) * 100,
      },
      skipped: { lines, sessions: damaged },
      daysOfData: daysOfData(realSessions(all), now),
      unattributedUsd: totalOf([], extras(sessions)).cost,
    },
  }
}

function unpricedModels(buckets: UsageBucket[]): UnpricedModel[] {
  const models = new Map<string, Total>()
  for (const b of buckets) if (bucketCost(b) === null) group(models, b.model, () => new Total()).add(b)
  return [...models].map(([model, t]) => ({ model, tokens: t.unpricedTokens }))
}

interface AgentCount {
  total: Total
  launches: number
  models: Set<string>
}

const newCount = (): AgentCount => ({ total: new Total(), launches: 0, models: new Set() })

/** Shares are over the cost assigned to agents, so they add up to 100. */
function agentRows(selection: Selection): AgentRow[] {
  const agents = new Map<string, AgentCount>()
  const skills = new Map<string, AgentCount>()
  const overall = new Total()
  for (const session of selection.sessions) {
    for (const [key, part] of parts(session)) {
      const buckets = part.usage.filter((u) => u.day >= selection.start)
      if (buckets.length === 0) continue
      const counts = [group(agents, part.agent, newCount)]
      if (part.agent === GENERIC_AGENT) counts.push(group(skills, skillLabel(part.skill), newCount))
      for (const count of counts) {
        if (key !== 'main') count.launches++
        for (const b of buckets) {
          count.total.add(b)
          count.models.add(b.model)
        }
      }
      for (const b of buckets) overall.add(b)
    }
  }
  const figures = (count: AgentCount) => ({
    models: [...count.models].sort(),
    sharePercentage: count.total.share(overall),
    ...count.total.amount(),
  })
  const bySkill = () =>
    [...skills].map(([label, count]) => ({ label, launches: count.launches, ...figures(count) })).sort(byCost)
  return [...agents]
    .map(([name, count]) => ({
      agent: name,
      unpricedModels: [...count.total.unpricedModels].sort(),
      isMain: name === MAIN_AGENT,
      launches: name === MAIN_AGENT ? null : count.launches,
      ...figures(count),
      ...(name === GENERIC_AGENT ? { bySkill: bySkill() } : {}),
    }))
    .sort(byCost)
}

function keyFigures(total: Total, sessions: number): KeyFigures {
  const { input, cacheWrite5m, cacheWrite1h, cacheRead } = total.tokens
  const read = input + cacheWrite5m + cacheWrite1h + cacheRead
  return {
    sessions,
    // With tokens without price the total is short, and so would the average be.
    costPerSessionUsd:
      total.costUsd === null || total.unpricedTokens > 0 || sessions === 0 ? null : total.costUsd / sessions,
    cacheUsePercentage: read === 0 ? null : (cacheRead / read) * 100,
  }
}

const change = (current: number, previous: number): Change => ({
  current,
  previous,
  changePercentage: ((current - previous) / previous) * 100,
})

/** Today is still open, so both sides end on a day that is over. */
function compare(all: UsageSummary[], filters: Filters, now: Date): Comparison {
  const { period } = filters
  if (period === 'all') return { status: 'all' }
  /** As many days as the period, ending on `to`. */
  const endingOn = (to: string): DayRange => ({ from: periodStart(period, new Date(`${to}T12:00:00`)), to })
  const current = endingOn(addDays(localDay(now), -1))
  const previous = endingOn(addDays(current.from, -1))
  const days = period === '7d' ? 7 : 30
  const first = firstDay(realSessions(all))
  if (!first || first > previous.from) {
    const availableDays = Math.max(0, daysOfData(realSessions(all), now) - 1)
    return { status: 'short', neededDays: days * 2, availableDays }
  }

  const figuresOf = (range: DayRange) => {
    const selection = select(all, filters, now, range)
    const total = totalOf(selection.sessions.flatMap(selection.buckets), selection.extras(selection.sessions))
    return { sessions: selection.sessions.length, total }
  }
  const latest = figuresOf(current)
  const before = figuresOf(previous)

  const cost = (): Change | { reason: NoCostChange } => {
    if (before.total.costUsd === null) return { reason: 'previous-unpriced' }
    if (before.total.unpricedTokens > 0) return { reason: 'previous-partly-unpriced' }
    if (latest.total.unpricedTokens > 0) return { reason: 'current-unpriced' }
    if (before.total.cost === 0) return { reason: 'previous-free' }
    return change(latest.total.cost, before.total.cost)
  }
  return {
    status: 'ready',
    days,
    current,
    previous,
    cost: cost(),
    sessions: before.sessions === 0 ? { reason: 'previous-empty' } : change(latest.sessions, before.sessions),
  }
}

export function buildOverview(all: UsageSummary[], filters: Filters, now = new Date()): OverviewResponse {
  const selection = select(all, filters, now)
  const buckets = selection.sessions.flatMap(selection.buckets)
  const extras = selection.extras(selection.sessions)
  const total = totalOf(buckets, extras)

  const models = new Map<string, Total>()
  const days = new Map<string, ReturnType<typeof emptyDay>>()
  const today = localDay(now)
  const first = selection.start || (firstDay(selection.sessions) ?? today)
  function emptyDay() {
    return {
      total: new Total(),
      attributed: new Total(),
      byModel: {} as DayRow['byModel'],
      unpriced: new Set<string>(),
      unattributedUsd: 0,
    }
  }
  if (selection.sessions.length > 0) {
    for (let d = first; d <= today; d = addDays(d, 1)) days.set(d, emptyDay())
  }
  for (const b of buckets) {
    group(models, b.model, () => new Total()).add(b)
    const cost = bucketCost(b)
    const row = group(days, b.day, emptyDay)
    row.total.add(b)
    row.attributed.add(b)
    if (cost === null) {
      row.unpriced.add(b.model)
      continue
    }
    row.byModel[b.model] = (row.byModel[b.model] ?? 0) + cost
  }
  for (const e of extras) {
    const row = group(days, e.day, emptyDay)
    row.total.addUnattributed(e)
    row.unattributedUsd += e.costUsd
  }
  const attributed = totalOf(buckets)
  const modelRows: ModelRow[] = [...models]
    .map(([model, t]) => ({ model, sharePercentage: t.share(attributed), ...t.amount() }))
    .sort(byCost)

  return {
    ...selection.context,
    total: total.amount(),
    figures: keyFigures(total, selection.sessions.length),
    comparison: compare(all, filters, now),
    unpricedModels: unpricedModels(buckets),
    daily: [...days]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, { total, attributed, byModel, unpriced, unattributedUsd }]) => ({
        day,
        costUsd: total.costUsd,
        attributedUsd: attributed.costUsd,
        unpriced: [...unpriced],
        byModel,
        unattributedUsd,
      })),
    agents: agentRows(selection),
    models: modelRows,
  }
}

export function buildAgents(all: UsageSummary[], filters: Filters, now = new Date()): AgentsResponse {
  const selection = select(all, filters, now)
  const buckets = selection.sessions.flatMap(selection.buckets)
  const agents = agentRows(selection)
  return {
    ...selection.context,
    total: { ...totalOf(buckets, selection.extras(selection.sessions)).amount(), launches: agents.reduce((n, a) => n + (a.launches ?? 0), 0) },
    unpricedModels: unpricedModels(buckets),
    agents,
  }
}

interface SkillCount {
  uses: number
  sessions: Set<string>
}

function countSkills(sessions: UsageSummary[], start: string): Map<string, SkillCount> {
  const counts = new Map<string, SkillCount>()
  for (const s of sessions) {
    for (const [, p] of parts(s)) {
      for (const k of p.skills) {
        if (k.day < start) continue
        const count = group(counts, k.name, () => ({ uses: 0, sessions: new Set<string>() }))
        count.uses += k.uses
        count.sessions.add(s.id)
      }
    }
  }
  return counts
}

export function buildSkills(
  all: UsageSummary[],
  catalog: Catalog,
  mandatory: string[],
  filters: Filters,
  now = new Date(),
): SkillsResponse {
  const selection = select(all, filters, now)
  const inPeriod = countSkills(selection.sessions, selection.start)
  // Status looks at every project, whatever the filters say, and never at tests.
  const real = realSessions(all)
  const recent = countSkills(real, periodStart('30d', now))
  const lastUsed = new Map<string, string>()
  for (const s of filters.includeTests ? all : real) {
    for (const [, p] of parts(s)) {
      for (const k of p.skills) if (k.day > (lastUsed.get(k.name) ?? '')) lastUsed.set(k.name, k.day)
    }
  }
  const installed = new Set(catalog.skills)
  const days = selection.context.daysOfData

  const row = (name: string): SkillRow => ({
    name,
    installed: installed.has(name),
    uses: inPeriod.get(name)?.uses ?? 0,
    sessions: inPeriod.get(name)?.sessions.size ?? 0,
    lastUsed: lastUsed.get(name) ?? null,
    preloadedBy: Object.hasOwn(catalog.preloadedBy, name) ? catalog.preloadedBy[name]! : [],
  })
  const status = (r: SkillRow): SkillStatus => {
    if (!r.installed) return 'not-installed'
    if (recent.has(r.name)) return 'used'
    if (r.preloadedBy.length > 0) return 'unknown'
    return days < REVIEW_WINDOW_DAYS ? 'insufficient' : 'candidate'
  }

  const names = [...new Set([...installed, ...lastUsed.keys()])]
  const chosen: ChosenSkillRow[] = names
    .filter((n) => !mandatory.includes(n))
    .map((n) => ({ ...row(n), status: status(row(n)) }))
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name))

  return {
    ...selection.context,
    totalSessions: selection.sessions.length,
    reviewWindowDays: REVIEW_WINDOW_DAYS,
    chosen,
    mandatory: mandatory.map(row),
  }
}

export function sessionRow(session: UsageSummary): SessionRow {
  const list = parts(session).map(([, p]) => p)
  const startedAt = list.flatMap((p) => p.firstAt ?? []).sort()[0] ?? null
  const endedAt = list.flatMap((p) => p.lastAt ?? []).sort().at(-1) ?? null
  const main = session.parts.main
  const prs = new Map<string, PullRequest>()
  for (const p of list) for (const pr of p.prs) prs.set(pr.url, pr)
  const extra = extraOf(session)
  return {
    id: session.id,
    title: main?.customTitle ?? main?.aiTitle ?? null,
    project: session.project,
    isTest: session.isTest,
    startedAt,
    endedAt,
    durationSeconds: startedAt && endedAt ? Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000) : 0,
    prs: [...prs.values()].sort((a, b) => a.number - b.number),
    unattributedUsd: extra?.costUsd ?? 0,
    ...totalOf(
      list.flatMap((p) => p.usage),
      extra ? [extra] : [],
    ).amount(),
  }
}

export function buildSessions(all: UsageSummary[], filters: Filters, now = new Date()): SessionsResponse {
  const selection = select(all, filters, now)
  const rows: SessionListRow[] = selection.sessions.map((s) => ({
    ...sessionRow(s),
    periodCostUsd: totalOf(selection.buckets(s), selection.extras([s])).costUsd,
    periodFirstDay: activeDays(s).filter((d) => d >= selection.start).sort()[0]!,
  }))
  return {
    ...selection.context,
    sessions: rows.sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')),
  }
}

export function buildSessionDetail(
  session: UsageSummary,
  mandatory: string[],
): Omit<SessionDetailResponse, 'reports' | 'vaultAvailable'> {
  const rows = new Map<string, { agent: string; skill: string | null; model: string; total: Total }>()
  const overall = new Total()
  for (const [, part] of parts(session)) {
    const skill = part.agent === GENERIC_AGENT ? skillLabel(part.skill) : null
    for (const b of part.usage) {
      const row = group(rows, `${part.agent}\n${skill}\n${b.model}`, () => ({
        agent: part.agent,
        skill,
        model: b.model,
        total: new Total(),
      }))
      row.total.add(b)
      overall.add(b)
    }
  }
  const agents: SessionAgentRow[] = [...rows.values()]
    .map((r) => ({
      agent: r.agent,
      isMain: r.agent === MAIN_AGENT,
      skill: r.skill,
      model: r.model,
      sharePercentage: r.total.share(overall),
      ...r.total.amount(),
    }))
    .sort(byCost)
  return {
    ...sessionRow(session),
    agents,
    skills: [...countSkills([session], '')]
      .map(([name, c]) => ({ name, uses: c.uses, mandatory: mandatory.includes(name) }))
      .sort((a, b) => Number(a.mandatory) - Number(b.mandatory) || b.uses - a.uses),
    unpricedModels: unpricedModels(parts(session).flatMap(([, p]) => p.usage)),
    skippedLines: parts(session).reduce((n, [, p]) => n + p.skippedLines, 0),
  }
}

/** Sessions without any usage or skill carry no information and are left out. */
export const hasActivity = (session: UsageSummary) => activeDays(session).length > 0
