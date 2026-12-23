import { localDay, type QuotaWindowState } from '@harness-dashboard/shared'
import { NB, formatDuration, formatPercent, formatTime, formatWeekday } from './format'

export const PACE_MARGIN = 5

export type Pace = 'above' | 'under' | 'on'

export function paceOf(used: number, elapsed: number): Pace {
  if (used - elapsed > PACE_MARGIN) return 'above'
  if (used - elapsed < -PACE_MARGIN) return 'under'
  return 'on'
}

export const PACE_TEXT: Record<Pace, string> = {
  above: 'vas por encima del ritmo',
  under: 'vas holgado',
  on: 'vas al ritmo',
}

/** A window as it stands at `now`, between two answers of the server. */
export function windowAt(state: QuotaWindowState, now: number): QuotaWindowState {
  if (state.status !== 'current') return state
  const { usedPercentage, resetsAt, readAt, windowSeconds } = state
  if (now >= resetsAt) {
    return { status: 'reset', lastUsedPercentage: usedPercentage, resetAt: resetsAt, readAt, windowSeconds }
  }
  const elapsed = 100 - ((resetsAt - now) / windowSeconds) * 100
  return { ...state, elapsedPercentage: Math.min(100, Math.max(0, elapsed)) }
}

export type WindowKey = 'fiveHour' | 'sevenDay'

/** Five marks from the start of the window to its reset, in Unix seconds. */
export function ticks(key: WindowKey, resetsAt: number, windowSeconds: number): string[] {
  return [0, 1, 2, 3, 4].map((i) => {
    const date = new Date((resetsAt - windowSeconds + (windowSeconds * i) / 4) * 1000)
    return key === 'fiveHour' ? formatTime(date) : formatWeekday(date)
  })
}

const isSameDay = (a: Date, b: Date) => localDay(a) === localDay(b)

/** "a las 17:30" or "el sáb 26 a las 09:00"; `today` turns the first into "hoy a las". */
export function whenText(epoch: number, now: number, today = ''): string {
  const date = new Date(epoch * 1000)
  if (isSameDay(date, new Date(now * 1000))) return `${today}a las ${formatTime(date)}`
  return `el ${formatWeekday(date)} a las ${formatTime(date)}`
}

export function readingAge(readAt: number, now: number): string {
  const seconds = Math.max(0, now - readAt)
  return seconds < 60 ? 'de hace un momento' : `de hace ${formatDuration(seconds)}`
}

export const windowLabel = (name: string, state: Extract<QuotaWindowState, { status: 'current' }>) =>
  `${name}: ${formatPercent(state.usedPercentage, 0)} usado, ${formatPercent(state.freePercentage, 0)} libre; ` +
  `ha transcurrido el ${Math.round(state.elapsedPercentage)}${NB}% de la ventana`
