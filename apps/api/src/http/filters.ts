import type { Request } from 'express'
import type { Filters, Period } from '@harness-dashboard/shared'

const PERIODS: Period[] = ['7d', '30d', 'all']

export function filtersOf(req: Request): Filters {
  const { period, project, includeTests } = req.query
  return {
    period: PERIODS.find((p) => p === period) ?? '7d',
    project: typeof project === 'string' && project ? project : null,
    includeTests: includeTests === '1' || includeTests === 'true',
  }
}
