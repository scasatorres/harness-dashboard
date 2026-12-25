import {
  DEFAULT_STABLE_DEFECTS_PER_PR,
  PRICES_DATE,
  TEST_PROJECT,
  buildAgents,
  buildDefects,
  buildLearnings,
  buildOverview,
  buildQuota,
  buildSessionDetail,
  buildSessions,
  buildSkills,
  daysOfData,
  firstDay,
  realSessions,
  type Filters,
  type MetaResponse,
  type SessionDetailResponse,
} from '@harness-dashboard/shared'
import type { SummaryStore } from '../data/store'
import { findReports, vaultAvailable } from './reports'

export interface DashboardOptions {
  store: SummaryStore
  vaultDir: string | null
  mandatorySkills: string[]
  stableDefectsPerPr?: number
  collectedAt?: () => string | null
  /** Set for a deployed app: every response then says when data was last received. */
  syncedAt?: () => Promise<string | null>
}

/** What each screen of the panel shows. */
export function createDashboard(options: DashboardOptions) {
  const { store, vaultDir, mandatorySkills, collectedAt, syncedAt } = options
  const threshold = options.stableDefectsPerPr ?? DEFAULT_STABLE_DEFECTS_PER_PR
  const synced = async <T extends object>(body: T) => (syncedAt ? { ...body, syncedAt: await syncedAt() } : body)

  return {
    async meta() {
      const sessions = await store.list()
      const real = realSessions(sessions)
      const projects = new Set(sessions.filter((s) => !s.isTest).map((s) => s.project))
      projects.delete(TEST_PROJECT)
      const body: MetaResponse = {
        projects: [...projects].sort((a, b) => a.localeCompare(b)),
        sessionCount: sessions.length,
        firstDay: firstDay(real),
        daysOfData: daysOfData(real, new Date()),
        vaultAvailable: await vaultAvailable(vaultDir),
        hasQuotaReadings: (await store.quota()).length > 0,
        collectedAt: collectedAt?.() ?? null,
        pricesDate: PRICES_DATE,
      }
      return synced(body)
    },
    quota: async () => synced(buildQuota(await store.quota())),
    overview: async (filters: Filters) => synced(buildOverview(await store.list(), filters)),
    agents: async (filters: Filters) => synced(buildAgents(await store.list(), filters)),
    defects: async (filters: Filters) => synced(buildDefects(await store.defects(), await store.list(), filters, threshold)),
    // Without the log the lessons still show, without the suggestions that need it.
    learnings: async (filters: Filters) =>
      synced(buildLearnings(await store.learnings(), filters, await store.defects().catch(() => null))),
    skills: async (filters: Filters) =>
      synced(buildSkills(await store.list(), await store.catalog(), mandatorySkills, filters)),
    sessions: async (filters: Filters) => synced(buildSessions(await store.list(), filters)),
    /** Null when there is no such session. */
    async session(id: string) {
      const session = await store.get(id)
      if (!session) return null
      const body: SessionDetailResponse = {
        ...buildSessionDetail(session, mandatorySkills),
        vaultAvailable: await vaultAvailable(vaultDir),
        reports: await findReports(vaultDir, session.id),
      }
      return synced(body)
    },
  }
}

export type Dashboard = ReturnType<typeof createDashboard>
