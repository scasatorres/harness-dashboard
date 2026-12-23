import type { QuotaReading, QuotaResponse, QuotaWindowState } from './types'

const WINDOW_SECONDS = { fiveHour: 5 * 3600, sevenDay: 7 * 86400 } as const

function windowState(readings: QuotaReading[], key: keyof typeof WINDOW_SECONDS, now: number): QuotaWindowState {
  const seen = readings.flatMap((r) => {
    const w = r[key]
    return w ? [{ at: r.at, ...w }] : []
  })
  if (seen.length === 0) return { status: 'none' }
  const resetsAt = Math.max(...seen.map((r) => r.resetsAt))
  const current = seen.filter((r) => r.resetsAt === resetsAt)
  // An idle session may rewrite an old value: within a window the highest one wins.
  const used = Math.max(...current.map((r) => r.usedPercentage))
  const readAt = Math.max(...current.filter((r) => r.usedPercentage === used).map((r) => r.at))
  const windowSeconds = WINDOW_SECONDS[key]
  if (now >= resetsAt) {
    return { status: 'reset', lastUsedPercentage: used, resetAt: resetsAt, readAt, windowSeconds }
  }
  const elapsed = 100 - ((resetsAt - now) / windowSeconds) * 100
  return {
    status: 'current',
    usedPercentage: used,
    freePercentage: Math.max(0, 100 - used),
    resetsAt,
    readAt,
    windowSeconds,
    elapsedPercentage: Math.min(100, Math.max(0, elapsed)),
  }
}

export function buildQuota(readings: QuotaReading[], now = Math.floor(Date.now() / 1000)): QuotaResponse {
  return { now, fiveHour: windowState(readings, 'fiveHour', now), sevenDay: windowState(readings, 'sevenDay', now) }
}
