import { periodStart } from './aggregate'
import type {
  AgentDefects,
  DefectAgent,
  DefectCounts,
  DefectLog,
  DefectPoint,
  DefectRow,
  DefectsResponse,
  DefectStatus,
  Filters,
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

/**
 * The project filter applies to everything; the period only to what is shown.
 * "Include tests" has no effect: the log has no test sessions.
 */
export function buildDefects(log: DefectLog, filters: Filters, threshold: number, now = new Date()): DefectsResponse {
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
  return {
    filters,
    threshold,
    logged: log.rows.length > 0,
    skippedRows: log.skippedRows,
    scaleMax: top + (top % 2),
    agents,
    rows: history.filter((r) => r.date >= from),
  }
}
