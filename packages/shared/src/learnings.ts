import { DEFECT_WINDOW, seriousDefects } from './defects'
import type {
  AgentLessons,
  BatchFigures,
  DefectLog,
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
/** Loaded lessons from which pruning is suggested. */
export const LESSON_PRUNE_AT = 17
/** Pull requests of the agent without repeating from which a lesson is a candidate to go. */
export const LESSON_PRUNE_PRS = 20
/** Serious defects, over the 10 pull requests of a side, from which a batch got worse: 0.2 each. */
const WORSE_BY = 2

export const LESSON_STATES = ['activa', 'reforzada', 'retirada'] as const
export const ROUTE_STATES = ['observado', 'confirmado', 'norma', 'descartado'] as const

/** It takes one of the places of the cap. */
export const isLoaded = (lesson: Lesson) => lesson.state !== 'retirada'

/** It failed again and nothing has been done about it. */
export const isFailing = (lesson: Lesson) => lesson.state === 'activa' && lesson.repeated !== null

/** Both sides are complete and the pull requests after have 0.2 serious defects more, each. */
export const gotWorse = ({ before, after }: BatchFigures) =>
  before.prs === DEFECT_WINDOW && after.prs === DEFECT_WINDOW && after.serious - before.serious >= WORSE_BY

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

/** The pull requests the agent worked on, oldest first: the day each was opened and its serious defects. */
const workOf = (log: DefectLog, agent: LearningAgent) =>
  log.rows
    .flatMap((row) => {
      const counts = row[agent]
      return counts ? [{ date: row.date, serious: seriousDefects(counts) }] : []
    })
    .sort((a, b) => a.date.localeCompare(b.date))

/** Pull requests opened on the day itself count on neither side. */
function batchFigures(work: ReturnType<typeof workOf>, added: string): BatchFigures {
  const side = (prs: typeof work) => ({ prs: prs.length, serious: prs.reduce((sum, p) => sum + p.serious, 0) })
  return {
    added,
    before: side(work.filter((p) => p.date < added).slice(-DEFECT_WINDOW)),
    after: side(work.filter((p) => p.date > added).slice(0, DEFECT_WINDOW)),
  }
}

/**
 * The project filter applies to the rows; the figures of the cap and the suggestions are of all the projects.
 * The log is null when it could not be read: there is then nothing to suggest from it.
 */
export function buildLearnings(learnings: Learnings, filters: Filters, log: DefectLog | null = null): LearningsResponse {
  const shown = <T extends Lesson | Route>(prefix: string, rows: T[] | null) =>
    (rows ?? [])
      // By position: a note can hold two equal rows.
      .map((row, i) => ({ id: `${prefix}-${i}`, ...row }))
      .filter((row) => filters.project === null || row.projects.includes(filters.project))
  const of = (agent: LearningAgent): AgentLessons => {
    const note = learnings[agent]
    const rows = note.rows ?? []
    const loaded = rows.filter(isLoaded)
    const work = log && log.rows.length > 0 ? workOf(log, agent) : null
    const prunePrs = (lesson: Lesson) => {
      const { added, state, repeated } = lesson
      if (!work || loaded.length < LESSON_PRUNE_AT || state !== 'activa' || repeated !== null || added === null) return null
      const since = work.filter((p) => p.date > added).length
      return since >= LESSON_PRUNE_PRS ? since : null
    }
    const days = [...new Set(loaded.flatMap((l) => l.added ?? []))]
    return {
      ...health(note),
      lessons: shown(agent, note.rows).map((l) => ({ ...l, prunePrs: prunePrs(l) })),
      batches: work && days.map((day) => batchFigures(work, day)),
      loaded: loaded.length,
      failing: rows.filter(isFailing).length,
    }
  }
  return {
    filters,
    agents: { coder: of('coder'), qa: of('qa') },
    routes: { ...health(learnings.routes), rows: shown('route', learnings.routes.rows) },
  }
}
