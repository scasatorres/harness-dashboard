import { DEFECT_WINDOW, isFailing, isLoaded, type AgentLessons, type BatchFigures, type LearningsResponse, type RouteState } from '@harness-dashboard/shared'
import { formatAverage } from './defects'
import { plural } from './format'

export type ShownLesson = AgentLessons['lessons'][number]

export interface Batch {
  added: string | null
  /** Lessons of the whole batch, shown or folded. */
  count: number
  /** False when its title is already above, in the part in sight. */
  titled: boolean
  lessons: ShownLesson[]
}

/** Loaded lessons in sight; the rest are folded. */
const SHOWN = 5

/** The lessons that are loaded, by day added with the newest first and those that fail ahead. */
export function lessonBatches(lessons: ShownLesson[]): { first: Batch[]; rest: Batch[]; folded: number; retired: ShownLesson[] } {
  const loaded = lessons.filter(isLoaded)
  const days = [...new Set(loaded.map((l) => l.added))].sort((a, b) => (b ?? '').localeCompare(a ?? ''))
  const first: Batch[] = []
  const rest: Batch[] = []
  let used = 0
  for (const added of days) {
    const list = loaded.filter((l) => l.added === added).sort((a, b) => Number(isFailing(b)) - Number(isFailing(a)))
    const head = list.slice(0, Math.max(0, SHOWN - used))
    const tail = list.slice(head.length)
    used += head.length
    if (head.length) first.push({ added, count: list.length, titled: true, lessons: head })
    if (tail.length) rest.push({ added, count: list.length, titled: head.length === 0, lessons: tail })
  }
  return { first, rest, folded: loaded.length - used, retired: lessons.filter((l) => !isLoaded(l)) }
}

export const batchId = (agent: string, added: string) => `batch-${agent}-${added}`

/** What a batch says of the pull requests around its day. Null figures: there is no log to compare. */
export function beforeAndAfter(figures: BatchFigures | undefined): string {
  if (!figures) return 'Antes y después: faltan datos.'
  const { before, after } = figures
  const full = (side: { prs: number }) => side.prs === DEFECT_WINDOW
  if (full(before) && full(after)) {
    const average = (serious: number) => formatAverage(serious / DEFECT_WINDOW)
    return `Graves por pull request: ${average(before.serious)} en los ${DEFECT_WINDOW} anteriores, ${average(after.serious)} en los ${DEFECT_WINDOW} siguientes. Es de la tanda entera.`
  }
  const short = !full(before) && !full(after)
    ? `${plural(before.prs, 'pull request', 'pull requests')} antes y ${after.prs} después, y hacen falta ${DEFECT_WINDOW} en cada lado`
    : `${plural(full(before) ? after.prs : before.prs, 'pull request', 'pull requests')} ${full(before) ? 'después' : 'antes'} y hacen falta ${DEFECT_WINDOW}`
  return `Antes y después: faltan datos. Hay ${short}.`
}

export const ROUTE_GROUPS: [RouteState, string][] = [
  ['confirmado', 'Confirmadas, por decidir'],
  ['observado', 'Observadas'],
  ['norma', 'Convertidas en norma'],
  ['descartado', 'Descartadas'],
]

/** Each note of the response, with its file name. */
export const notesOf = ({ agents, routes }: LearningsResponse) => [
  { file: 'coder.md', ...agents.coder },
  { file: 'qa.md', ...agents.qa },
  { file: 'Enrutado.md', ...routes },
]

export const times = (n: number) => plural(n, 'vez', 'veces')
