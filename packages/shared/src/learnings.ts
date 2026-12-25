import type {
  AgentLessons,
  Filters,
  LearningAgent,
  LearningNote,
  Learnings,
  LearningsResponse,
  Lesson,
  NoteHealth,
  Route,
} from './types'

/** Active lessons an agent can have. */
export const LESSON_CAP = 20

export const LESSON_STATES = ['activa', 'reforzada', 'retirada'] as const
export const ROUTE_STATES = ['observado', 'confirmado', 'norma', 'descartado'] as const

/** It takes one of the places of the cap. */
export const isLoaded = (lesson: Lesson) => lesson.state !== 'retirada'

/** It failed again and nothing has been done about it. */
export const isFailing = (lesson: Lesson) => lesson.state === 'activa' && lesson.repeated !== null

/** Notes without anything: those of someone who has none. */
export const noLearnings = (): Learnings => ({
  coder: { rows: [], skippedRows: 0, unreadable: false },
  qa: { rows: [], skippedRows: 0, unreadable: false },
  routes: { rows: [], skippedRows: 0, unreadable: false },
})

/** A note that could not be read this time keeps what was read before. */
export function keepUnread(previous: Learnings | null, next: Learnings): Learnings {
  const keep = <T>(old: LearningNote<T> | undefined, now: LearningNote<T>): LearningNote<T> =>
    // An empty list is nothing to keep, and would pass off a note never read as one with no rows.
    now.rows === null && old?.rows && (old.rows.length > 0 || old.skippedRows > 0)
      ? { rows: old.rows, skippedRows: old.skippedRows, unreadable: true }
      : now
  return {
    coder: keep(previous?.coder, next.coder),
    qa: keep(previous?.qa, next.qa),
    routes: keep(previous?.routes, next.routes),
  }
}

const health = ({ rows, skippedRows, unreadable }: LearningNote<unknown>): NoteHealth => ({
  read: rows !== null,
  unreadable,
  skippedRows,
  known: rows?.length ?? 0,
})

/** The project filter applies to the rows; the figures of the cap are of all the projects. */
export function buildLearnings(learnings: Learnings, filters: Filters): LearningsResponse {
  const shown = <T extends Lesson | Route>(prefix: string, rows: T[] | null) =>
    (rows ?? [])
      // By position: a note can hold two equal rows.
      .map((row, i) => ({ id: `${prefix}-${i}`, ...row }))
      .filter((row) => filters.project === null || row.projects.includes(filters.project))
  const of = (agent: LearningAgent): AgentLessons => {
    const note = learnings[agent]
    const rows = note.rows ?? []
    return {
      ...health(note),
      lessons: shown(agent, note.rows),
      loaded: rows.filter(isLoaded).length,
      failing: rows.filter(isFailing).length,
    }
  }
  return {
    filters,
    agents: { coder: of('coder'), qa: of('qa') },
    routes: { ...health(learnings.routes), rows: shown('route', learnings.routes.rows) },
  }
}
