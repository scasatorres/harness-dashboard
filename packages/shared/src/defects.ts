import { periodStart, realSessions } from './aggregate'
import type {
  AgentDefects,
  DefectAgent,
  DefectCounts,
  DefectFinders,
  DefectLog,
  DefectPoint,
  DefectRow,
  DefectsResponse,
  DefectStatus,
  DefectTally,
  Filters,
  FinderSummary,
  PullRequest,
  UsageSummary,
} from './types'

export const DEFAULT_STABLE_DEFECTS_PER_PR = 0.5
/** Pull requests of the moving average, and of each half of the comparison. */
export const DEFECT_WINDOW = 10

/** Minor defects are shown, but never counted. */
export const seriousDefects = (counts: DefectCounts) => counts.blocking + counts.important

const total = (points: DefectPoint[]) => points.reduce((sum, p) => sum + seriousDefects(p.counts), 0)

/** The pull requests an agent worked on, with the moving average. `rows` go oldest first. */
export function defectSeries(rows: DefectRow[], agent: DefectAgent): DefectPoint[] {
  const points = rows.flatMap((row): DefectPoint[] => {
    const counts = row[agent]
    const { date, project, pr, reconstructed } = row
    return counts ? [{ date, project, pr, reconstructed, counts, average: null }] : []
  })
  points.forEach((point, i) => {
    if (i >= DEFECT_WINDOW - 1) point.average = total(points.slice(i - DEFECT_WINDOW + 1, i + 1)) / DEFECT_WINDOW
  })
  return points
}

/** The last 10 pull requests against the 10 before them, compared as integer sums. */
export function defectStatus(points: DefectPoint[], threshold: number): DefectStatus {
  const needed = 2 * DEFECT_WINDOW
  if (points.length < needed) return { kind: 'few', count: points.length, needed }
  const last = total(points.slice(-DEFECT_WINDOW))
  const previous = total(points.slice(-needed, -DEFECT_WINDOW))
  const limit = DEFECT_WINDOW * threshold
  const kind =
    last <= limit && previous <= limit
      ? 'stable'
      : Math.abs(last - previous) < 2
        ? 'unchanged'
        : last < previous
          ? 'improves'
          : 'worsens'
  return { kind, last, previous, window: DEFECT_WINDOW }
}

/** A session with activity this recent may still have its review, and its row, to come. */
const IN_PROGRESS_MS = 24 * 60 * 60 * 1000

/** The pull request behind an address pasted from any of its pages, in any case. */
const prKey = (url: string) =>
  url
    .toLowerCase()
    .replace(/[?#].*$/, '')
    .replace(/(\/pull\/\d+)\/.*$/, '$1')
    .replace(/\/+$/, '')

/**
 * Pull requests that coder worked on and the log lacks, newest first. They are
 * only listed: they never count in the series or the averages.
 */
export function unloggedPrs(log: DefectLog, sessions: UsageSummary[], project: string | null, now: Date): PullRequest[] {
  // An empty log is told apart on its own.
  if (log.rows.length === 0) return []
  const logged = new Set(log.rows.map((r) => prKey(r.pr)))
  const found = new Map<string, { pr: PullRequest; at: number }>()
  for (const session of realSessions(sessions)) {
    if (project !== null && session.project !== project) continue
    const parts = Object.values(session.parts)
    if (!parts.some((p) => p.agent === 'coder')) continue
    const at = Math.max(0, ...parts.map((p) => (p.lastAt ? Date.parse(p.lastAt) : 0)))
    if (now.getTime() - at < IN_PROGRESS_MS) continue
    for (const pr of parts.flatMap((p) => p.prs)) {
      const key = prKey(pr.url)
      // Only what the panel can safely link to.
      if (!key.startsWith('https://') || logged.has(key)) continue
      if (at >= (found.get(key)?.at ?? 0)) found.set(key, { pr, at })
    }
  }
  return [...found.values()].sort((a, b) => b.at - a.at || b.pr.number - a.pr.number).map((f) => f.pr)
}

/** A row where neither coder nor qa worked is not counted. */
function tally(rows: DefectRow[]): DefectTally {
  const worked = rows.filter((r) => r.coder || r.qa)
  const serious = (agent: DefectAgent) => {
    const counts = worked.flatMap((r) => r[agent] ?? [])
    return counts.length === 0 ? null : counts.reduce((sum, c) => sum + seriousDefects(c), 0)
  }
  const clean = worked.filter((r) => [r.coder, r.qa].every((c) => !c || seriousDefects(c) === 0))
  return { prs: worked.length, clean: clean.length, coder: serious('coder'), qa: serious('qa') }
}

function tallyByProject(rows: DefectRow[]): DefectsResponse['projects'] {
  const serious = (t: DefectTally) => (t.coder ?? 0) + (t.qa ?? 0)
  return [...new Set(rows.map((r) => r.project))]
    .map((project) => ({ project, ...tally(rows.filter((r) => r.project === project)) }))
    .filter((t) => t.prs > 0)
    .sort((a, b) => serious(b) - serious(a) || a.project.localeCompare(b.project))
}

/** `history` are the rows of the project; `rows`, those of them in the period. */
function finderSummary(history: DefectRow[], rows: DefectRow[]): FinderSummary {
  const ofCoder = (list: DefectRow[]) =>
    list.flatMap(({ coder, foundBy, rounds }) => (coder ? [{ serious: seriousDefects(coder), foundBy, rounds }] : []))
  const says = (p: { foundBy?: DefectFinders; rounds?: number }) => p.foundBy !== undefined || p.rounds !== undefined
  const prs = ofCoder(rows)
  const sums: DefectFinders = { qa: 0, review: 0, designer: 0, ci: 0, user: 0 }
  const origins = Object.keys(sums) as (keyof DefectFinders)[]
  let withFinders = 0
  let mismatched = 0
  for (const { serious, foundBy } of prs) {
    if (!foundBy) continue
    withFinders++
    if (origins.reduce((sum, o) => sum + foundBy[o], 0) !== serious) mismatched++
    else for (const o of origins) sums[o] += foundBy[o]
  }
  const rounds = prs.flatMap((p) => p.rounds ?? [])
  return {
    known: ofCoder(history).some(says),
    coderPrs: prs.length,
    withData: prs.filter(says).length,
    withFinders,
    mismatched,
    sums,
    rounds: { sum: rounds.reduce((a, b) => a + b, 0), prs: rounds.length },
  }
}

/**
 * The project filter applies to everything; the period only to what is shown.
 * "Include tests" has no effect: the log has no test sessions.
 */
export function buildDefects(
  log: DefectLog,
  sessions: UsageSummary[],
  filters: Filters,
  threshold: number,
  now = new Date(),
): DefectsResponse {
  // Stable sort: rows of one date keep the order of the file.
  const history = log.rows
    .filter((r) => filters.project === null || r.project === filters.project)
    .sort((a, b) => a.date.localeCompare(b.date))
  const from = periodStart(filters.period, now)
  let top = Math.max(4, Math.ceil(threshold))
  const of = (agent: DefectAgent): AgentDefects => {
    const series = defectSeries(history, agent)
    for (const p of series) top = Math.max(top, seriousDefects(p.counts))
    return {
      status: defectStatus(series, threshold),
      lastDate: series.at(-1)?.date ?? null,
      points: series.filter((p) => p.date >= from),
    }
  }
  const agents = { coder: of('coder'), qa: of('qa') }
  const rows = history.filter((r) => r.date >= from)
  return {
    filters,
    threshold,
    logged: log.rows.length > 0,
    skippedRows: log.skippedRows,
    scaleMax: top + (top % 2),
    agents,
    rows,
    finders: finderSummary(history, rows),
    total: tally(rows),
    projects: tallyByProject(rows),
    unlogged: unloggedPrs(log, sessions, filters.project, now),
  }
}
