import { hasActivity, type Catalog, type IngestPayload, type QuotaReading, type UsageSummary } from '@harness-dashboard/shared'
import type { Database } from './db'
import type { CloudStore } from './store'

export function pgStore(db: Database): CloudStore {
  return {
    async list() {
      const { rows } = await db.query('SELECT summary FROM sessions ORDER BY id')
      return rows.map((r) => r.summary as UsageSummary).filter(hasActivity)
    },
    async get(id) {
      if (!/^[\w-]+$/.test(id)) return null
      const { rows } = await db.query('SELECT summary FROM sessions WHERE id = $1', [id])
      const summary = rows[0]?.summary as UsageSummary | undefined
      return summary && hasActivity(summary) ? summary : null
    },
    async catalog() {
      const { rows } = await db.query('SELECT catalog FROM catalog WHERE id = 1')
      return (rows[0]?.catalog as Catalog | undefined) ?? { skills: [], preloadedBy: {} }
    },
    async quota() {
      const { rows } = await db.query('SELECT reading FROM quota_readings ORDER BY at')
      return rows.map((r) => r.reading as QuotaReading)
    },
    // The defect log is not sent to the cloud.
    async defects() {
      return { rows: [], skippedRows: 0 }
    },
    async syncedAt() {
      const { rows } = await db.query(
        `SELECT greatest((SELECT max(updated_at) FROM sessions), (SELECT max(updated_at) FROM quota_readings),
           (SELECT max(updated_at) FROM catalog)) AS at`,
      )
      return rows[0]?.at ? new Date(rows[0].at).toISOString() : null
    },
    /** All or nothing, and safe to repeat. Nothing is ever deleted. */
    async ingest({ sessions = [], quota = [], catalog }: IngestPayload) {
      // One statement cannot update the same row twice: the last one of each id wins.
      const latest = [...new Map(sessions.map((s) => [s.id, s])).values()]
      // One statement per table: a round trip per row would outlast the sender's timeout.
      await db.transaction(async (tx) => {
        if (latest.length) {
          await tx.query(
            `INSERT INTO sessions (id, summary) SELECT value->>'id', value FROM jsonb_array_elements($1::jsonb)
             ON CONFLICT (id) DO UPDATE SET summary = excluded.summary, updated_at = now()`,
            [JSON.stringify(latest)],
          )
        }
        if (quota.length) {
          await tx.query(
            `INSERT INTO quota_readings (at, reading) SELECT (value->>'at')::bigint, value FROM jsonb_array_elements($1::jsonb)
             ON CONFLICT DO NOTHING`,
            [JSON.stringify(quota)],
          )
        }
        if (catalog) {
          await tx.query(
            `INSERT INTO catalog (id, catalog) VALUES (1, $1::jsonb)
             ON CONFLICT (id) DO UPDATE SET catalog = excluded.catalog, updated_at = now()`,
            [JSON.stringify(catalog)],
          )
        }
      })
    },
  }
}
