import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/http/app'
import type { Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { summary, testDatabase } from '../support/cloud-fixtures'
import { closeServers, EMAIL, listen, SECRET, testLogin, TOKEN } from '../support/app'

// Everything here is invented; no request leaves this machine.
const READS = ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', 'sessions/cloud-1', 'nothing']

let db: Database
let url: string

beforeAll(async () => {
  db = await testDatabase()
  const store = pgStore(db)
  await store.ingest({ catalog: { skills: [], preloadedBy: {} }, sessions: [summary('cloud-1')], quota: [] })
  const app = createApp({ store, cloud: { store, ingestToken: TOKEN, login: testLogin() }, vaultDir: null, mandatorySkills: [] })
  url = (await listen(app)).url
}, 60_000)
afterAll(async () => {
  closeServers()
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
