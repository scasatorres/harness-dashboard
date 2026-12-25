import {
  INGEST_LIMITS as MAX,
  MAIN_AGENT,
  type Catalog,
  type DefectCounts,
  type DefectFinders,
  type DefectLog,
  type DefectRow,
  type LearningNote,
  type Learnings,
  type Lesson,
  type Route,
  type QuotaReading,
  type QuotaWindowReading,
  type SessionSummary,
  type TokenCounts,
  type UsagePart,
  type UsageSummary,
} from '@harness-dashboard/shared'

// What leaves this machine is built field by field: whatever is not named here stays.

const cut = (s: string, max: number) => s.slice(0, max).replaceAll('\0', '').toWellFormed()
const name = (s: string) => cut(s, MAX.name)
const names = (list: string[]) => list.slice(0, MAX.names).map(name)

const tokens = (t: TokenCounts) => ({
  input: t.input,
  cacheWrite5m: t.cacheWrite5m,
  cacheWrite1h: t.cacheWrite1h,
  cacheRead: t.cacheRead,
  output: t.output,
})

function cloudPart(part: SessionSummary['parts'][string], isMain: boolean): UsagePart {
  const title = (s: string | null) => (isMain && s !== null ? cut(s, MAX.title) : null)
  return {
    agent: name(part.agent),
    ...(part.skill === undefined ? {} : { skill: part.skill === null ? null : name(part.skill) }),
    firstAt: part.firstAt,
    lastAt: part.lastAt,
    usage: part.usage.slice(0, MAX.usage).map((u) => ({
      day: u.day,
      model: name(u.model),
      longPrompt: u.longPrompt,
      usOnly: u.usOnly,
      fast: u.fast,
      webSearches: u.webSearches,
      ...tokens(u),
    })),
    skills: part.skills.slice(0, MAX.skills).map((k) => ({ name: name(k.name), day: k.day, uses: k.uses })),
    skippedLines: part.skippedLines,
    aiTitle: title(part.aiTitle),
    customTitle: title(part.customTitle),
    prs: part.prs
      .filter((p) => p.url.startsWith('https://') && p.url.length <= MAX.url)
      .slice(0, MAX.prs)
      .map((p) => ({ number: p.number, url: p.url, repository: name(p.repository) })),
    costState: part.costState && {
      totalCostUsd: part.costState.totalCostUsd,
      models: Object.fromEntries(
        Object.entries(part.costState.models)
          .slice(0, MAX.models)
          .map(([model, m]) => [name(model), { ...tokens(m), costUsd: m.costUsd }]),
      ),
    },
    foreignMessages: part.foreignMessages,
  }
}

/** The figures, names and titles of a session: no message ids, log paths or file data. */
export function toCloudSummary(summary: SessionSummary): UsageSummary {
  // Subagent logs are keyed by their path: it is replaced by a number.
  const subagents = Object.keys(summary.parts)
    .filter((k) => k !== MAIN_AGENT)
    .sort()
  const keys = [...(summary.parts[MAIN_AGENT] ? [MAIN_AGENT] : []), ...subagents].slice(0, MAX.parts)
  return {
    schemaVersion: summary.schemaVersion,
    id: summary.id,
    project: name(summary.project),
    isTest: summary.isTest,
    parts: Object.fromEntries(
      keys.map((key) => [
        key === MAIN_AGENT ? MAIN_AGENT : `sub-${subagents.indexOf(key) + 1}`,
        cloudPart(summary.parts[key]!, key === MAIN_AGENT),
      ]),
    ),
  }
}

export const toCloudCatalog = (catalog: Catalog): Catalog => ({
  skills: names(catalog.skills),
  preloadedBy: Object.fromEntries(
    Object.entries(catalog.preloadedBy)
      // The server rejects it, and with it the whole catalog.
      .filter(([skill]) => skill !== '__proto__')
      .slice(0, MAX.names)
      .map(([skill, agents]) => [name(skill), names(agents)]),
  ),
})

const counts = (c: DefectCounts | null) =>
  c && { blocking: c.blocking, important: c.important, minor: c.minor }

const finders = (f: DefectFinders): DefectFinders => ({
  qa: f.qa,
  review: f.review,
  designer: f.designer,
  ci: f.ci,
  user: f.user,
})

/** The server would reject the whole log for one of these. */
const sendable = (row: DefectRow) =>
  /^https:\/\//i.test(row.pr) && row.pr.length <= MAX.url && !row.pr.includes('\0') && row.pr.isWellFormed()

/** Rows that cannot be sent count as skipped, so the cloud copy says they are missing. */
export function toCloudDefects(log: DefectLog): DefectLog {
  const valid = log.rows.filter(sendable)
  // Beyond the limit the oldest are left out, keeping the order of the note.
  const oldest = new Set([...valid].sort((a, b) => a.date.localeCompare(b.date)).slice(0, -MAX.defectRows))
  const rows = valid.length > MAX.defectRows ? valid.filter((r) => !oldest.has(r)) : valid
  return {
    rows: rows.map((r) => ({
      date: r.date,
      project: name(r.project),
      pr: r.pr,
      coder: counts(r.coder),
      qa: counts(r.qa),
      reconstructed: r.reconstructed,
      ...(r.foundBy && { foundBy: finders(r.foundBy) }),
      ...(r.rounds === undefined ? {} : { rounds: r.rounds }),
    })),
    skippedRows: log.skippedRows + log.rows.length - rows.length,
  }
}

/** Rows beyond the limit count as skipped, so the cloud copy says they are missing. */
function cloudNote<T>(note: LearningNote<T>, row: (r: T) => T): LearningNote<T> {
  const rows = note.rows && note.rows.slice(0, MAX.learningRows).map(row)
  const left = (note.rows?.length ?? 0) - (rows?.length ?? 0)
  return { rows, skippedRows: note.skippedRows + left, unreadable: note.unreadable }
}

const prose = (s: string) => cut(s, MAX.learningText)
const projects = (list: string[]) => list.slice(0, MAX.learningProjects).map(name)

const cloudLesson = (l: Lesson): Lesson => ({
  text: prose(l.text),
  scope: prose(l.scope),
  times: l.times,
  projects: projects(l.projects),
  added: l.added,
  repeated: l.repeated,
  state: l.state,
})

const cloudRoute = (r: Route): Route => ({
  situation: prose(r.situation),
  route: prose(r.route),
  result: prose(r.result),
  times: r.times,
  projects: projects(r.projects),
  state: r.state,
})

export const toCloudLearnings = (learnings: Learnings): Learnings => ({
  coder: cloudNote(learnings.coder, cloudLesson),
  qa: cloudNote(learnings.qa, cloudLesson),
  routes: cloudNote(learnings.routes, cloudRoute),
})

const isAmount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/** Null for a reading the server would not accept. */
export function toCloudReading(reading: QuotaReading): QuotaReading | null {
  if (!Number.isSafeInteger(reading.at) || reading.at < 0) return null
  const window = (w: QuotaWindowReading | undefined) =>
    w && isAmount(w.usedPercentage) && isAmount(w.resetsAt)
      ? { usedPercentage: w.usedPercentage, resetsAt: w.resetsAt }
      : undefined
  const fiveHour = window(reading.fiveHour)
  const sevenDay = window(reading.sevenDay)
  return { at: reading.at, ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}) }
}
