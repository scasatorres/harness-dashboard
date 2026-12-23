import {
  readCatalog,
  readQuota,
  readSummaries,
  readSummary,
} from '@harness-dashboard/collector'
import { hasActivity, type Catalog, type IngestPayload, type QuotaReading, type UsageSummary } from '@harness-dashboard/shared'

/** Where the API reads from: files on this machine, or Postgres in the cloud. */
export interface SummaryStore {
  list(): Promise<UsageSummary[]>
  get(id: string): Promise<UsageSummary | null>
  catalog(): Promise<Catalog>
  quota(): Promise<QuotaReading[]>
}

/** A store that the Mac feeds through /api/ingest. */
export interface CloudStore extends SummaryStore {
  ingest(payload: IngestPayload): Promise<void>
  syncedAt(): Promise<string | null>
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
