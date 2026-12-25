import { localDay } from '@harness-dashboard/shared'

/** Narrow no-break space between a figure and its unit. */
export const NB = '\u202F'
export const NO_PRICE = 'sin precio'

const number = (digits: number) =>
  new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: 'always',
  })
const ZERO = number(0)
const ONE = number(1)
const TWO = number(2)

export const formatInt = (n: number) => ZERO.format(n)

/** Null is an unknown price, never zero. */
export function formatUsd(usd: number | null): string {
  if (usd === null) return NO_PRICE
  if (usd > 0 && usd < 0.005) return `<0,01${NB}US$`
  return `${TWO.format(usd)}${NB}US$`
}

export const formatUsdBare = (usd: number) => TWO.format(usd)
export const formatAxis = (usd: number) => (Number.isInteger(usd) ? ZERO.format(usd) : TWO.format(usd))
/** Short figure shown on top of a bar. */
export const formatBarValue = (usd: number) => (usd >= 10 ? ZERO.format(usd) : ONE.format(usd))

export function formatPercent(value: number | null, digits: 0 | 1 = 1): string {
  if (value === null) return NO_PRICE
  if (digits === 1 && value > 0 && value < 0.05) return `<0,1${NB}%`
  return `${(digits === 1 ? ONE : ZERO).format(value)}${NB}%`
}

export function formatTokens(n: number): string {
  if (n >= 999_500) return `${ONE.format(n / 1_000_000)}${NB}M`
  if (n >= 1000) return `${ZERO.format(n / 1000)}${NB}k`
  return ZERO.format(n)
}

export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return `<1${NB}min`
  if (minutes < 60) return `${minutes}${NB}min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}${NB}h ${String(minutes % 60).padStart(2, '0')}${NB}min`
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return `${days}${NB}${days === 1 ? 'día' : 'días'}${rest ? ` y ${rest}${NB}h` : ''}`
}

const WEEKDAY = new Intl.DateTimeFormat('es-ES', { weekday: 'short' })
const MONTH = new Intl.DateTimeFormat('es-ES', { month: 'short' })
const TIME = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const dayDate = (day: string) => new Date(`${day}T12:00:00`)
const weekdayOf = (date: Date) => WEEKDAY.format(date).replace('.', '')

export const formatTime = (date: Date) => TIME.format(date)
export const formatWeekday = (date: Date) => `${weekdayOf(date)} ${date.getDate()}`

/** "mié 23" for the last week, "12 nov" before that, with the year if it is another one. */
export function formatDay(day: string, now = new Date()): string {
  const date = dayDate(day)
  const age = Math.round((dayDate(localDay(now)).getTime() - date.getTime()) / 86_400_000)
  if (age >= 0 && age < 7) return formatWeekday(date)
  const month = MONTH.format(date).replace('.', '')
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${date.getDate()} ${month}${year}`
}

/** "24 dic", with the year if it is another one; the month is always there. */
export function formatDate(day: string, now = new Date()): string {
  const date = dayDate(day)
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${date.getDate()} ${MONTH.format(date).replace('.', '')}${year}`
}

/** "jue, 24 dic". */
export const formatWeekdayDate = (day: string, now = new Date()) => `${weekdayOf(dayDate(day))}, ${formatDate(day, now)}`

/** "del 16 al 22 dic", or "del 28 nov al 4 dic" across months. */
export function formatRange(from: string, to: string, now = new Date()): string {
  const part = (day: string) => {
    const date = dayDate(day)
    const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`
    return { day: date.getDate(), month: `${MONTH.format(date).replace('.', '')}${year}` }
  }
  const start = part(from)
  const end = part(to)
  const startMonth = start.month === end.month ? '' : ` ${start.month}`
  return `del ${start.day}${startMonth} al ${end.day} ${end.month}`
}

export function formatDateTime(iso: string | null, now = new Date()): string {
  if (!iso) return 'sin fecha'
  const date = new Date(iso)
  return `${formatDay(localDay(date), now)}, ${formatTime(date)}`
}

export const plural = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`
