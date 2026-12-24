// Who may read and write the cloud copy. Everything here is invented.
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { tempHome } from '../../../../packages/collector/test/fixtures'
import { createCloudApp } from '../../src/cloud'
import type { Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { closeServers, ingest, post, raw, serveCloud, TOKEN } from '../support/app'
import { emptyTables, summary, testDatabase } from '../support/cloud-fixtures'

const SECRET = 'QA-SECRET'

let db: Database
let home: Awaited<ReturnType<typeof tempHome>>

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => {
  home = await tempHome()
  await emptyTables(db)
})
afterEach(async () => {
  closeServers()
  await home.cleanup()
})

const serve = async (open: boolean) => (await serveCloud(db, open)).url
const cloud = async (open: boolean, webDir?: string) => (await serveCloud(db, open, webDir)).port

const count = async () => Number((await db.query('SELECT count(*) AS n FROM sessions')).rows[0].n)

const READ_ROUTES = ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', 'sessions/a', 'nothing', 'ingest']

describe('cloud access', () => {
  it('answers 401 to every read without a login', async () => {
    const url = await serve(false)
    for (const route of [...READ_ROUTES, 'META', 'meta/', 'Sessions/a']) {
      const response = await fetch(`${url}/api/${route}`)
      expect(response.status, route).toBe(401)
      expect(await response.json()).toEqual({ error: 'unauthorized' })
    }
    // The ingest token does not open them.
    const withToken = await fetch(`${url}/api/meta`, { headers: { authorization: `Bearer ${TOKEN}` } })
    expect(withToken.status).toBe(401)
  })

  it('ingests only with the right token, before reading the body', async () => {
    const url = await serve(false)
    for (const token of [null, '', 'x'.repeat(60), TOKEN.slice(0, -1), `${TOKEN}x`]) {
      expect((await ingest(url, { sessions: [summary('z')] }, token)).status).toBe(401)
    }
    expect((await ingest(url, '{not json', 'wrong')).status).toBe(401)
    expect(await count()).toBe(0)
    expect((await ingest(url, { sessions: [summary('z')] })).status).toBe(200)
    expect(await count()).toBe(1)
  })

  it('refuses to start without a long token, before touching the database', async () => {
    const env = { HARNESS_DASHBOARD_DATABASE_URL: 'postgres://user@nowhere.invalid/db' }
    await expect(createCloudApp(env)).rejects.toThrow('32')
    await expect(createCloudApp({ ...env, HARNESS_DASHBOARD_INGEST_TOKEN: 'corto' })).rejects.toThrow('32')
    const store = pgStore(db)
    expect(() => createApp({ store, cloud: { store, ingestToken: 'corto' }, vaultDir: null, mandatorySkills: [] })).toThrow()
  })
})

describe('cloud: no read without the authenticator', () => {
  it('leaks no data through any path or method', async () => {
    await home.put('web/index.html', '<!doctype html><title>shell</title>')
    const port = await cloud(false, join(home.home, 'web'))
    const s = summary(`${SECRET}-id`, 0, { project: `${SECRET}-project` })
    expect((await post(port, { sessions: [s], catalog: { skills: [`${SECRET}-skill`], preloadedBy: {} } })).status).toBe(200)

    const names = ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', `sessions/${s.id}`]
    const paths = names.flatMap((n) => [
      `/api/${n}`,
      `/api/${n}/`,
      `/API/${n.toUpperCase()}`,
      `//api/${n}`,
      `/api//${n}`,
      `/api/./${n}`,
      `/api/x/../${n}`,
      `/x/../api/${n}`,
      `/api%2F${n}`,
      `/%61pi/${n}`,
      `/api/%${n.charCodeAt(0).toString(16)}${n.slice(1)}`,
      `/api/${n}?period=all&includeTests=1`,
      `/api/${n};x`,
      `/api\\${n}`,
      `/${n}`,
      `http://example.com/api/${n}`,
      `/api/ingest/../${n}`,
    ])
    paths.push('/', '/api', '/api/', '/index.html', '/api/ingest', '/api/ingest/', '/api/%', '/%c0%af')
    const methods = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']
    const open: string[] = []
    for (const path of paths) {
      for (const method of methods) {
        const headers = { authorization: 'Bearer other', 'x-http-method-override': 'GET', cookie: 'session=1' }
        const r = await raw(port, path, method, headers)
        if (r.text.includes(SECRET) && !(r.status === 404 && r.text.startsWith('<!DOCTYPE'))) open.push(`${method} ${path} ${r.status}`)
        // Anything answering 200 is the static shell or nothing.
        const methodList = method === 'OPTIONS' && /^[A-Z, ]+$/.test(r.text)
        if (r.status === 200 && r.text && !methodList && !r.text.includes('shell')) open.push(`${method} ${path} 200`)
      }
    }
    expect(open).toEqual([])
    for (const n of names) {
      expect((await raw(port, `/api/${n}`)).status, n).toBe(401)
      expect((await raw(port, `/api/${n}`, 'HEAD')).status, n).toBe(401)
    }
  })
})
