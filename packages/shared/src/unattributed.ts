import { bucketCost, modelKey } from './pricing'
import type { SessionSummary, TokenCounts } from './types'

export const UNATTRIBUTED = 'unattributed'

// Smaller differences come from rounding.
const MIN_USD = 0.0001

export interface Unattributed {
  /** `cost-state` carries no date: the session's last activity. */
  day: string
  tokens: TokenCounts
  costUsd: number
}

const KINDS = ['input', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead', 'output'] as const

/** What Claude Code's `cost-state` reports beyond the logged messages, never negative. */
export function unattributed(session: SessionSummary, localDay: (date: Date) => string): Unattributed | null {
  const state = session.parts.main?.costState
  const parts = Object.values(session.parts)
  if (!state || parts.some((p) => p.foreignMessages)) return null
  const lastAt = parts.flatMap((p) => p.lastAt ?? []).sort().at(-1)
  if (!lastAt) return null

  let loggedUsd = 0
  const logged = new Map<string, TokenCounts>()
  const unpriced = new Set<string>()
  for (const bucket of parts.flatMap((p) => p.usage)) {
    const key = modelKey(bucket.model)
    const cost = bucketCost(bucket)
    if (cost === null) unpriced.add(key)
    else loggedUsd += cost
    const sum = logged.get(key) ?? { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
    for (const kind of KINDS) sum[kind] += bucket[kind]
    logged.set(key, sum)
  }

  const reported = new Map<string, TokenCounts>()
  let unpricedUsd = 0
  for (const [model, usage] of Object.entries(state.models)) {
    const key = modelKey(model)
    // Models without a price are shown as such, not moved into this row.
    if (unpriced.has(key)) {
      unpricedUsd += usage.costUsd
      continue
    }
    const sum = reported.get(key) ?? { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
    for (const kind of KINDS) sum[kind] += usage[kind]
    reported.set(key, sum)
  }

  const costUsd = state.totalCostUsd - unpricedUsd - loggedUsd
  if (costUsd < MIN_USD) return null
  const tokens = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
  for (const [key, sum] of reported) {
    for (const kind of KINDS) tokens[kind] += Math.max(0, sum[kind] - (logged.get(key)?.[kind] ?? 0))
  }
  return { day: localDay(new Date(lastAt)), tokens, costUsd }
}
