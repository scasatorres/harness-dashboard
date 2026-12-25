// The database role of the deployed API: it reads and writes rows, and cannot
// change tables. Migrations run with the owner connection, before publishing.
import { createHash } from 'node:crypto'
import pg from 'pg'
import { migrate, pgDatabase, type Database } from './db'

export const APP_ROLE = 'harness_app'

/**
 * Derived from the owner's password, as written in its URL, so there is no other
 * secret to keep. infra/modules/database/main.tf derives the same one. The prefix
 * adds the upper case and the symbol that Neon's password check may ask for.
 */
export const appPassword = (ownerPassword: string) =>
  `Hd_${createHash('sha256').update(`${APP_ROLE}:${ownerPassword}`).digest('hex')}`

function connections(text: string) {
  // As pasted: with spaces, a line break or quotes around it.
  const owner = text.trim().replace(/^(["'])(.*)\1$/, '$2')
  if (!owner) throw new Error('MIGRATION_DATABASE_URL is missing: the owner connection of the database.')
  const url = URL.canParse(owner) ? new URL(owner) : null
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || !url.hostname || !url.username || !url.password) {
    throw new Error('MIGRATION_DATABASE_URL is not a postgres://user:password@host/database URL.')
  }
  // As written, which is what Terraform hashes: URL would encode some characters.
  const ownerPassword = /^[^:]+:\/\/[^:@/]+:([^@/]+)@/.exec(owner)?.[1] ?? url.password
  const password = appPassword(ownerPassword)
  url.username = APP_ROLE
  url.password = password
  return { owner, app: url.href, password, secrets: [password, ownerPassword] }
}

/** Creates the role or updates its password and grants. Safe to repeat. */
async function setUpRole(db: Database, password: string) {
  await db.transaction(async (tx) => {
    const { rows } = await tx.query('SELECT current_schema() AS schema, current_database() AS database')
    const schema = pg.escapeIdentifier(rows[0].schema)
    const database = pg.escapeIdentifier(rows[0].database)
    const found = await tx.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [APP_ROLE])
    // By SQL, never through the Neon API: those roles join neon_superuser.
    // Postgres logs a failed statement: create or change the role first without
    // the password, so that a missing permission fails before it is sent.
    await tx.exec(found.rows.length ? `ALTER ROLE ${APP_ROLE} WITH LOGIN` : `CREATE ROLE ${APP_ROLE} NOLOGIN`)
    // A role statement takes no parameters; the password needs no escaping.
    await tx.exec(`ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD '${password}'`)
    await tx.exec(`
      GRANT USAGE ON SCHEMA ${schema} TO ${APP_ROLE};
      GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA ${schema} TO ${APP_ROLE};
      REVOKE INSERT, UPDATE ON ${schema}.schema_migrations FROM ${APP_ROLE};
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${schema} TO ${APP_ROLE};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT SELECT, INSERT, UPDATE ON TABLES TO ${APP_ROLE};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${schema} GRANT USAGE ON SEQUENCES TO ${APP_ROLE};
      REVOKE CREATE ON SCHEMA ${schema} FROM PUBLIC;
      REVOKE TEMPORARY ON DATABASE ${database} FROM PUBLIC;
    `)
  })
}

/** Throws unless this connection is the role of the API, with no more than it needs. */
async function checkRole(db: Database) {
  const { rows } = await db.query(
    `SELECT current_user AS name,
       has_schema_privilege(current_schema(), 'CREATE') AS creates,
       has_database_privilege(current_database(), 'TEMPORARY') AS temporary,
       (SELECT count(*)::int FROM pg_auth_members WHERE member = current_user::regrole) AS memberships`,
  )
  const { name, creates, temporary, memberships } = rows[0]
  if (name !== APP_ROLE) throw new Error(`Connected as ${name} instead of ${APP_ROLE}.`)
  if (creates || temporary) throw new Error(`${APP_ROLE} can create tables.`)
  if (memberships) throw new Error(`${APP_ROLE} is member of another role: remove it from that role.`)
  await db.query('SELECT name FROM schema_migrations')
}

/**
 * Before publishing: migrates as the owner, prepares the role of the API and
 * checks its login, through the same host as the owner connection. Its errors
 * name the step that failed and carry no password or connection string.
 */
export async function release(ownerUrl: string, connect: (url: string) => Database = pgDatabase): Promise<void> {
  const { owner, app, password, secrets } = connections(ownerUrl)
  const step = async (name: string, url: string, work: (db: Database) => Promise<void>) => {
    let db: Database | undefined
    try {
      db = connect(url)
      await work(db)
    } catch (error) {
      // A refused connection to several addresses has a code and no message.
      let message = (error as Error).message || String((error as { code?: string }).code)
      for (const secret of secrets) message = message.replaceAll(secret, '***')
      throw new Error(`${name} failed: ${message.replace(/\/\/[^\s/]*@/g, '//***@')}`)
    } finally {
      await db?.end()
    }
  }
  await step('Migration', owner, migrate)
  await step('Role setup', owner, (db) => setUpRole(db, password))
  await step('Login check', app, checkRole)
}
