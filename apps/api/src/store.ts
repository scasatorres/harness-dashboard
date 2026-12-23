import {
  readCatalog,
  readQuota,
  readSummaries,
  readSummary,
} from '@harness-dashboard/collector'
import { hasActivity, type Catalog, type QuotaReading, type SessionSummary } from '@harness-dashboard/shared'

/** Where the API reads from. A cloud deployment would implement it differently. */
export interface SummaryStore {
  list(): Promise<SessionSummary[]>
  get(id: string): Promise<SessionSummary | null>
  catalog(): Promise<Catalog>
  quota(): Promise<QuotaReading[]>
}

export function fileStore(dataDir: string): SummaryStore {
  return {
    list: async () => (await readSummaries(dataDir)).filter(hasActivity),
    get: async (id) => {
      if (!/^[\w-]+$/.test(id)) return null
      const summary = await readSummary(dataDir, id)
      return summary && hasActivity(summary) ? summary : null
    },
    catalog: () => readCatalog(dataDir),
    quota: () => readQuota(dataDir),
  }
}
