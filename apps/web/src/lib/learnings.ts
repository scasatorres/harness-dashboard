import { isFailing, isLoaded, type AgentLessons, type LearningsResponse, type RouteState } from '@harness-dashboard/shared'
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
