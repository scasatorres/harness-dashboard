export const SCHEMA_VERSION = 3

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

/** What was read from one log file. Kept even if the file is later deleted. */
export interface SessionPart {
  size: number
  mtimeMs: number
  agent: string
  firstAt: string | null
  lastAt: string | null
  usage: UsageBucket[]
  skills: SkillEvent[]
  messageIds: string[]
  /** Lines and tool calls behind `skills`, so copies in forked sessions count once. */
  invocationIds: string[]
  skippedLines: number
  aiTitle: string | null
  customTitle: string | null
  prs: PullRequest[]
  costState: CostState | null
  /** Some messages belong to another log (forked session), so `costState` cannot be compared. */
  foreignMessages: boolean
}

export interface SessionSummary {
  schemaVersion: number
  id: string
  project: string
  /** True when the project was resolved from Git metadata, so it is never recomputed. */
  projectFromGit: boolean
  isTest: boolean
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

// API contract

export type Period = '7d' | '30d' | 'all'

export interface Filters {
  period: Period
  project: string | null
  includeTests: boolean
}

export interface ResponseContext {
  filters: Filters
  /** Test sessions of the period. `included` says whether they are part of the figures. */
  tests: { included: boolean; sessions: number; costUsd: number; sharePercentage: number }
  skipped: { lines: number; sessions: number }
  daysOfData: number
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

export interface AgentRow extends Amount {
  agent: string
  isMain: boolean
  /**
   * Cost that Claude Code reports for the session but no logged message explains
   * («Sin atribuir»). `agent` is then UNATTRIBUTED; it belongs to no agent.
   */
  isUnattributed: boolean
  /** Null for the main session and the unattributed row. */
  launches: number | null
  models: string[]
  sharePercentage: number | null
}

export interface ModelRow extends Amount {
  /** UNATTRIBUTED for the unattributed row. */
  model: string
  isUnattributed: boolean
  sharePercentage: number | null
}

export interface DayRow {
  day: string
  /** Includes `unattributedUsd`. Null when none of the day's usage has a price. */
  costUsd: number | null
  /** Models with usage that day that `costUsd` leaves out. */
  unpriced: string[]
  byModel: Record<string, number>
  unattributedUsd: number
}

export interface OverviewResponse extends ResponseContext {
  total: Amount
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
  isUnattributed: boolean
  /** Null for the unattributed row. */
  model: string | null
  sharePercentage: number | null
}

export interface SessionReport {
  /** Path relative to the vault. */
  file: string
  markdown: string
}

export interface SessionDetailResponse extends SessionRow {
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

export interface QuotaResponse {
  now: number
  fiveHour: QuotaWindowState
  sevenDay: QuotaWindowState
}

export interface MetaResponse {
  projects: string[]
  sessionCount: number
  firstDay: string | null
  daysOfData: number
  vaultAvailable: boolean
  hasQuotaReadings: boolean
  collectedAt: string | null
  pricesDate: string
}
