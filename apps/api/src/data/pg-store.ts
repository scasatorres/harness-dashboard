import { hasActivity, keepUnread, noLearnings, type Catalog, type DefectLog, type IngestPayload, type Learnings, type QuotaReading, type UsageSummary } from '@harness-dashboard/shared'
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
    async defects() {
      const { rows } = await db.query('SELECT log FROM defects WHERE id = 1')
      return (rows[0]?.log as DefectLog | undefined) ?? { rows: [], skippedRows: 0 }
    },
    async learnings() {
      const { rows } = await db.query('SELECT notes FROM learnings WHERE id = 1')
      return (rows[0]?.notes as Learnings | undefined) ?? noLearnings()
    },
    async syncedAt() {
      const { rows } = await db.query(
        `SELECT greatest((SELECT max(updated_at) FROM sessions), (SELECT max(updated_at) FROM quota_readings),
           (SELECT max(updated_at) FROM catalog), (SELECT max(updated_at) FROM defects),
           (SELECT max(updated_at) FROM learnings)) AS at`,
      )
      return rows[0]?.at ? new Date(rows[0].at).toISOString() : null
    },
    /** All or nothing, and safe to repeat. The defect log and the learnings are replaced as a whole; nothing else is ever deleted. */
    async ingest({ sessions = [], quota = [], catalog, defects, learnings }: IngestPayload) {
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
        if (defects) {
          await tx.query(
            `INSERT INTO defects (id, log) VALUES (1, $1::jsonb)
             ON CONFLICT (id) DO UPDATE SET log = excluded.log, updated_at = now()`,
            [JSON.stringify(defects)],
          )
        }
        if (learnings) {
          // A note the sender has never read leaves the one stored.
          const { rows } = await tx.query('SELECT notes FROM learnings WHERE id = 1 FOR UPDATE')
          await tx.query(
            `INSERT INTO learnings (id, notes) VALUES (1, $1::jsonb)
             ON CONFLICT (id) DO UPDATE SET notes = excluded.notes, updated_at = now()`,
            [JSON.stringify(keepUnread((rows[0]?.notes as Learnings | undefined) ?? null, learnings))],
          )
        }
      })
    },
  }
}
