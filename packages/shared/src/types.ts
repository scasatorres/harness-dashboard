export const SCHEMA_VERSION = 4

export interface TokenCounts {
  input: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  output: number
}

/** Usage of one model on one local day, split by everything that changes its price. */
export interface UsageBucket extends TokenCounts {
  day: string
  model: string
  longPrompt: boolean
  usOnly: boolean
  fast: boolean
  webSearches: number
}

export interface SkillEvent {
  name: string
  day: string
  uses: number
}

export interface PullRequest {
  number: number
  url: string
  repository: string
}

/** Claude Code's own accounting of one model, from the `cost-state` line. */
export interface CostStateModel extends TokenCounts {
  costUsd: number
}

export interface CostState {
  totalCostUsd: number
  models: Record<string, CostStateModel>
}

/** The part of one log that the figures need: everything the cloud copy holds. */
export interface UsagePart {
  agent: string
  /**
   * Name of the skill the subagent was launched under; null if none. Missing in
   * parts read before version 4 whose log is gone.
   */
  skill?: string | null
  firstAt: string | null
  lastAt: string | null
  usage: UsageBucket[]
  skills: SkillEvent[]
  skippedLines: number
  aiTitle: string | null
  customTitle: string | null
  prs: PullRequest[]
  costState: CostState | null
  /** Some messages belong to another log (forked session), so `costState` cannot be compared. */
  foreignMessages: boolean
}

/** What was read from one log file. Kept even if the file is later deleted. */
export interface SessionPart extends UsagePart {
  size: number
  mtimeMs: number
  messageIds: string[]
  /** Lines and tool calls behind `skills`, so copies in forked sessions count once. */
  invocationIds: string[]
}

export interface UsageSummary {
  schemaVersion: number
  id: string
  project: string
  isTest: boolean
  /** Keyed by "main" or by an id of the subagent's log. */
  parts: Record<string, UsagePart>
}

export interface SessionSummary extends UsageSummary {
  /** True when the project was resolved from Git metadata, so it is never recomputed. */
  projectFromGit: boolean
  /** Keyed by "main" or by the path relative to the session folder. */
  parts: Record<string, SessionPart>
}

export interface Catalog {
  skills: string[]
  /** Skill name to the agents that preload it. */
  preloadedBy: Record<string, string[]>
}

export interface QuotaWindowReading {
  usedPercentage: number
  /** Unix epoch seconds. */
  resetsAt: number
}

export interface QuotaReading {
  /** Unix epoch seconds. */
  at: number
  fiveHour?: QuotaWindowReading
  sevenDay?: QuotaWindowReading
}

/** Defects found in one agent's work on one pull request. */
export interface DefectCounts {
  blocking: number
  important: number
  minor: number
}

export type DefectAgent = 'coder' | 'qa'

/** One row of the defect log. A null agent did not work on the pull request. */
export interface DefectRow {
  date: string
  project: string
  pr: string
  coder: DefectCounts | null
  qa: DefectCounts | null
  /** Rebuilt afterwards from the history, not noted at the time. */
  reconstructed: boolean
  /** Who found coder's serious defects; missing when the log does not say. */
  foundBy?: DefectFinders
  /** Review rounds; missing when the log does not say. */
  rounds?: number
}

export interface DefectLog {
  rows: DefectRow[]
  /** Rows of the note that could not be read. Their text is never kept. */
  skippedRows: number
}

export type LearningAgent = 'coder' | 'qa'
export type LessonState = 'activa' | 'reforzada' | 'retirada'
export type RouteState = 'observado' | 'confirmado' | 'norma' | 'descartado'

/** One row of the lessons note of an agent. */
export interface Lesson {
  text: string
  scope: string
  times: number
  projects: string[]
  /** Day it was added, and day it last failed again; null if the note does not say. */
  added: string | null
  repeated: string | null
  state: LessonState
}

/** One row of the router's routes note. */
export interface Route {
  situation: string
  route: string
  result: string
  times: number
  projects: string[]
  state: RouteState
}

export interface LearningNote<T> {
  /** Null while the note has never been read; an empty list when it does not exist. */
  rows: T[] | null
  skippedRows: number
  /** The last read failed: `rows` are those of the one before. */
  unreadable: boolean
}

export interface Learnings {
  coder: LearningNote<Lesson>
  qa: LearningNote<Lesson>
  routes: LearningNote<Route>
}

/** Serious defects of coder, by who found each. */
export interface DefectFinders {
  qa: number
  review: number
  designer: number
  ci: number
  user: number
}

/** Body of POST /api/ingest. */
export interface IngestPayload {
  sessions?: UsageSummary[]
  quota?: QuotaReading[]
  catalog?: Catalog
  /** The whole log: it replaces the one the server holds. */
  defects?: DefectLog
  learnings?: Learnings
}

// API contract

/** Only in cloud responses: when data was last received, or null if never. */
export interface Synced {
  syncedAt?: string | null
}

export type Period = '7d' | '30d' | 'all'

export interface Filters {
  period: Period
  project: string | null
  includeTests: boolean
}

export interface ResponseContext extends Synced {
  filters: Filters
  /** Test sessions of the period. `included` says whether they are part of the figures. */
  tests: { included: boolean; sessions: number; costUsd: number; sharePercentage: number }
  skipped: { lines: number; sessions: number }
  daysOfData: number
  /**
   * Cost of the filtered figures that Claude Code reports for their sessions but
   * no logged message explains. Part of totals, never of rows.
   */
  unattributedUsd: number
}

export interface UnpricedModel {
  model: string
  tokens: number
}

export interface Amount {
  tokens: TokenCounts
  totalTokens: number
  /** Null when nothing could be priced; never 0 for unknown prices. */
  costUsd: number | null
  unpricedTokens: number
}

/** Part of the generic agent's figures that belongs to one skill. */
export interface SkillShare extends Amount {
  /** Display name: a skill, «Sin skill» or «Skill desconocida». */
  label: string
  launches: number
  models: string[]
  sharePercentage: number | null
}

export interface AgentRow extends Amount {
  agent: string
  isMain: boolean
  /** Null for the main session. */
  launches: number | null
  models: string[]
  /** Those of `models` with usage that has no price. */
  unpricedModels: string[]
  /** Of the cost assigned to agents. */
  sharePercentage: number | null
  /** Only for the generic agent; adds up to this row. */
  bySkill?: SkillShare[]
}

export interface ModelRow extends Amount {
  model: string
  sharePercentage: number | null
}

export interface DayRow {
  day: string
  /** Includes `unattributedUsd`. Null when none of the day's usage has a price. */
  costUsd: number | null
  /** `costUsd` without `unattributedUsd`: what `byModel` adds up to. */
  attributedUsd: number | null
  /** Models with usage that day that `costUsd` leaves out. */
  unpriced: string[]
  byModel: Record<string, number>
  unattributedUsd: number
}

/** Of the filtered period, today included. */
export interface KeyFigures {
  /** Sessions with activity. */
  sessions: number
  /** `total.costUsd` shared among `sessions`; null if either is missing. */
  costPerSessionUsd: number | null
  /** Share of the input read from cache; null without input. */
  cacheUsePercentage: number | null
}

/** Local days, both included. */
export interface DayRange {
  from: string
  to: string
}

export interface Change {
  current: number
  previous: number
  changePercentage: number
}

export type NoCostChange = 'previous-free' | 'previous-unpriced' | 'previous-partly-unpriced' | 'current-unpriced'

/** The closed days of the period (up to yesterday) against as many before them. */
export type Comparison =
  /** «Todo» has nothing before it. */
  | { status: 'all' }
  /** The collected data does not reach the start of the previous days. */
  | { status: 'short'; neededDays: number; availableDays: number }
  | {
      status: 'ready'
      days: number
      current: DayRange
      previous: DayRange
      cost: Change | { reason: NoCostChange }
      sessions: Change | { reason: 'previous-empty' }
    }

export interface OverviewResponse extends ResponseContext {
  total: Amount
  figures: KeyFigures
  comparison: Comparison
  unpricedModels: UnpricedModel[]
  daily: DayRow[]
  agents: AgentRow[]
  models: ModelRow[]
}

export interface AgentsResponse extends ResponseContext {
  total: Amount & { launches: number }
  unpricedModels: UnpricedModel[]
  agents: AgentRow[]
}

export type SkillStatus = 'used' | 'candidate' | 'unknown' | 'insufficient' | 'not-installed'

export interface SkillRow {
  name: string
  installed: boolean
  uses: number
  sessions: number
  /** Last local day of use over all time, or null if never. */
  lastUsed: string | null
  preloadedBy: string[]
}

export interface ChosenSkillRow extends SkillRow {
  status: SkillStatus
}

export interface SkillsResponse extends ResponseContext {
  totalSessions: number
  reviewWindowDays: number
  chosen: ChosenSkillRow[]
  mandatory: SkillRow[]
}

export interface SessionRow extends Amount {
  id: string
  title: string | null
  project: string
  isTest: boolean
  startedAt: string | null
  endedAt: string | null
  durationSeconds: number
  prs: PullRequest[]
  /** Part of `costUsd` that no logged message explains; 0 if none. */
  unattributedUsd: number
}

/** `tokens`, `costUsd` and the like cover the whole session, whatever the period. */
export interface SessionListRow extends SessionRow {
  /** Spend inside the filtered period only; null if nothing of it could be priced. */
  periodCostUsd: number | null
  /** First local day of the period with activity. */
  periodFirstDay: string
}

export interface SessionsResponse extends ResponseContext {
  sessions: SessionListRow[]
}

export interface SessionAgentRow extends Amount {
  agent: string
  isMain: boolean
  /** Skill label of a generic agent row; null for every other agent. */
  skill: string | null
  model: string
  sharePercentage: number | null
}

export interface SessionReport {
  /** Path relative to the vault. */
  file: string
  markdown: string
}

export interface SessionDetailResponse extends SessionRow, Synced {
  agents: SessionAgentRow[]
  skills: { name: string; uses: number; mandatory: boolean }[]
  unpricedModels: UnpricedModel[]
  skippedLines: number
  vaultAvailable: boolean
  reports: SessionReport[]
}

export type QuotaWindowState =
  | { status: 'none' }
  | {
      status: 'current'
      usedPercentage: number
      freePercentage: number
      resetsAt: number
      readAt: number
      windowSeconds: number
      elapsedPercentage: number
    }
  | { status: 'reset'; lastUsedPercentage: number; resetAt: number; readAt: number; windowSeconds: number }

export interface QuotaResponse extends Synced {
  now: number
  fiveHour: QuotaWindowState
  sevenDay: QuotaWindowState
}

export interface DefectPoint {
  date: string
  project: string
  pr: string
  counts: DefectCounts
  reconstructed: boolean
  /** Serious defects per pull request over the last 10 up to this one; null before the 10th. */
  average: number | null
}

/** `last` and `previous` are sums of serious defects over 10 pull requests each. */
export type DefectStatus =
  | { kind: 'few'; count: number; needed: number }
  | { kind: 'stable' | 'unchanged' | 'improves' | 'worsens'; last: number; previous: number; window: number }

export interface AgentDefects {
  /** Over the whole history of the project, whatever the period. */
  status: DefectStatus
  /** Date of its latest pull request in the whole history of the project; null if none. */
  lastDate: string | null
  /** Those of the period, oldest first. */
  points: DefectPoint[]
}

/** Pull requests of the period that coder or qa worked on. */
export interface DefectTally {
  prs: number
  /** Without blocking or important defects from either. */
  clean: number
  /** Serious defects; null if the agent worked on none of them. */
  coder: number | null
  qa: number | null
}

/** Who finds coder's serious defects, over its pull requests of the project and period. */
export interface FinderSummary {
  /** Some pull request of coder in the project says who found or how many rounds, in any period. */
  known: boolean
  coderPrs: number
  /** Those that say who found or how many rounds. */
  withData: number
  /** Those that say who found. */
  withFinders: number
  /** Those whose origins do not add up to their serious defects: left out of `sums`. */
  mismatched: number
  sums: DefectFinders
  /** Over the pull requests whose rounds are known. */
  rounds: { sum: number; prs: number }
}

export interface DefectsResponse extends Synced {
  filters: Filters
  /** Serious defects per pull request at or under which an agent counts as stable. */
  threshold: number
  /** False when the log has no readable row at all, whatever the filters. */
  logged: boolean
  skippedRows: number
  /** Top of the vertical scale of both charts. */
  scaleMax: number
  agents: Record<DefectAgent, AgentDefects>
  /** Rows of the project and period, oldest first. */
  rows: DefectRow[]
  /** Pull requests of the project that the log lacks, newest first; the period does not apply. */
  unlogged: PullRequest[]
  finders: FinderSummary
  total: DefectTally
  /** Those with pull requests in `total`, the one with most serious defects first. */
  projects: (DefectTally & { project: string })[]
}

export interface MetaResponse extends Synced {
  projects: string[]
  sessionCount: number
  firstDay: string | null
  daysOfData: number
  vaultAvailable: boolean
  hasQuotaReadings: boolean
  collectedAt: string | null
  pricesDate: string
}

/** What a note gave, without its rows. */
export interface NoteHealth {
  /** False while it has never been read. */
  read: boolean
  unreadable: boolean
  skippedRows: number
  /** Rows of all the projects. */
  known: number
}

/** Serious defects of an agent in up to 10 of its pull requests on each side of a day. */
export interface BatchFigures {
  added: string
  before: { prs: number; serious: number }
  after: { prs: number; serious: number }
}

export interface AgentLessons extends NoteHealth {
  /** Those of the project, in the order of the note. The id is unique in the response. */
  /**
   * Those of the project, in the order of the note. The id is unique in the response. `prunePrs` is set on a
   * candidate to retire or merge: the pull requests of the agent since it was added.
   */
  lessons: (Lesson & { id: string; prunePrs: number | null })[]
  /** One per day a loaded lesson of any project was added; null without a defect log to compare. */
  batches: BatchFigures[] | null
  /** Lessons that are not retired, and those of them that repeated: of all the projects. */
  loaded: number
  failing: number
}

/** The period does not apply: it is what the notes say now. */
export interface LearningsResponse extends Synced {
  filters: Filters
  agents: Record<LearningAgent, AgentLessons>
  routes: NoteHealth & { rows: (Route & { id: string })[] }
}
