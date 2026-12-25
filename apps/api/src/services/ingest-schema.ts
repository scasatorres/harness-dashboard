import { INGEST_LIMITS as MAX, type IngestPayload } from '@harness-dashboard/shared'
import { Invalid, amount, date, fail, flag, list, nullable, object, record, text } from './checks'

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

const defectRow = object({
  date: date(10, /^\d{4}-\d{2}-\d{2}$/),
  project: name,
  pr: text(MAX.url, /^https:\/\//i),
  coder: counts,
  qa: counts,
  reconstructed: flag,
})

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
