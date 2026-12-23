import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/http/app'
import { createLogin } from '../src/http/auth'
import type { Database } from '../src/data/db'
import { pgStore } from '../src/data/pg-store'
import { summary, testDatabase } from './cloud-fixtures'

// Everything here is invented; no request leaves this machine.
const SECRET = 'invented-session-secret-'.repeat(2)
const TOKEN = 'invented-token-'.repeat(4)
const EMAIL = 'ana.pruebas@example.com'
const READS = ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', 'sessions/cloud-1', 'nothing']

let db: Database
let server: Server
let url: string

beforeAll(async () => {
  db = await testDatabase()
  const store = pgStore(db)
  await store.ingest({ catalog: { skills: [], preloadedBy: {} }, sessions: [summary('cloud-1')], quota: [] })
  const login = createLogin({ clientId: 'invented', allowedEmail: EMAIL, secret: SECRET, verify: async () => undefined })
  server = createApp({ store, cloud: { store, ingestToken: TOKEN, login }, vaultDir: null, mandatorySkills: [] }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}, 60_000)
afterAll(async () => {
  server.close()
  await db.end()
})

const cookie = (email: string, exp: number, secret = SECRET) => {
  const data = Buffer.from(JSON.stringify({ email, exp })).toString('base64url')
  return `__Host-hd_session=${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`
}
const soon = () => Math.floor(Date.now() / 1000) + 600

describe('every read route', () => {
  const variants = READS.flatMap((r) => [`/api/${r}`, `/API/${r.toUpperCase()}`, `/api/${r}/`])
  const refused: [string, () => Record<string, string>][] = [
    ['no session', () => ({})],
    ['another address', () => ({ cookie: cookie('lucia@example.com', soon()) })],
    ['an expired cookie', () => ({ cookie: cookie(EMAIL, soon() - 700) })],
    ['a cookie signed with another secret', () => ({ cookie: cookie(EMAIL, soon(), 'z'.repeat(48)) })],
    ['the ingest token', () => ({ authorization: `Bearer ${TOKEN}` })],
  ]
  it.each(refused)('answers 401 with %s', async (_name, headers) => {
    for (const path of variants) {
      for (const method of ['GET', 'HEAD']) {
        const answer = await fetch(url + path, { method, headers: headers() })
        expect(answer.status, `${method} ${path}`).toBe(401)
      }
    }
  })

  it('answers the allowed session (control)', async () => {
    const answer = await fetch(`${url}/api/sessions/cloud-1`, { headers: { cookie: cookie(EMAIL, soon()) } })
    expect(answer.status).toBe(200)
  })
})

describe('ingest', () => {
  const send = (headers: Record<string, string>) =>
    fetch(`${url}/api/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ catalog: { skills: [], preloadedBy: {} } }),
    })
  it('takes its token and nothing else', async () => {
    expect((await send({ authorization: `Bearer ${TOKEN}` })).status).toBe(200)
    expect((await send({ cookie: cookie(EMAIL, soon()), 'x-requested-with': 'harness-dashboard' })).status).toBe(401)
    expect((await send({ authorization: `Bearer ${TOKEN}x` })).status).toBe(401)
    expect((await send({})).status).toBe(401)
  })
})

describe('server start', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const good: Record<string, string> = {
    // Nothing listens there: a bad setup must stop before or instead of serving.
    HARNESS_DASHBOARD_DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
    HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
    HARNESS_DASHBOARD_SESSION_SECRET: SECRET,
    GOOGLE_CLIENT_ID: 'invented',
    ALLOWED_EMAIL: EMAIL,
  }
  const start = (env: Record<string, string>) =>
    new Promise<{ code: unknown; out: string }>((done) =>
      execFile(
        process.execPath,
        ['--import', 'tsx', 'apps/api/src/start.ts'],
        { cwd: root, env: { PATH: process.env.PATH, PORT: '0', ...env }, timeout: 15_000 },
        (error, stdout, stderr) => done({ code: error?.code ?? 0, out: stdout + stderr }),
      ),
    )
  it.each([
    ['HARNESS_DASHBOARD_INGEST_TOKEN', ''],
    ['HARNESS_DASHBOARD_INGEST_TOKEN', 'a'.repeat(31)],
  ])('stops with %s = "%s"', async (name, value) => {
    const { code, out } = await start({ ...good, [name]: value })
    expect(code).toBe(1)
    expect(out).toContain(name)
  }, 20_000)
})
