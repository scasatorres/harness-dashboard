import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SessionSummary } from '@harness-dashboard/shared'
import { createApp } from '../src/http/app'
import { fileStore } from '../src/data/file-store'

let root: string
let server: Server
let port: number

const summary = (id: string, isTest: boolean): SessionSummary => ({
  schemaVersion: 3,
  id,
  project: isTest ? 'Pruebas' : 'demo',
  projectFromGit: false,
  isTest,
  parts: {
    main: {
      size: 1,
      mtimeMs: 1,
      agent: 'main',
      firstAt: new Date().toISOString(),
      lastAt: new Date().toISOString(),
      usage: [
        {
          day: new Date().toLocaleDateString('sv'),
          model: 'claude-sonnet-5-6',
          longPrompt: false,
          usOnly: false,
          fast: false,
          webSearches: 0,
          input: 1_000_000,
          cacheWrite5m: 0,
          cacheWrite1h: 0,
          cacheRead: 0,
          output: 0,
        },
      ],
      skills: [],
      messageIds: [],
      invocationIds: [],
      skippedLines: 0,
      aiTitle: 'Invented title',
      customTitle: null,
      prs: [],
      costState: null,
      foreignMessages: false,
    },
  },
})

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'hd-api-'))
  await mkdir(join(root, 'data/sessions'), { recursive: true })
  await writeFile(join(root, 'data/sessions/real.json'), JSON.stringify(summary('real', false)))
  await writeFile(join(root, 'data/sessions/t.json'), JSON.stringify(summary('t', true)))
  await writeFile(join(root, 'data/sessions/damaged.json'), '{nope')
  const reports = join(root, 'vault/Proyectos/claude-harness/Informes/2026-03-10')
  await mkdir(reports, { recursive: true })
  await writeFile(join(reports, 'a.md'), '---\nsesion: real\n---\n# Informe\n')
  await writeFile(join(reports, 'b.md'), '# Otro\n- Sesión: `other`\n')
  const app = createApp({ store: fileStore(join(root, 'data')), vaultDir: join(root, 'vault'), mandatorySkills: [] })
  server = app.listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  server.close()
  await rm(root, { recursive: true, force: true })
})

function get(path: string, host = `127.0.0.1:${port}`) {
  return new Promise<{ status: number; body: any; headers: Record<string, unknown> }>((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let text = ''
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text), headers: res.headers }))
    })
      .on('error', reject)
      .end()
  })
}

describe('api', () => {
  it('rejects a foreign Host header and sends no CORS headers', async () => {
    expect((await get('/api/meta', 'evil.example')).status).toBe(403)
    const ok = await get('/api/meta', `localhost:${port}`)
    expect(ok.status).toBe(200)
    expect(ok.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('hides test sessions and says how much they spend', async () => {
    const { body } = await get('/api/overview')
    expect(body.total.costUsd).toBeCloseTo(2)
    expect(body.tests).toMatchObject({ included: false, sessions: 1, sharePercentage: 50 })
    expect(body.daily).toHaveLength(7)
    expect((await get('/api/overview?includeTests=1')).body.total.costUsd).toBeCloseTo(4)
    expect((await get('/api/meta')).body.projects).toEqual(['demo'])
  })

  it('dates the history from real sessions only', async () => {
    const old = summary('old-test', true)
    old.parts.main!.usage[0]!.day = '2020-01-01'
    const file = join(root, 'data/sessions/old-test.json')
    await writeFile(file, JSON.stringify(old))
    const { body } = await get('/api/meta')
    await rm(file)
    expect(body.firstDay).toBe(new Date().toLocaleDateString('sv'))
    expect(body.daysOfData).toBe(1)
  })

  it('serves a session with its report only', async () => {
    const { body } = await get('/api/sessions/real')
    expect(body).toMatchObject({ title: 'Invented title', vaultAvailable: true })
    expect(body.reports).toEqual([
      { file: 'Proyectos/claude-harness/Informes/2026-03-10/a.md', markdown: '# Informe' },
    ])
    expect((await get('/api/sessions/..%2F..%2Fx')).status).toBe(404)
  })

  it('explains missing data instead of failing', async () => {
    expect((await get('/api/quota')).body.fiveHour).toEqual({ status: 'none' })
    expect((await get('/api/skills')).body.chosen).toEqual([])
    expect((await get('/api/nothing')).status).toBe(404)
  })
})
