import { seriousDefects, type DefectCounts, type DefectPoint, type DefectRow, type DefectStatus, type PullRequest } from '@harness-dashboard/shared'
import type { IconName } from '../components/AppIcon.vue'
import { formatWeekdayDate, plural } from './format'

const ONE = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const UP_TO_TWO = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })

export const formatAverage = (value: number) => ONE.format(value)
export const formatThreshold = (value: number) => UP_TO_TWO.format(value)

export const STATUS: Record<DefectStatus['kind'], { word: string; icon: IconName }> = {
  few: { word: 'Faltan datos', icon: 'dots' },
  stable: { word: 'Estable', icon: 'check' },
  unchanged: { word: 'Sin cambios', icon: 'same' },
  improves: { word: 'Mejora', icon: 'down' },
  worsens: { word: 'Empeora', icon: 'up' },
}

/** «proyecto #12», from the number at the end of the pull request address. */
export function prLabel({ project, pr }: { project: string; pr: string }): string {
  const number = /\/(\d+)\/?(?:[?#].*)?$/.exec(pr)?.[1]
  return number ? `${project} #${number}` : project
}

/** «repositorio #12», without the owner. */
export const unloggedLabel = ({ repository, number }: PullRequest) => `${repository.split('/').at(-1)} #${number}`

export const breakdown = (c: DefectCounts) =>
  `${plural(c.blocking, 'bloqueante', 'bloqueantes')}, ${plural(c.important, 'importante', 'importantes')}, ${plural(c.minor, 'menor', 'menores')}`

export const seriousPhrase = (c: DefectCounts) => plural(seriousDefects(c), 'defecto grave', 'defectos graves')

export const originOf = (row: DefectRow) => (row.reconstructed ? 'reconstruida' : 'anotada')

export const pointDescription = (p: DefectPoint, now = new Date()) =>
  `${formatWeekdayDate(p.date, now)}, ${prLabel(p)}: ${breakdown(p.counts)}${p.reconstructed ? ', reconstruida' : ''}`
