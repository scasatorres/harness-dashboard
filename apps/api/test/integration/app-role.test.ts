// The role of the deployed API, on an owner that is not a superuser, as in Neon.
// PGlite has no logins, so the connection switches role; with TEST_DATABASE_URL
// each role logs in to a database of its own.
import { spawn } from 'node:child_process'
import { pbkdf2Sync, createHmac, createHash, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { noLearnings } from '@harness-dashboard/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { APP_ROLE, appPassword, release } from '../../src/data/app-role'
import { migrate, pgDatabase, type Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, EMAIL, freePort, ingest, listen, SECRET, testLogin, TOKEN } from '../support/app'
import { summary } from '../support/cloud-fixtures'
import { root } from '../support/process'

// Invented.
const OWNER_PASSWORD = 'invented_owner_password'
const server = process.env.TEST_DATABASE_URL

let ownerUrl: string
let connect: (url: string) => Database
/** A superuser, for what neither role may do. */
let admin: Database
let stop: () => Promise<void>

async function postgres() {
  const id = randomUUID().replaceAll('-', '').slice(0, 12)
  const owner = `hd_owner_${id}`
  const database = `hd_role_${id}`
  const root = pgDatabase(server!)
  await root.query(`CREATE ROLE ${owner} LOGIN CREATEROLE PASSWORD '${OWNER_PASSWORD}'`)
  await root.query(`CREATE DATABASE ${database} OWNER ${owner}`)
  const url = new URL(server!)
  url.pathname = `/${database}`
  admin = pgDatabase(url.href)
  url.username = owner
  url.password = OWNER_PASSWORD
  ownerUrl = url.href
  connect = pgDatabase
  stop = async () => {
    await admin.end()
    await root.query(`DROP DATABASE ${database} WITH (FORCE)`)
    await root.query(`DROP ROLE IF EXISTS ${APP_ROLE}`)
    await root.query(`DROP ROLE ${owner}`)
    await root.end()
  }
}

async function pglite() {
  const lite = new PGlite()
  await lite.exec('CREATE ROLE harness_owner LOGIN CREATEROLE; ALTER DATABASE postgres OWNER TO harness_owner')
  const as = (role: string | null): Database => {
    const become = () => lite.exec(role ? `SET ROLE ${role}` : 'RESET ROLE')
    return {
      query: async (sql, params) => (await become(), lite.query(sql, params)),
      transaction: async (work) => {
        await become()
        return lite.transaction((tx) => work({ query: (sql, params) => tx.query(sql, params), exec: (sql) => tx.exec(sql) }))
      },
      end: async () => {},
    }
  }
  ownerUrl = `postgres://harness_owner:${OWNER_PASSWORD}@localhost/postgres`
  connect = (url) => as(new URL(url).username)
  admin = as(null)
  stop = () => lite.close()
}

const appUrl = () => {
  const url = new URL(ownerUrl)
  url.username = APP_ROLE
  url.password = appPassword(OWNER_PASSWORD)
  return url.href
}

async function using<T>(url: string, work: (db: Database) => Promise<T>) {
  const db = connect(url)
  try {
    return await work(db)
  } finally {
    await db.end()
  }
}
const asApp = <T>(work: (db: Database) => Promise<T>) => using(appUrl(), work)
const asOwner = <T>(work: (db: Database) => Promise<T>) => using(ownerUrl, work)

const grants = () =>
  asOwner(async (db) => ({
    tables: (
      await db.query(
        `SELECT table_name, privilege_type FROM information_schema.role_table_grants
         WHERE grantee = '${APP_ROLE}' ORDER BY 1, 2`,
      )
    ).rows,
    defaults: (await db.query('SELECT defaclobjtype, defaclacl::text AS acl FROM pg_default_acl ORDER BY 1')).rows,
    member: (await db.query(`SELECT count(*)::int AS n FROM pg_auth_members WHERE member = '${APP_ROLE}'::regrole`)).rows,
  }))

beforeAll(async () => {
  await (server ? postgres() : pglite())
  await release(ownerUrl, connect)
}, 60_000)
afterAll(async () => stop?.())

describe('the role of the API', () => {
  it.each([
    'CREATE TABLE intruder (id int)',
    'CREATE TEMP TABLE intruder (id int)',
    'ALTER TABLE sessions ADD COLUMN extra int',
    'DROP TABLE sessions',
    'TRUNCATE sessions',
    'DELETE FROM sessions',
    "INSERT INTO schema_migrations (name) VALUES ('999_invented.sql')",
    "UPDATE schema_migrations SET name = 'x'",
  ])('cannot run %s', async (sql) => {
    await expect(asApp((db) => db.query(sql))).rejects.toThrow(/permission denied|must be owner/)
  })

  it('reads everything and takes the ingest, also repeated', async () => {
    await asApp(async (db) => {
      const store = pgStore(db)
      const payload = {
        sessions: [summary('a')],
        quota: [{ at: 100 }],
        catalog: { skills: ['alpha'], preloadedBy: {} },
        defects: { rows: [], skippedRows: 1 },
        learnings: { ...noLearnings(), routes: { rows: [], skippedRows: 2, unreadable: false } },
      }
      await store.ingest(payload)
      await store.ingest(payload)
      expect((await store.list()).map((s) => s.id)).toEqual(['a'])
      expect((await store.get('a'))?.id).toBe('a')
      expect(await store.catalog()).toEqual(payload.catalog)
      expect(await store.quota()).toEqual(payload.quota)
      expect(await store.defects()).toEqual(payload.defects)
      expect(await store.learnings()).toEqual(payload.learnings)
      expect(await store.syncedAt()).not.toBeNull()
    })
  })

  it('starts with the migrations up to date', async () => {
    await expect(asApp(migrate)).resolves.toBeUndefined()
  })

  it('does not start with a migration pending, and says what to run', async () => {
    const { rows } = await asOwner((db) => db.query("DELETE FROM schema_migrations WHERE name = '003_learnings.sql' RETURNING *"))
    try {
      await expect(asApp(migrate)).rejects.toThrow(/003_learnings\.sql.*npm run db:release.*MIGRATION_DATABASE_URL/s)
    } finally {
      await asOwner((db) => db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [rows[0].name]))
    }
  })

  it('keeps the same grants when the release runs again', async () => {
    const before = await grants()
    await release(ownerUrl, connect)
    expect(await grants()).toEqual(before)
    expect(before.member).toEqual([{ n: 0 }])
    expect(before.tables.filter((g) => g.table_name === 'schema_migrations')).toEqual([
      { table_name: 'schema_migrations', privilege_type: 'SELECT' },
    ])
    expect(before.tables.filter((g) => g.table_name === 'sessions').map((g) => g.privilege_type)).toEqual([
      'INSERT',
      'SELECT',
      'UPDATE',
    ])
  })

  it('uses a table added later, with no other step', async () => {
    await asOwner((db) => db.query('CREATE TABLE added_later (id serial PRIMARY KEY, value text)'))
    try {
      await asApp(async (db) => {
        await db.query("INSERT INTO added_later (value) VALUES ('uno')")
        await db.query("UPDATE added_later SET value = 'dos'")
        expect((await db.query('SELECT value FROM added_later')).rows).toEqual([{ value: 'dos' }])
        await expect(db.query('DELETE FROM added_later')).rejects.toThrow(/permission denied/)
      })
    } finally {
      await asOwner((db) => db.query('DROP TABLE added_later'))
    }
  })

  it('fails the release when the role is member of another one', async () => {
    await admin.query(`GRANT pg_read_all_data TO ${APP_ROLE}`)
    try {
      await expect(release(ownerUrl, connect)).rejects.toThrow(/Login check failed: harness_app is member/)
    } finally {
      await admin.query(`REVOKE pg_read_all_data FROM ${APP_ROLE}`)
    }
  })

  it('fails the release, without the password, when the role cannot log in', async () => {
    const refused = (url: string) => {
      if (new URL(url).username !== APP_ROLE) return connect(url)
      throw new Error(`refused ${url}`)
    }
    const error = await release(ownerUrl, refused).then(() => null, (e: Error) => e)
    expect(error?.message).toMatch(/^Login check failed: refused /)
    expect(error?.message).not.toContain(appPassword(OWNER_PASSWORD))
  })

  // A server that trusts local connections lets any password in: check the stored one.
  it.skipIf(!server)('stores the derived password', async () => {
    const { rows } = await admin.query(`SELECT rolpassword FROM pg_authid WHERE rolname = '${APP_ROLE}'`)
    const [, iterations, salt, storedKey] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$([^:]+):/.exec(rows[0].rolpassword)!
    const salted = pbkdf2Sync(appPassword(OWNER_PASSWORD), Buffer.from(salt!, 'base64'), Number(iterations), 32, 'sha256')
    const clientKey = createHmac('sha256', salted).update('Client Key').digest()
    expect(createHash('sha256').update(clientKey).digest('base64')).toBe(storedKey)
  })
})

// Acceptance: the whole deployed app, not only the store, on the role of the API.
const INGEST = {
  catalog: { skills: ['alpha'], preloadedBy: {} },
  sessions: [summary('acc-1'), summary('acc-2', 3, { project: 'otro' })],
  quota: [{ at: 100 }],
  defects: { rows: [], skippedRows: 1 },
  learnings: noLearnings(),
}
/** Every read of the API. */
const READS = ['meta', 'quota', 'overview', 'agents', 'defects', 'learnings', 'skills', 'sessions', 'sessions/acc-1']

async function sessionCookie() {
  const login = testLogin({
    verify: async () => ({ iss: 'accounts.google.com', aud: 'invented', exp: Date.now() / 1000 + 600, email: EMAIL, email_verified: true }),
  })
  const signed = await login.signIn('invented')
  if (!('session' in signed)) throw new Error('no session')
  return `__Host-hd_session=${signed.session}`
}

async function ingestThenReadEverything(url: string) {
  expect((await ingest(url, INGEST)).status).toBe(200)
  // Again, with less in it: replacing must not need DELETE.
  expect((await ingest(url, { ...INGEST, quota: [], defects: { rows: [], skippedRows: 0 } })).status).toBe(200)
  const cookie = await sessionCookie()
  const statuses: Record<string, number> = {}
  for (const path of READS) statuses[path] = (await fetch(`${url}/api/${path}`, { headers: { cookie } })).status
  expect(statuses).toEqual(Object.fromEntries(READS.map((path) => [path, 200])))
}

describe('the deployed app on the role of the API', () => {
  afterAll(closeServers)

  it('takes the ingest and answers every read over HTTP', async () => {
    const db = connect(appUrl())
    const store = pgStore(db)
    const app = createApp({ store, cloud: { store, ingestToken: TOKEN, login: testLogin() }, vaultDir: null, mandatorySkills: ['alpha'] })
    try {
      await ingestThenReadEverything((await listen(app)).url)
    } finally {
      await db.end()
    }
  }, 30_000)

  // PGlite has no logins: a real process needs a real server.
  const env = (databaseUrl: string, port: number) => ({
    PATH: process.env.PATH!,
    PORT: String(port),
    HARNESS_DASHBOARD_DATABASE_URL: databaseUrl,
    HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
    HARNESS_DASHBOARD_SESSION_SECRET: SECRET,
    GOOGLE_CLIENT_ID: 'invented',
    ALLOWED_EMAIL: EMAIL,
  })

  /** Runs a script until it answers on its port or ends. */
  async function launch(script: string, vars: Record<string, string>, port: number | null, use?: (url: string) => Promise<void>) {
    const child = spawn(process.execPath, ['--import', 'tsx', script], { cwd: root, env: vars })
    let out = ''
    child.stdout.on('data', (c) => (out += c))
    child.stderr.on('data', (c) => (out += c))
    let code: number | null | undefined
    const ended = new Promise<void>((done) => child.once('close', (c) => ((code = c), done())))
    try {
      if (port !== null) {
        const url = `http://127.0.0.1:${port}`
        await expect
          .poll(() => (code !== undefined ? true : fetch(`${url}/api/session`).then((r) => r.ok, () => false)), { timeout: 20_000 })
          .toBe(true)
        expect(code, out).toBeUndefined()
        await use?.(url)
      } else await ended
    } finally {
      if (code === undefined) child.kill()
      await ended
    }
    return { code, out }
  }

  const noSecrets = (out: string) => {
    expect(out).not.toContain(OWNER_PASSWORD)
    expect(out).not.toContain(appPassword(OWNER_PASSWORD))
    expect(out).not.toMatch(/postgres(ql)?:\/\/[^*]/)
  }

  it.skipIf(!server)('the API process starts as harness_app, ingests and reads', async () => {
    const port = await freePort()
    const { out } = await launch('apps/api/src/start.ts', env(appUrl(), port), port, ingestThenReadEverything)
    noSecrets(out)
  }, 60_000)

  it.skipIf(!server)('the API process does not start with a migration pending, and says what to run', async () => {
    const { rows } = await asOwner((db) => db.query("DELETE FROM schema_migrations WHERE name = '003_learnings.sql' RETURNING *"))
    try {
      const { code, out } = await launch('apps/api/src/start.ts', env(appUrl(), await freePort()), null)
      expect(code).not.toBe(0)
      expect(out).toContain('npm run db:release')
      expect(out).toContain('003_learnings.sql')
      noSecrets(out)
    } finally {
      await asOwner((db) => db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [rows[0].name]))
    }
  }, 60_000)

  it.skipIf(!server)('npm run db:release run twice as a process succeeds and keeps the grants', async () => {
    const vars = { PATH: process.env.PATH!, MIGRATION_DATABASE_URL: ownerUrl }
    const before = await grants()
    for (const run of [1, 2]) {
      const { code, out } = await launch('apps/api/src/db-release.ts', vars, null)
      expect(code, `run ${run}: ${out}`).toBe(0)
      noSecrets(out)
    }
    expect(await grants()).toEqual(before)
  }, 60_000)

  it.skipIf(!server)('npm run db:release exits 1, without secrets, when the role cannot be set up', async () => {
    // An owner of another database who may not manage roles.
    const id = randomUUID().replaceAll('-', '').slice(0, 12)
    const cluster = pgDatabase(server!)
    await cluster.query(`CREATE ROLE hd_weak_${id} LOGIN PASSWORD '${OWNER_PASSWORD}'`)
    await cluster.query(`CREATE DATABASE hd_weak_${id} OWNER hd_weak_${id}`)
    try {
      const url = new URL(ownerUrl)
      url.username = `hd_weak_${id}`
      url.pathname = `/hd_weak_${id}`
      const { code, out } = await launch('apps/api/src/db-release.ts', { PATH: process.env.PATH!, MIGRATION_DATABASE_URL: url.href }, null)
      expect(code).toBe(1)
      expect(out).toMatch(/failed/i)
      noSecrets(out)
    } finally {
      await cluster.query(`DROP DATABASE hd_weak_${id} WITH (FORCE)`)
      await cluster.query(`DROP ROLE hd_weak_${id}`)
      await cluster.end()
    }
  }, 60_000)
})
