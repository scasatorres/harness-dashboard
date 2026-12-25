import { INGEST_LIMITS as MAX, LESSON_STATES, ROUTE_STATES, type IngestPayload } from '@harness-dashboard/shared'
import { Invalid, type Check, amount, date, fail, flag, list, nullable, object, record, text } from './checks'

const name = text(MAX.name)
const day = date(10, /^20\d\d-\d\d-\d\d$/)
const instant = date(30, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/)
const tokens = { input: amount, cacheWrite5m: amount, cacheWrite1h: amount, cacheRead: amount, output: amount }

const part = object(
  {
    agent: name,
    firstAt: nullable(instant),
    lastAt: nullable(instant),
    usage: list(
      object({ day, model: name, longPrompt: flag, usOnly: flag, fast: flag, webSearches: amount, ...tokens }),
      MAX.usage,
    ),
    skills: list(object({ name, day, uses: amount }), MAX.skills),
    skippedLines: amount,
    aiTitle: nullable(text(MAX.title)),
    customTitle: nullable(text(MAX.title)),
    prs: list(object({ number: amount, url: text(MAX.url, /^https:\/\//), repository: name }), MAX.prs),
    costState: nullable(object({ totalCostUsd: amount, models: record(name, object({ ...tokens, costUsd: amount }), MAX.models) })),
    foreignMessages: flag,
  },
  { skill: nullable(name) },
)

const window = object({ usedPercentage: amount, resetsAt: amount })

const counts = nullable(object({ blocking: amount, important: amount, minor: amount }))

const finders = object({ qa: amount, review: amount, designer: amount, ci: amount, user: amount })

const defectRow = object(
  {
    date: date(10, /^\d{4}-\d{2}-\d{2}$/),
    project: name,
    pr: text(MAX.url, /^https:\/\//i),
    coder: counts,
    qa: counts,
    reconstructed: flag,
  },
  // Missing from an older sender, and from rows that do not say.
  { foundBy: finders, rounds: amount },
)

const prose = text(MAX.learningText)
const projects = list(name, MAX.learningProjects)
const stateOf = (states: readonly string[]) => text(20, new RegExp(`^(${states.join('|')})$`))
const noteDay = nullable(date(10, /^\d{4}-\d{2}-\d{2}$/))
const note = (row: Check) =>
  object({ rows: nullable(list(row, MAX.learningRows)), skippedRows: amount, unreadable: flag })

const lessons = note(
  object({ text: prose, scope: prose, times: amount, projects, added: noteDay, repeated: noteDay, state: stateOf(LESSON_STATES) }),
)
const routes = note(
  object({ situation: prose, route: prose, result: prose, times: amount, projects, state: stateOf(ROUTE_STATES) }),
)

const payload = object(
  {},
  {
    sessions: list(
      object({
        schemaVersion: amount,
        id: text(80, /^[\w-]+$/),
        project: name,
        isTest: flag,
        // Only opaque keys: a log's path cannot be stored.
        parts: record(text(10, /^(main|sub-\d{1,5})$/), part, MAX.parts),
      }),
      MAX.sessions,
    ),
    quota: list(
      object({ at: (v, at) => (Number.isSafeInteger(v) && (v as number) >= 0 ? undefined : fail(at)) }, { fiveHour: window, sevenDay: window }),
      MAX.quota,
    ),
    catalog: object({
      skills: list(name, MAX.names),
      // Keyed by skill name: `constructor` and `prototype` are valid ones.
      preloadedBy: record(name, list(name, MAX.names), MAX.names, ['__proto__']),
    }),
    defects: object({ rows: list(defectRow, MAX.defectRows), skippedRows: amount }),
    learnings: object({ coder: lessons, qa: lessons, routes }),
  },
)

/** The payload, or the place where it is wrong. */
export function parseIngest(body: unknown): { payload: IngestPayload } | { invalid: string } {
  try {
    payload(body, 'body')
    return { payload: body as IngestPayload }
  } catch (error) {
    if (error instanceof Invalid) return { invalid: error.message }
    throw error
  }
}
