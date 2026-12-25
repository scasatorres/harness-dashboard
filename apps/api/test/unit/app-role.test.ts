import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appPassword, release } from '../../src/data/app-role'
import type { Database } from '../../src/data/db'
import { root } from '../support/process'

// Invented. The digests come from `printf 'harness_app:<password>' | shasum -a 256`.
const OWNER_PASSWORD = 'npg_InventedOwner123'
const APP_PASSWORD = 'Hd_b77f7ec6da3758c3fa3026721e798b939733a3f6dcaf0c1272bc4f86fe9a3473'

const hasTerraform = spawnSync('terraform', ['version']).status === 0

/** The expressions of the Terraform module, with a literal owner connection. */
function terraformAppUri(ownerUri: string) {
  const module = readFileSync(join(root, 'infra/modules/database/main.tf'), 'utf8')
  const expressions = module.split('\n').filter((line) => /^\s+app_(password|uri)\s*=/.test(line))
  const dir = mkdtempSync(join(tmpdir(), 'hd-tf-'))
  try {
    writeFileSync(join(dir, 'main.tf'), `locals {\n  owner_uri = ${JSON.stringify(ownerUri)}\n${expressions.join('\n')}\n}\n`)
    const result = spawnSync('terraform', [`-chdir=${dir}`, 'console'], { input: 'local.app_uri\n', encoding: 'utf8' })
    expect(result.stderr).toBe('')
    return JSON.parse(result.stdout.trim()) as string
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('password of the API role', () => {
  it('is the SHA-256 of the role name and the owner password', () => {
    expect(appPassword(OWNER_PASSWORD)).toBe(APP_PASSWORD)
  })

  // Runs everywhere, CI included, where there may be no terraform to evaluate it.
  it('is derived by the same expression in the Terraform module', () => {
    const module = readFileSync(join(root, 'infra/modules/database/main.tf'), 'utf8')
    expect(module).toContain(
      'app_password = "Hd_${sha256("harness_app:${regex("^[^:]+://[^:@/]+:([^@/]+)@", local.owner_uri)[0]}")}"',
    )
  })

  it.skipIf(!hasTerraform)('is the same in Terraform, in a URL that keeps host and query', { timeout: 30_000 }, () => {
    const host = 'ep-invented-pooler.example.com/harness?sslmode=require&channel_binding=require'
    expect(terraformAppUri(`postgresql://harness:${OWNER_PASSWORD}@${host}`)).toBe(
      `postgresql://harness_app:${APP_PASSWORD}@${host}`,
    )
    // An encoded password is hashed as written, in both places.
    expect(terraformAppUri(`postgres://harness:in%40vented@${host}`)).toBe(
      `postgres://harness_app:Hd_e96e409d3f929049e37775af6ce59ca575311417c52a8fb651057ad2902961f8@${host}`,
    )
  })
})

describe('release with a role the owner may not create or change', () => {
  it.each([
    ['CREATE ROLE', []],
    ['ALTER ROLE', [{}]],
  ])('%s fails before any statement that carries the password, which the server would log', async (refused, found) => {
    const statements: string[] = []
    const run = async (sql: string) => {
      statements.push(sql)
      if (sql.startsWith(refused)) throw new Error('permission denied')
      if (sql.includes('pg_roles')) return { rows: found }
      return { rows: [{ schema: 'public', database: 'harness', name: '001' }] }
    }
    const db = { query: run, exec: run, end: async () => {} }
    const connect = () => ({ ...db, transaction: async (work: (tx: typeof db) => unknown) => work(db) }) as unknown as Database

    await expect(release(`postgres://harness:${OWNER_PASSWORD}@example.com/harness`, connect)).rejects.toThrow(/permission denied/)
    expect(statements.some((sql) => sql.startsWith(refused))).toBe(true)
    expect(statements.join('\n')).not.toContain(APP_PASSWORD)
  })
})

/** Records the connections asked for, and fails on the first statement. */
function broken(message: (url: string) => string) {
  const urls: string[] = []
  const connect = (url: string): Database => {
    urls.push(url)
    const fail = async (): Promise<never> => {
      throw new Error(message(url))
    }
    return { query: fail, transaction: fail, end: async () => {} }
  }
  return { urls, connect }
}

describe('release with a bad setup', () => {
  it.each([
    ['', /MIGRATION_DATABASE_URL is missing/],
    ['  \n', /MIGRATION_DATABASE_URL is missing/],
    ['secreto-suelto', /is not a postgres/],
    ['https://harness:secreto@example.com/harness', /is not a postgres/],
    ['postgres://harness@example.com/harness', /is not a postgres/],
  ])('rejects %j without connecting or repeating it', async (url, message) => {
    const { urls, connect } = broken(() => 'nunca')
    const error = await release(url, connect).then(() => null, (e: Error) => e)
    expect(error?.message).toMatch(message)
    expect(error?.message).not.toContain('secreto')
    expect(urls).toEqual([])
  })

  it.each([
    'postgres://harness:npg_InventedOwner123@example.com:5432/harness',
    '  "postgresql://harness:npg_InventedOwner123@example.com/harness?sslmode=require"\n',
  ])('accepts %j and hides passwords and connection strings in its errors', async (url) => {
    const { connect } = broken((used) => `cannot reach ${used} with npg_InventedOwner123 or ${APP_PASSWORD}`)
    const error = await release(url, connect).then(() => null, (e: Error) => e)
    expect(error?.message).toMatch(/^Migration failed: cannot reach postgres(ql)?:\/\/\*\*\*@example\.com/)
    expect(error?.message).not.toContain('npg_InventedOwner123')
    expect(error?.message).not.toContain(APP_PASSWORD)
  })
})

// Starts a process: slow while the whole suite runs.
describe('npm run db:release', { timeout: 30_000 }, () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'apps/api/src/db-release.ts'], { cwd: root, env, encoding: 'utf8' })

  it('fails saying which variable is missing', () => {
    const result = run({})
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('MIGRATION_DATABASE_URL is missing')
  })

  it('fails without printing the connection or its password', () => {
    // Nothing listens on port 1.
    const result = run({ MIGRATION_DATABASE_URL: `postgres://harness:${OWNER_PASSWORD}@127.0.0.1:1/harness` })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Migration failed')
    expect(result.stdout + result.stderr).not.toContain(OWNER_PASSWORD)
    expect(result.stdout + result.stderr).not.toContain('postgres://')
  })
})
