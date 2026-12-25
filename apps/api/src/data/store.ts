import type { Catalog, DefectLog, IngestPayload, Learnings, QuotaReading, UsageSummary } from '@harness-dashboard/shared'

/** Where the API reads from: files on this machine, or Postgres in the cloud. */
export interface SummaryStore {
  list(): Promise<UsageSummary[]>
  get(id: string): Promise<UsageSummary | null>
  catalog(): Promise<Catalog>
  quota(): Promise<QuotaReading[]>
  defects(): Promise<DefectLog>
  learnings(): Promise<Learnings>
}

/** A store that the Mac feeds through /api/ingest. */
export interface CloudStore extends SummaryStore {
  ingest(payload: IngestPayload): Promise<void>
  syncedAt(): Promise<string | null>
}
