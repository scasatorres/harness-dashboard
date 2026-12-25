import { chmod, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INGEST_LIMITS } from '@harness-dashboard/shared'
import { toCloudSummary } from '../src/cloud-summary'
import { collect } from '../src/collect'
import { loadSyncTarget, sync, type SyncTarget } from '../src/sync'
import { readSummaries } from '../src/storage'
import { DECOY, assistant, jsonl, tempHome, toolUse, user } from './fixtures'

const TOKEN = 'invented-token-'.repeat(4)

let home: Awaited<ReturnType<typeof tempHome>>
let server: Server
let target: SyncTarget
let bodies: string[]
let answer: (body: string) => number
let reply: string

beforeEach(async () => {
  home = await tempHome()
  bodies = []
  answer = () => 200
  reply = '{"ok":true}'
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      bodies.push(body)
      res.writeHead(answer(body)).end(reply)
    })
  }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  target = await loadSyncTarget({
    HARNESS_DASHBOARD_SYNC_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
  })
})

afterEach(async () => {
  server.close()
  await home.cleanup()
})

async function session(id: string, title = 'Título inventado') {
  const dir = `.claude/projects/demo`
  await home.put(
    `${dir}/${id}.jsonl`,
    jsonl(
      user('2026-03-10', `${DECOY}-mensaje`),
      assistant('2026-03-10', `msg_${DECOY}-${id}`, {
        content: [{ type: 'text', text: `${DECOY}-respuesta` }, { ...toolUse('Skill', { skill: 'alpha', args: DECOY }), id: `toolu_${DECOY}${id}` }],
      }),
      { type: 'ai-title', aiTitle: title },
    ),
  )
  await home.put(
    `${dir}/${id}/subagents/agent-${DECOY}.jsonl`,
    jsonl(assistant('2026-03-10', `msg_sub-${DECOY}-${id}`)),
  )
}

const collectAll = () => collect(home.config())
const run = (options = {}) => sync(home.config(), target, { retryDelays: [1, 1], ...options })
const sent = () => bodies.map((b) => JSON.parse(b))

describe('cloud projection', () => {
  it('sends no messages, paths, log names or internal ids', async () => {
    await session('s1')
    await home.put('vault/Proyectos/claude-harness/Informes/a.md', `sesion: s1\n${DECOY}-informe\n`)
    await collectAll()
    const [stored] = await readSummaries(home.config().dataDir)
    expect(JSON.stringify(stored)).toContain(DECOY) // The decoys are in the local summary...
    await run()
    const all = bodies.join('')
    expect(all).not.toContain(DECOY) // ...and none leaves.
    expect(all).not.toContain(home.home)
    expect(all).not.toMatch(/messageIds|invocationIds|mtimeMs|jsonl|subagents/)
    expect(Object.keys(sent()[0].sessions[0].parts)).toEqual(['main', 'sub-1'])
    expect(sent()[0].sessions[0]).toMatchObject({ id: 's1', project: 'demo', parts: { main: { aiTitle: 'Título inventado' } } })
  })

  it('drops fields it does not know', async () => {
    await session('s1')
    await collectAll()
    const [stored] = await readSummaries(home.config().dataDir)
    const extra = structuredClone(stored!) as any
    extra.note = DECOY
    extra.parts.main.note = DECOY
    extra.parts.main.usage[0].note = DECOY
    extra.parts.main.skills[0].note = DECOY
    extra.parts.main.aiTitle = 'x'.repeat(INGEST_LIMITS.title - 1) + '\u{1F600}'
    const cloud = toCloudSummary(extra)
    expect(JSON.stringify(cloud)).not.toContain(DECOY)
    expect(cloud.parts.main!.aiTitle!.isWellFormed()).toBe(true)
  })
})

describe('sync', () => {
  it('sends only what changed, and nothing when nothing did', async () => {
    await session('s1')
    await session('s2')
    await home.put('.local/share/harness-dashboard/quota.jsonl', '{"at":1,"fiveHour":{"usedPercentage":5,"resetsAt":9}}\n')
    await collectAll()
    expect(await run()).toMatchObject({ sessions: 2, quota: 1, rejected: 0 })

    bodies = []
    expect(await run()).toMatchObject({ sessions: 0, quota: 0, catalog: false })
    expect(bodies).toEqual([])

    await session('s2', 'Otro título')
    await collectAll()
    await home.put(
      '.local/share/harness-dashboard/quota.jsonl',
      '{"at":1,"fiveHour":{"usedPercentage":5,"resetsAt":9}}\n{"at":2,"sevenDay":{"usedPercentage":6,"resetsAt":9}}\n',
    )
    expect(await run()).toMatchObject({ sessions: 1, quota: 1 })
    expect(sent()).toEqual([expect.objectContaining({ quota: [{ at: 2, sevenDay: { usedPercentage: 6, resetsAt: 9 } }] })])
    expect(sent()[0].sessions.map((s: any) => s.id)).toEqual(['s2'])
  })

  it('sends the installed catalog', async () => {
    await home.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\n---\n')
    await collectAll()
    expect(await run()).toMatchObject({ catalog: true })
    expect(sent()[0]).toEqual({ catalog: { skills: ['alpha'], preloadedBy: {} } })
  })

  it('sends everything again when asked or for another server', async () => {
    await session('s1')
    await collectAll()
    await run()
    expect(await run({ all: true })).toMatchObject({ sessions: 1 })
    target = { ...target, endpoint: target.endpoint + '?other' }
    expect(await run()).toMatchObject({ sessions: 1 })
  })

  it('still sends everything next time if a full resend fails', async () => {
    await session('s1')
    await collectAll()
    await run()
    answer = () => 503
    await expect(run({ all: true })).rejects.toThrow('No se ha podido enviar')
    answer = () => 200
    expect(await run()).toMatchObject({ sessions: 1 })
  })

  it('updates a sent session that has no activity left, also in a full resend', async () => {
    await session('s1')
    await collectAll()
    await run()
    const { dataDir } = home.config()
    const [stored] = await readSummaries(dataDir)
    await writeFile(join(dataDir, 'sessions', 's1.json'), JSON.stringify({ ...stored, parts: {} }))
    bodies = []
    expect(await run()).toMatchObject({ sessions: 1 })
    expect(sent()[0].sessions[0]).toMatchObject({ id: 's1', parts: {} })
    expect(await run()).toMatchObject({ sessions: 0 })
    expect(await run({ all: true })).toMatchObject({ sessions: 1 })
  })

  it('takes a delivery as accepted only when the server says ok', async () => {
    await session('s1')
    await collectAll()
    for (const other of ['', '<!doctype html>', '{"ok":false}', 'null']) {
      reply = other
      await expect(run(), other).rejects.toThrow('sin confirmación')
    }
    reply = '{"ok":true}'
    expect(await run()).toMatchObject({ sessions: 1 })
  })

  it('sends a catalog with skills named like object properties', async () => {
    const names = ['__proto__', 'constructor', 'prototype']
    for (const name of names) await home.put(`.claude/skills/${name}/SKILL.md`, '---\n---\n')
    await home.put('.claude/agents/coder.md', `---\nskills: ${names.join(', ')}\n---\n`)
    await collectAll()
    expect(await run()).toMatchObject({ catalog: true, rejected: 0 })
    expect(sent()[0].catalog.preloadedBy).toEqual({ constructor: ['coder'], prototype: ['coder'] })
  })

  it('retries a failing server and loses nothing without network', async () => {
    await session('s1')
    await collectAll()
    let calls = 0
    answer = () => (++calls < 3 ? 503 : 200)
    expect(await run()).toMatchObject({ sessions: 1 })
    expect(calls).toBe(3)

    await session('s2')
    await collectAll()
    const offline = { ...target, endpoint: 'http://127.0.0.1:1/api/ingest' }
    await expect(sync(home.config(), offline, { retryDelays: [1] })).rejects.toThrow('No se ha podido enviar')
    expect(await run()).toMatchObject({ sessions: expect.any(Number) })
    expect(sent().at(-1).sessions.map((s: any) => s.id)).toContain('s2')
  })

  it('keeps what the firewall turns away with a 429 for the next run', async () => {
    // One reading more than fits in a request, so there are two.
    const readings = Array.from({ length: INGEST_LIMITS.quota + 1 }, (_, i) =>
      JSON.stringify({ at: i + 1, fiveHour: { usedPercentage: 5, resetsAt: 9 } }),
    )
    await home.put('.local/share/harness-dashboard/quota.jsonl', `${readings.join('\n')}\n`)
    await collectAll()
    // The first request gets through; the limit answers the rest, without JSON.
    answer = () => {
      if (bodies.length === 1) return 200
      reply = '<!doctype html><title>Too Many Requests</title>'
      return 429
    }
    await expect(run()).rejects.toThrow('respuesta 429')
    expect(bodies).toHaveLength(4) // The delivered one, then three tries of the other.

    bodies = []
    answer = () => 200
    reply = '{"ok":true}'
    expect(await run()).toMatchObject({ quota: 1, rejected: 0 })
    expect(sent()).toEqual([{ quota: [{ at: INGEST_LIMITS.quota + 1, fiveHour: { usedPercentage: 5, resetsAt: 9 } }] }])
  })

  it('does not retry a rejected token, nor follow redirects', async () => {
    await session('s1')
    await collectAll()
    answer = () => 401
    await expect(run()).rejects.toThrow('token')
    expect(bodies).toHaveLength(1)
    answer = () => 307
    await expect(run()).rejects.toThrow('307')
  })

  it('isolates an item the server does not accept', async () => {
    for (const id of ['s1', 'bad', 's3']) await session(id)
    await collectAll()
    answer = (body) => (body.includes('"id":"bad"') ? 400 : 200)
    expect(await run()).toMatchObject({ sessions: 2, rejected: 1 })
    expect(await run()).toMatchObject({ sessions: 0, rejected: 1 })
  })

  it('does not run twice at once', async () => {
    await session('s1')
    await collectAll()
    const results = await Promise.allSettled([run(), run()])
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    expect(bodies).toHaveLength(1)
  })

  it('keeps no token in its state', async () => {
    await session('s1')
    await collectAll()
    await run()
    expect(await readFile(join(home.config().dataDir, 'sync-state.json'), 'utf8')).not.toContain(TOKEN)
  })
})

describe('sync settings', () => {
  const load = (url: string, env: object = {}) =>
    loadSyncTarget({ HOME: home.home, HARNESS_DASHBOARD_SYNC_URL: url, HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN, ...env })

  it('needs https except on this machine', async () => {
    expect((await load('https://panel.example.com')).endpoint).toBe('https://panel.example.com/api/ingest')
    expect((await load('http://localhost:8080/')).endpoint).toBe('http://localhost:8080/api/ingest')
    for (const url of ['http://panel.example.com', 'http://127.0.0.1.example.com', 'http://localhost@example.com', 'ftp://x', 'nope', 'https://a:b@example.com'])
      await expect(load(url), url).rejects.toThrow('HARNESS_DASHBOARD_SYNC_URL')
  })

  it('refuses short tokens and token files others can read', async () => {
    const url = 'https://panel.example.com'
    await expect(load(url, { HARNESS_DASHBOARD_INGEST_TOKEN: 'corto' })).rejects.toThrow('32')
    const env = { HARNESS_DASHBOARD_INGEST_TOKEN: '' }
    await expect(load(url, env)).rejects.toThrow('Falta el token')
    const file = await home.put('.config/harness-dashboard/ingest-token', `${TOKEN}\n`)
    await chmod(file, 0o644)
    await expect(load(url, env)).rejects.toThrow('chmod 600')
    await chmod(file, 0o600)
    expect((await load(url, env)).token).toBe(TOKEN)
    await rm(file)
    await writeFile(file, 'corto', { mode: 0o600 })
    await expect(load(url, env)).rejects.toThrow('32')
  })
})
