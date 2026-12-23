import type { DayRow } from '@harness-dashboard/shared'
import { formatDay, formatUsd, formatUsdBare } from './format'
import { familyOf, modelName, type Family } from './models'

export interface DailySeries {
  key: string
  name: string
  kind: Family | 'unattributed'
  values: number[]
}

const ORDER = ['opus', 'sonnet', 'haiku', 'other', 'unattributed']

/** One series per model, in the order of the legend; unattributed cost comes last. */
export function dailySeries(days: DayRow[]): DailySeries[] {
  const models = [...new Set(days.flatMap((d) => Object.keys(d.byModel)))]
  const series: DailySeries[] = models.map((model) => ({
    key: model,
    name: modelName(model),
    kind: familyOf(model),
    values: days.map((d) => d.byModel[model] ?? 0),
  }))
  if (days.some((d) => d.unattributedUsd > 0)) {
    series.push({
      key: 'unattributed',
      name: 'Sin atribuir',
      kind: 'unattributed',
      values: days.map((d) => d.unattributedUsd),
    })
  }
  return series.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.name.localeCompare(b.name))
}

export function dayDescription(day: DayRow, index: number, series: DailySeries[], now = new Date()): string {
  const parts = series.flatMap((s) => (s.values[index]! > 0 ? [`${s.name} ${formatUsdBare(s.values[index]!)}`] : []))
  return `${formatDay(day.day, now)}: ${formatUsd(day.costUsd)}${parts.length ? `. ${parts.join(', ')}` : ''}`
}
