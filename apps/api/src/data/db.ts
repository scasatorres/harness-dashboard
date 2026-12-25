import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'

export interface Query {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>
  /** Several statements without parameters. */
  exec(sql: string): Promise<unknown>
}

/** Plain Postgres, with nothing specific to one provider. */
export interface Database extends Pick<Query, 'query'> {
  transaction<T>(work: (tx: Query) => Promise<T>): Promise<T>
  end(): Promise<void>
}

export function pgDatabase(connectionString: string, options: pg.PoolConfig = {}): Database {
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 15_000, ...options })
  // An idle connection closed by the server must not stop the process.
  pool.on('error', (error) => console.error('Postgres:', error.message))
  return {
    query: (sql, params) => pool.query(sql, params),
    async transaction(work) {
      const client = await pool.connect()
      let broken = false
      try {
        await client.query('BEGIN')
        const result = await work({ query: (sql, params) => client.query(sql, params), exec: (sql) => client.query(sql) })
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => (broken = true))
        throw error
      } finally {
        client.release(broken)
      }
    },
    end: () => pool.end(),
  }
}

const MIGRATIONS = new URL('../../migrations/', import.meta.url)
// Any constant: only one process migrates at a time.
const MIGRATION_LOCK = 4319

async function appliedMigrations(db: Pick<Query, 'query'>): Promise<Set<string>> {
  try {
    return new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name))
  } catch (error) {
    // 42P01: the table does not exist yet.
    if ((error as { code?: string }).code !== '42P01') throw error
    return new Set()
  }
}

/**
 * Applies the pending migrations, in name order. With none pending it only reads,
 * so a role without DDL can start.
 */
export async function migrate(db: Database): Promise<void> {
  const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort()
  const applied = await appliedMigrations(db)
  const pending = files.filter((f) => !applied.has(f))
  if (!pending.length) return
  try {
    await db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK])
      await tx.exec(
        'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
      )
      // Read again: another process may have applied them while this one waited.
      const done = await appliedMigrations(tx)
      for (const file of files.filter((f) => !done.has(f))) {
        await tx.exec(await readFile(new URL(file, MIGRATIONS), 'utf8'))
        await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
      }
    })
  } catch (error) {
    // 42501: not enough privilege, or not the owner.
    if ((error as { code?: string }).code !== '42501') throw error
    throw new Error(
      `Pending database migrations (${pending.join(', ')}) and this database role cannot apply them. ` +
        'Run `npm run db:release` with MIGRATION_DATABASE_URL set to the owner connection.',
      { cause: error },
    )
  }
}
