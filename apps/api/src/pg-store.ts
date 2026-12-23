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
    async syncedAt() {
      const { rows } = await db.query(
        `SELECT greatest((SELECT max(updated_at) FROM sessions), (SELECT max(updated_at) FROM quota_readings),
           (SELECT max(updated_at) FROM catalog)) AS at`,
      )
      return rows[0]?.at ? new Date(rows[0].at).toISOString() : null
    },
    /** All or nothing, and safe to repeat. Nothing is ever deleted. */
    async ingest({ sessions = [], quota = [], catalog }: IngestPayload) {
      await db.transaction(async (tx) => {
        for (const summary of sessions) {
          await tx.query(
            `INSERT INTO sessions (id, summary) VALUES ($1, $2::jsonb)
             ON CONFLICT (id) DO UPDATE SET summary = excluded.summary, updated_at = now()`,
            [summary.id, JSON.stringify(summary)],
          )
        }
        for (const reading of quota) {
          await tx.query('INSERT INTO quota_readings (at, reading) VALUES ($1, $2::jsonb) ON CONFLICT DO NOTHING', [
            reading.at,
            JSON.stringify(reading),
          ])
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
