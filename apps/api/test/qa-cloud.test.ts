// Acceptance criteria of the cloud copy (0.4.0). Everything here is invented.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmod, readFile, symlink, writeFile } from 'node:fs/promises'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { collect, loadSyncTarget, sync } from '@harness-dashboard/collector'
import { assistant, jsonl, tempHome, toolUse, user } from '../../../packages/collector/test/fixtures'
import { createApp } from '../src/http/app'
import type { Database } from '../src/data/db'
import { pgStore } from '../src/data/pg-store'
import { fileStore } from '../src/data/file-store'
import { summary, testDatabase } from './cloud-fixtures'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const TOKEN = 'qa-invented-token-'.repeat(3)
const SECRET = 'QA-SECRET'

let db: Database
let home: Awaited<ReturnType<typeof tempHome>>
const servers: Server[] = []
const children: ChildProcess[] = []

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => {
  home = await tempHome()
  await db.query('DELETE FROM sessions')
  await db.query('DELETE FROM quota_readings')
  await db.query('DELETE FROM catalog')
})
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((done) => child.once('exit', done))
      child.kill('SIGKILL')
      await exited
    }
  }
  for (const s of servers.splice(0)) {
    s.closeAllConnections()
    s.close()
  }
  await home.cleanup()
})

async function listen(server: Server) {
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  return (server.address() as AddressInfo).port
}

async function cloud(open: boolean, webDir?: string) {
  const store = pgStore(db)
  const app = createApp({
    store,
    cloud: { store, ingestToken: TOKEN, authenticate: open ? (_q, _s, next) => next() : undefined },
    vaultDir: null,
    mandatorySkills: ['alpha'],
    webDir,
  })
  return listen(createServer(app))
}

const raw = (port: number, path: string, method = 'GET', headers: Record<string, string> = {}, body?: Buffer | string) =>
  new Promise<{ status: number; text: string }>((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => done({ status: res.statusCode!, text }))
    })
    req.on('error', fail)
    req.end(body)
  })

const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
const post = (port: number, body: unknown, headers: Record<string, string> = auth) =>
  raw(port, '/api/ingest', 'POST', headers, typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))
const get = async (port: number, path: string) => {
  const { status, text } = await raw(port, path)
  return { status, body: status === 200 ? JSON.parse(text) : null }
}
const rows = async (table: string) => (await db.query(`SELECT * FROM ${table} ORDER BY 1`)).rows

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

describe('cloud: ingest', () => {
  const good = () => summary('good')

  it('rejects any other credential and writes nothing', async () => {
    const port = await cloud(false)
    const bad = ['', TOKEN, `bearer ${TOKEN}`, `Basic ${TOKEN}`, `Bearer  ${TOKEN}`, `Bearer ${TOKEN.slice(1)}`, `Bearer ${TOKEN},x`]
    for (const authorization of bad) {
      expect((await post(port, { sessions: [good()] }, { ...auth, authorization })).status, authorization).toBe(401)
    }
    expect((await raw(port, `/api/ingest?token=${TOKEN}`, 'POST', { 'content-type': 'application/json' }, '{}')).status).toBe(401)
    expect(await rows('sessions')).toEqual([])
  })

  it('rejects oversized bodies, also compressed or chunked, and writes nothing', async () => {
    const port = await cloud(false)
    const huge = JSON.stringify({ sessions: [good()], junk: ' '.repeat(5_000_000) })
    expect((await post(port, huge)).status).toBe(413)
    expect((await post(port, gzipSync(huge), { ...auth, 'content-encoding': 'gzip' })).status).toBeGreaterThanOrEqual(400)
    expect((await post(port, huge, { ...auth, 'transfer-encoding': 'chunked' })).status).toBe(413)
    expect(await rows('sessions')).toEqual([])
  })

  const malformed: [string, () => string | object][] = [
    ['empty body', () => ''],
    ['null', () => 'null'],
    ['a string', () => '"x"'],
    ['deep nesting', () => `{"sessions":${'['.repeat(100_000)}${']'.repeat(100_000)}}`],
    ['infinite figure', () => JSON.stringify({ sessions: [good()] }).replace('"output":1000', '"output":1e999')],
    ['unknown catalog field', () => ({ catalog: { skills: [], preloadedBy: {}, report: 'x' } })],
    ['unknown quota field', () => ({ quota: [{ at: 1, note: 'x' }] })],
    ['unknown window field', () => ({ quota: [{ at: 1, fiveHour: { usedPercentage: 1, resetsAt: 2, note: 'x' } }] })],
    ['unknown PR field', () => {
      const s: any = good()
      s.parts.main.prs = [{ ...s.parts.main.prs[0], body: 'x' }]
      return { sessions: [s] }
    }],
    ['one bad quota beside good sessions', () => ({ sessions: [good()], quota: [{ at: -1 }] })],
    ['impossible day', () => {
      const s: any = good()
      s.parts.main.usage[0].day = '2026-99-99'
      return { sessions: [s] }
    }],
    ['impossible instant', () => {
      const s: any = good()
      s.parts.main.firstAt = s.parts.main.lastAt = '2026-99-99T99:99:99Z'
      return { sessions: [s] }
    }],
  ]

  it.each(malformed)('rejects %s, writes nothing and keeps serving', async (_name, make) => {
    const port = await cloud(true)
    const status = (await post(port, make())).status
    const reads: Record<string, number> = {}
    for (const route of ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions']) {
      reads[route] = (await raw(port, `/api/${route}?period=all&includeTests=1`)).status
    }
    expect({ status, stored: (await rows('sessions')).length + (await rows('quota_readings')).length, reads }).toEqual({
      status: 400,
      stored: 0,
      reads: { meta: 200, quota: 200, overview: 200, agents: 200, skills: 200, sessions: 200 },
    })
  })

  it('is idempotent and never deletes', async () => {
    const port = await cloud(true)
    const payload = {
      sessions: [summary('a'), summary('b', 2)],
      quota: [{ at: 1, fiveHour: { usedPercentage: 1, resetsAt: 9 } }],
      catalog: { skills: ['alpha'], preloadedBy: {} },
    }
    const state = async () => ({
      overview: (await get(port, '/api/overview?period=all')).body.total,
      sessions: (await rows('sessions')).map((r: any) => [r.id, r.summary]),
      quota: (await rows('quota_readings')).map((r: any) => r.reading),
    })
    await post(port, payload)
    const first = await state()
    for (let i = 0; i < 3; i++) expect((await post(port, payload)).status).toBe(200)
    expect(await state()).toEqual(first)

    expect((await post(port, {})).status).toBe(200)
    expect((await post(port, { sessions: [], quota: [] })).status).toBe(200)
    expect(await state()).toEqual(first)
    for (const route of ['/api/ingest', '/api/sessions/a', '/api/sessions']) {
      await raw(port, route, 'DELETE', auth)
    }
    expect(await state()).toEqual(first)
  })
})

// --- From invented logs, through the real client -------------------------------

const today = () => new Date().toLocaleDateString('sv')
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv')

async function session(id: string, { day = today(), project = 'demo', title = `Title ${id}`, extra = [] as object[] } = {}) {
  await home.put(
    `.claude/projects/${project}/${id}.jsonl`,
    jsonl(
      user(day, 'hello', { cwd: `/home/nobody/${project}` }),
      { ...assistant(day, `msg_${id}`), cwd: `/home/nobody/${project}` },
      { type: 'ai-title', aiTitle: title },
      ...extra,
    ),
  )
}

const envFor = (url: string, more: object = {}) => ({
  PATH: process.env.PATH,
  HOME: home.home,
  HARNESS_DASHBOARD_SYNC_URL: url,
  HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
  HARNESS_DASHBOARD_NO_OPEN: '1',
  ...more,
})

function run(script: string, env: NodeJS.ProcessEnv, args: string[] = [], nodeArgs: string[] = []) {
  const child = spawn(process.execPath, ['--import', 'tsx', ...nodeArgs, script, ...args], { cwd: root, env })
  children.push(child)
  let output = ''
  child.stdout!.on('data', (c) => (output += c))
  child.stderr!.on('data', (c) => (output += c))
  const exit = new Promise<{ code: number | null; output: string }>((done) =>
    child.on('close', (code) => done({ code, output })),
  )
  return { child, exit, text: () => output }
}
const syncCli = (url: string, more: object = {}) => run('packages/collector/src/sync-cli.ts', envFor(url, more))

/** What the cloud replies to a delivery it stored. */
const OK = '{"ok":true}'
const accept = (res: ServerResponse) => void res.writeHead(200, { 'content-type': 'application/json' }).end(OK)

/** A server that records bodies; `handle` decides each answer. */
async function capture(handle: (body: string, res: ServerResponse, req: IncomingMessage) => void = (_b, res) => accept(res)) {
  const bodies: string[] = []
  const port = await listen(
    createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        bodies.push(body)
        handle(body, res, req)
      })
    }),
  )
  return { bodies, url: `http://127.0.0.1:${port}` }
}

const ids = (bodies: string[]) => bodies.flatMap((b) => (JSON.parse(b).sessions ?? []).map((s: any) => s.id as string))

describe('what leaves the machine', () => {
  it('carries no report, message, path or internal id, but keeps the title', async () => {
    const d = (what: string) => `${SECRET}-${what}`
    const cwd = `/home/${d('owner')}/${d('folder')}/demo`
    const line = (o: object) => ({
      cwd,
      gitBranch: d('branch'),
      uuid: d('uuid'),
      parentUuid: d('parent'),
      requestId: d('request'),
      version: d('version'),
      ...o,
    })
    await home.put(
      '.claude/projects/-enc/s1.jsonl',
      jsonl(
        line(user(today(), d('prompt'))),
        line(
          assistant(today(), d('messageid'), {
            content: [
              { type: 'thinking', thinking: d('thinking') },
              { type: 'text', text: d('answer') },
              { ...toolUse('Bash', { command: d('command'), description: d('description') }), id: d('tool1') },
              { ...toolUse('Read', { file_path: `/etc/${d('file')}` }), id: d('tool2') },
              { ...toolUse('Skill', { skill: 'alpha', args: d('args') }), id: d('tool3') },
              { ...toolUse('Agent', { subagent_type: 'coder', prompt: d('agentprompt'), description: d('agentdesc') }), id: d('tool4') },
            ],
          }),
        ),
        line(user(today(), [{ type: 'tool_result', tool_use_id: d('tool1'), content: d('result') }])),
        line({ type: 'system', content: d('system'), timestamp: new Date().toISOString() }),
        { type: 'summary', summary: d('compaction') },
        { type: 'ai-title', aiTitle: 'Allowed title' },
      ),
    )
    await home.put(`.claude/projects/-enc/s1/subagents/agent-${d('agentfile')}.jsonl`, jsonl(line(assistant(today(), d('submsg')))))
    await home.put(
      `.claude/projects/-enc/s1/subagents/agent-${d('agentfile')}.meta.json`,
      JSON.stringify({ agentType: 'coder', description: d('metadesc'), toolUseId: d('tool4') }),
    )
    await home.put('vault/Proyectos/claude-harness/Informes/r.md', `---\nsesion: s1\n---\n${d('report')}\n`)
    await home.put('.claude/skills/alpha/SKILL.md', `---\nname: alpha\ndescription: ${d('skilldesc')}\n---\n${d('skillbody')}\n`)
    await home.put('.claude/agents/coder.md', `---\nname: coder\ndescription: ${d('agentfiledesc')}\nskills: alpha\n---\n${d('agentbody')}\n`)

    const server = await capture()
    const { code, output } = await syncCli(server.url).exit
    expect(code, output).toBe(0)
    const sent = server.bodies.join('')
    expect(sent).toContain('Allowed title')
    expect(sent.match(new RegExp(`${SECRET}[\\w-]*`, 'g'))).toBeNull()
    expect(sent).not.toContain(home.home)
    expect(sent).not.toContain('/home/')
    expect(sent).not.toContain('jsonl')
    expect(output).not.toContain(TOKEN)
  })
})

describe('totals after sync', () => {
  it('match the local panel on every screen, period and filter, also after changes', async () => {
    await home.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\n---\n')
    await home.put('.claude/agents/coder.md', '---\nname: coder\nskills: alpha\n---\n')
    await home.put('.local/share/harness-dashboard/quota.jsonl', `{"at":${Math.floor(Date.now() / 1000)},"fiveHour":{"usedPercentage":12,"resetsAt":${Math.floor(Date.now() / 1000) + 999}}}\n`)
    const cost = {
      type: 'cost-state',
      totalCostUSD: 5,
      modelUsage: { 'claude-sonnet-5-6': { inputTokens: 900_000, outputTokens: 100, costUSD: 5 } },
    }
    await session('one', { extra: [cost] })
    await session('two', { day: daysAgo(20), project: 'other' })
    await session('old', { day: daysAgo(80) })
    for (let i = 1; i <= 11; i++) {
      await home.put(
        `.claude/projects/demo/one/subagents/agent-${i}.jsonl`,
        jsonl(assistant(today(), `msg_sub${i}`, { usage: { output_tokens: i }, content: [{ ...toolUse('Skill', { skill: 'alpha' }), id: `toolu_${i}` }] })),
      )
    }
    const config = home.config()
    const cloudPort = await cloud(true)
    const localPort = await listen(createServer(createApp({ store: fileStore(config.dataDir), vaultDir: null, mandatorySkills: ['alpha'] })))
    const target = await loadSyncTarget(envFor(`http://127.0.0.1:${cloudPort}`))

    const round = (o: object) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v)))
    const compare = async () => {
      await collect(config)
      expect((await sync(config, target)).rejected).toBe(0)
      const routes = ['meta', 'quota', 'sessions/one', 'sessions/two']
      for (const period of ['7d', '30d', 'all', '']) {
        for (const filter of ['', '&includeTests=1', '&project=other']) {
          for (const r of ['overview', 'agents', 'skills', 'sessions']) routes.push(`${r}?period=${period}${filter}`)
        }
      }
      for (const route of routes) {
        const here = await get(localPort, `/api/${route}`)
        const there = await get(cloudPort, `/api/${route}`)
        expect(there.status, route).toBe(here.status)
        const { syncedAt, ...remote } = there.body
        expect(syncedAt, route).toBeTruthy()
        expect(here.body, route).not.toHaveProperty('syncedAt')
        // Not data of the logs: when each side collected, and the vault.
        const { collectedAt: _a, vaultAvailable: _b, ...expected } = here.body
        const { collectedAt: _c, vaultAvailable: _d, ...actual } = remote
        // The order of the sums changes the last bits of a float.
        expect(round(actual), route).toEqual(round(expected))
      }
    }
    await compare()
    await session('one', { title: 'Renamed', extra: [cost, assistant(today(), 'msg_more')] })
    await session('three')
    await compare()
  }, 30_000)
})

describe('sync runs', () => {
  it('sends no request at all when nothing changed', async () => {
    await session('s1')
    const server = await capture()
    expect((await syncCli(server.url).exit).code).toBe(0)
    const before = server.bodies.length
    const again = await syncCli(server.url).exit
    expect(again).toMatchObject({ code: 0 })
    expect(again.output).toContain('Nada nuevo')
    expect(server.bodies.length).toBe(before)
  })

  it('keeps what a half failed delivery did not send', async () => {
    for (let i = 0; i < 130; i++) await session(`s${String(i).padStart(3, '0')}`)
    await collect(home.config())
    let calls = 0
    const accepted: string[] = []
    let broken = true
    const server = await capture((body, res) => {
      const ok = !broken || ++calls === 1
      if (ok) accepted.push(body)
      if (ok) accept(res)
      else res.writeHead(500).end()
    })
    const target = await loadSyncTarget(envFor(server.url))
    await expect(sync(home.config(), target, { retryDelays: [1] })).rejects.toThrow()
    const first = ids(accepted)
    expect(first.length).toBeGreaterThan(0)
    expect(first.length).toBeLessThan(130)
    broken = false
    accepted.length = 0
    await sync(home.config(), target)
    expect([...first, ...ids(accepted)].sort()).toEqual(Array.from({ length: 130 }, (_, i) => `s${String(i).padStart(3, '0')}`))
  }, 60_000)

  const notAccepted: [string, number, string][] = [
    ['an empty body', 200, ''],
    ['a login page', 200, '<!doctype html><title>Sign in</title>'],
    ['plain text', 200, 'ok'],
    ['an empty object', 200, '{}'],
    ['ok false', 200, '{"ok":false}'],
    ['ok as a string', 200, '{"ok":"true"}'],
    ['null', 200, 'null'],
    ['cut JSON', 200, '{"ok":true'],
    ['no content', 204, ''],
  ]

  it.each(notAccepted)('does not count a delivery answered with %s, and sends it again', async (_name, status, reply) => {
    await session('s1')
    await collect(home.config())
    let good = false
    const server = await capture((_b, res) => {
      if (good) accept(res)
      else res.writeHead(status).end(reply)
    })
    const target = await loadSyncTarget(envFor(server.url))
    await expect(sync(home.config(), target, { retryDelays: [] })).rejects.toThrow()
    good = true
    server.bodies.length = 0
    expect(await sync(home.config(), target)).toMatchObject({ sessions: 1 })
    expect(ids(server.bodies)).toEqual(['s1'])
  })

  it('exits with an error, not success, when the reply is not the expected one', async () => {
    await session('s1')
    const server = await capture((_b, res) => void res.end())
    const r = await syncCli(server.url).exit
    expect(r.code, r.output).toBe(1)
    expect(r.output).not.toContain(TOKEN)
  }, 30_000)

  it('resends after a lost connection or a timeout', async () => {
    await session('s1')
    await collect(home.config())
    let mode: 'drop' | 'hang' | 'ok' = 'drop'
    const server = await capture((_b, res, req) => {
      if (mode === 'drop') req.socket.destroy()
      else if (mode === 'ok') accept(res)
    })
    const target = await loadSyncTarget(envFor(server.url))
    await expect(sync(home.config(), target, { retryDelays: [1] })).rejects.toThrow()
    mode = 'hang'
    await expect(sync(home.config(), target, { retryDelays: [], timeoutMs: 200 })).rejects.toThrow()
    mode = 'ok'
    expect(await sync(home.config(), target)).toMatchObject({ sessions: 1 })
  })

  it('does not run two syncs at once, and recovers the lock of a killed one', async () => {
    await session('s1')
    let hang = true
    let arrived!: () => void
    const first = new Promise<void>((done) => (arrived = done))
    const server = await capture((_b, res) => {
      arrived()
      if (!hang) accept(res)
    })
    const running = syncCli(server.url)
    await first
    const second = await syncCli(server.url).exit
    expect(second.code, second.output).toBe(1)
    expect(server.bodies).toHaveLength(1)

    running.child.kill('SIGKILL')
    await running.exit
    hang = false
    const third = await syncCli(server.url).exit
    expect(third.code, third.output).toBe(0)
    expect(ids(server.bodies.slice(1))).toEqual(['s1'])
  }, 30_000)

  it('runs concurrent collects one after another', async () => {
    for (let i = 0; i < 40; i++) await session(`s${i}`)
    const runs = [1, 2, 3, 4].map(() => run('packages/collector/src/cli.ts', { PATH: process.env.PATH, HOME: home.home }))
    for (const r of await Promise.all(runs.map((r) => r.exit))) {
      expect(r.code, r.output).toBe(0)
      expect(r.output).toContain('Sesiones: 40.')
    }
  }, 30_000)
})

describe('client settings', () => {
  it('refuses any remote address that is not https', async () => {
    for (const url of ['http://panel.example.com', 'http://192.168.1.10', 'http://0.0.0.0', 'HTTP://panel.example.com', 'http://localhost.example.com', 'http://127.0.0.1@panel.example.com', 'ws://panel.example.com', '//panel.example.com']) {
      await expect(loadSyncTarget(envFor(url)), url).rejects.toThrow()
    }
    const cli = await syncCli('http://panel.example.com').exit
    expect(cli.code).toBe(1)
    expect(cli.output).toContain('HARNESS_DASHBOARD_SYNC_URL')
  })

  it('refuses a token file others can read or write, also through a link', async () => {
    const file = await home.put('token', TOKEN)
    const link = join(home.home, 'link')
    await symlink(file, link)
    const load = (path: string) =>
      loadSyncTarget(envFor('https://panel.example.com', { HARNESS_DASHBOARD_INGEST_TOKEN: undefined, HARNESS_DASHBOARD_INGEST_TOKEN_FILE: path }))
    for (const mode of [0o644, 0o640, 0o604, 0o660, 0o606, 0o620, 0o602, 0o777]) {
      await chmod(file, mode)
      await expect(load(file), mode.toString(8)).rejects.toThrow('600')
      await expect(load(link), mode.toString(8)).rejects.toThrow('600')
    }
    for (const mode of [0o600, 0o400]) {
      await chmod(file, mode)
      expect((await load(file)).token).toBe(TOKEN)
    }
  })
})

describe('local mode', () => {
  // Records every outgoing connection of the process.
  async function spy() {
    const log = join(home.home, 'connections.log')
    await writeFile(log, '')
    const preload = await home.put(
      'spy.mjs',
      `import net from 'node:net'
import { appendFileSync } from 'node:fs'
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  appendFileSync(${JSON.stringify(log)}, 'connect\\n')
  return connect.apply(this, args)
}
`,
    )
    return { nodeArgs: ['--import', preload], connections: async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).length }
  }

  it('collects without connecting anywhere, even with sync settings present', async () => {
    await session('s1')
    const server = await capture()
    const { nodeArgs, connections } = await spy()
    const r = await run('packages/collector/src/cli.ts', envFor(server.url), [], nodeArgs).exit
    expect(r.code, r.output).toBe(0)
    expect(await connections()).toBe(0)
    // The spy does see the connections of a sync.
    expect((await run('packages/collector/src/sync-cli.ts', envFor(server.url), [], nodeArgs).exit).code).toBe(0)
    expect(await connections()).toBeGreaterThan(0)
  })

  it('serves the panel with no new variables, on loopback, without outgoing connections', async () => {
    await session('s1')
    const server = await capture()
    const { nodeArgs, connections } = await spy()
    const free = createServer()
    const port = await listen(free)
    await new Promise((done) => free.close(done))
    const app = run('apps/api/src/start.ts', envFor(server.url, { HARNESS_DASHBOARD_PORT: String(port), HARNESS_DASHBOARD_NO_OPEN: '1' }), [], nodeArgs)
    await expect.poll(app.text, { timeout: 10_000 }).toContain(`http://127.0.0.1:${port}`)
    for (const route of ['meta', 'quota', 'overview', 'agents', 'skills', 'sessions', 'sessions/s1']) {
      const r = await get(port, `/api/${route}`)
      expect(r.status, route).toBe(200)
      expect(r.body).not.toHaveProperty('syncedAt')
    }
    expect((await post(port, { sessions: [summary('z')] })).status).toBe(404)
    expect(await connections()).toBe(0)
    expect(server.bodies).toEqual([])
    const listening = execFileSync('lsof', ['-nP', '-a', '-p', String(app.child.pid), '-iTCP', '-sTCP:LISTEN', '-Fn']).toString()
    expect(listening.split('\n').filter((l) => l.startsWith('n'))).toEqual([`n127.0.0.1:${port}`])
  }, 20_000)

  it('does not fall back to the open local panel when the database is unreachable', async () => {
    const free = createServer()
    const port = await listen(free)
    await new Promise((done) => free.close(done))
    const env = envFor('', {
      HARNESS_DASHBOARD_DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
      HARNESS_DASHBOARD_PORT: String(port),
    })
    const r = await run('apps/api/src/start.ts', env).exit
    expect(r.code, r.output).toBe(1)
    // It failed because of the database, not for a missing setting.
    expect(r.output).toContain('ECONNREFUSED')
    expect(r.output).not.toContain(`http://127.0.0.1:${port}`)
  }, 20_000)
})
