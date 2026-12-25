import {
  LESSON_STATES,
  ROUTE_STATES,
  type LearningNote,
  type Learnings,
  type Lesson,
  type Route,
} from '@harness-dashboard/shared'
import { cellsOf, isDate, readNote, readTable } from './table'

const LESSONS = 'leccion|ambito|veces|proyectos|estado'
const DATED_LESSONS = 'leccion|ambito|veces|proyectos|desde|repetida|estado'
const ROUTES = 'situacion|ruta|resultado|veces|proyectos|estado'

export interface LearningsFiles {
  coder: string
  qa: string
  routes: string
}

const timesOf = (cell: string) => (/^\d{1,6}$/.test(cell) ? Number(cell) : null)
const projectsOf = (cell: string) =>
  cell
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && p !== '—' && p !== '-')
const stateOf = <T extends string>(states: readonly T[], cell: string) => states.find((s) => s === cell.toLowerCase())
/** Null when the cell says nothing; undefined when it is not a date. */
const dayOf = (cell: string) => (cell === '' || cell === '—' || cell === '-' ? null : isDate(cell) ? cell : undefined)

function lessonOf(cells: string[], dated: boolean): Lesson | null {
  if (cells.length !== (dated ? 7 : 5)) return null
  const [text, scope, timesCell, projects] = cells as [string, string, string, string]
  const times = timesOf(timesCell)
  const added = dated ? dayOf(cells[4]!) : null
  const repeated = dated ? dayOf(cells[5]!) : null
  const state = stateOf(LESSON_STATES, cells.at(-1)!)
  if (!text || times === null || added === undefined || repeated === undefined || !state) return null
  return { text, scope, times, projects: projectsOf(projects), added, repeated, state }
}

function routeOf(cells: string[]): Route | null {
  if (cells.length !== 6) return null
  const [situation, route, result, timesCell, projects, stateCell] = cells as [string, string, string, string, string, string]
  const times = timesOf(timesCell)
  const state = stateOf(ROUTE_STATES, stateCell)
  if (!situation || !route || times === null || !state) return null
  return { situation, route, result, times, projects: projectsOf(projects), state }
}

/** Nothing could be read of the note. */
const unread = <T>(): LearningNote<T> => ({ rows: null, skippedRows: 0, unreadable: true })

function parseNote<T>(markdown: string, headers: string[], rowOf: (cells: string[], header: string) => T | null): LearningNote<T> {
  const rows: T[] = []
  let skippedRows = 0
  const table = readTable(markdown, headers, (cells, header) => cells.length === header.split('|').length)
  // Text without its table, such as one with a renamed column, must not empty what was read before.
  if (!table && markdown.trim()) return unread()
  for (const line of table?.lines ?? []) {
    const row = rowOf(cellsOf(line), table!.header)
    if (row) rows.push(row)
    else skippedRows++
  }
  return { rows, skippedRows, unreadable: false }
}

export const parseLessons = (markdown: string) =>
  parseNote(markdown, [LESSONS, DATED_LESSONS], (cells, header) => lessonOf(cells, header === DATED_LESSONS))

export const parseRoutes = (markdown: string) => parseNote(markdown, [ROUTES], routeOf)

/** A missing or empty note means no rows; one that cannot be read has none to give. */
async function read<T>(path: string, parse: (markdown: string) => LearningNote<T>): Promise<LearningNote<T>> {
  const text = await readNote(path)
  return text === null ? unread() : parse(text)
}

export async function readLearningNotes(files: LearningsFiles): Promise<Learnings> {
  const [coder, qa, routes] = await Promise.all([
    read(files.coder, parseLessons),
    read(files.qa, parseLessons),
    read(files.routes, parseRoutes),
  ])
  return { coder, qa, routes }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'
const isText = (v: unknown) => typeof v === 'string'
const isCount = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0
const isList = (v: unknown) => Array.isArray(v) && v.every(isText)
const isDay = (v: unknown) => v === null || isText(v)

const isLesson = (v: unknown): v is Lesson =>
  isObject(v) && isText(v.text) && isText(v.scope) && isCount(v.times) && isList(v.projects) && isDay(v.added) &&
  isDay(v.repeated) && LESSON_STATES.some((s) => s === v.state)

const isRoute = (v: unknown): v is Route =>
  isObject(v) && isText(v.situation) && isText(v.route) && isText(v.result) && isCount(v.times) && isList(v.projects) &&
  ROUTE_STATES.some((s) => s === v.state)

/** A damaged note counts as never read, and a damaged row as skipped. */
function storedNote<T>(value: unknown, isRow: (row: unknown) => row is T): LearningNote<T> {
  if (!isObject(value) || !(value.rows === null || Array.isArray(value.rows)) || !isCount(value.skippedRows)) {
    return { rows: null, skippedRows: 0, unreadable: true }
  }
  const rows = value.rows === null ? null : (value.rows as unknown[]).filter(isRow)
  const damaged = value.rows === null ? 0 : (value.rows as unknown[]).length - rows!.length
  return { rows, skippedRows: (value.skippedRows as number) + damaged, unreadable: value.unreadable === true }
}

export const storedLearnings = (value: unknown): Learnings | null =>
  isObject(value)
    ? { coder: storedNote(value.coder, isLesson), qa: storedNote(value.qa, isLesson), routes: storedNote(value.routes, isRoute) }
    : null
