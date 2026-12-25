// Acceptance of the unlogged pull requests notice and of the defect log in the cloud
// copy: from invented logs and an invented note, through the real client, to PGlite.
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { collect } from '@harness-dashboard/collector'
import { assistant, jsonl, tempHome, user } from '../../../../packages/collector/test/fixtures'
import type { Database } from '../../src/data/db'
import { fileStore } from '../../src/data/file-store'
import { createApp } from '../../src/http/app'
import { auth, closeServers, get, listen, post, serveCloud } from '../support/app'
import { emptyTables, testDatabase } from '../support/cloud-fixtures'
import { envFor } from '../support/collector'
import { killChildren, run } from '../support/process'

// Everything here is invented.
const NOTE = 'vault/Aprendizajes/Agentes/Defectos.md'
const HOUR = 3_600_000

let db: Database
let home: Awaited<ReturnType<typeof tempHome>>
let local: number
let cloud: number
let cloudUrl: string

beforeAll(async () => (db = await testDatabase()), 60_000)
afterAll(async () => db.end())
beforeEach(async () => {
  home = await tempHome()
  await emptyTables(db)
  const config = home.config()
  local = (await listen(createServer(createApp({ store: fileStore(config.dataDir), vaultDir: config.vaultDir, mandatorySkills: [] })))).port
  ;({ port: cloud, url: cloudUrl } = await serveCloud(db, true))
})
afterEach(async () => {
  await killChildren()
  closeServers()
  await home.cleanup()
})

const url = (project: string, n: number) => `https://github.com/ejemplo/${project}/pull/${n}`
const day = (ago: number) => new Date(Date.now() - ago * 24 * HOUR).toLocaleDateString('sv')

interface Spec {
  project?: string
  /** Pull request numbers the session links. */
  prs?: number[]
  agent?: string | null
  /** Hours since the last activity of the main session and of the subagent. */
  main?: number
  sub?: number
  cwd?: string
}

async function session(id: string, { project = 'demo', prs = [], agent = 'coder', main = 72, sub = 72, cwd = `/home/nobody/${project}` }: Spec = {}) {
  const at = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()
  const dir = `.claude/projects/${project}/${id}`
  await home.put(
    `${dir}.jsonl`,
    jsonl(
      user(day(0), 'hola', { timestamp: at(Math.max(main, sub) + 1), cwd }),
      { ...assistant(day(0), `msg_${id}`), timestamp: at(main), cwd },
      ...prs.map((n) => ({ type: 'pr-link', timestamp: at(main), prNumber: n, prUrl: url(project, n), prRepository: `ejemplo/${project}` })),
    ),
  )
  if (!agent) return
  await home.put(`${dir}/subagents/agent-1.jsonl`, jsonl({ ...assistant(day(0), `msg_${id}_sub`), timestamp: at(sub), cwd }))
  await home.put(`${dir}/subagents/agent-1.meta.json`, JSON.stringify({ agentType: agent }))
}

const HEAD = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|'
const line = (ago: number, project: string, n: number, coder = '0/1/0', qa = '—', link = url(project, n)) =>
  `| ${day(ago)} | ${project} | ${link} | ${coder} | ${qa} | anotada |`
const note = (...lines: string[]) => home.put(NOTE, [HEAD, ...lines, ''].join('\n'))

/** One run of `npm run sync`: collects and sends. Every variable it reads is set here. */
async function send(...args: string[]) {
  const config = home.config()
  const env = envFor(home, cloudUrl, {
    HARNESS_DASHBOARD_CLAUDE_DIR: config.claudeDir,
    HARNESS_DASHBOARD_DATA_DIR: config.dataDir,
    HARNESS_DASHBOARD_VAULT_DIR: home.vault,
    HARNESS_DASHBOARD_DIGEST: 'off',
  })
  const { code, output } = await run('packages/collector/src/sync-cli.ts', env, args).exit
  expect(code, output).toBe(0)
  return output
}

const defects = async (port: number, query = 'period=all') => {
  const { status, body } = await get(port, `/api/defects?${query}`)
  expect(status).toBe(200)
  return body
}
const unlogged = async (query = 'period=all', port = local): Promise<number[]> =>
  (await defects(port, query)).unlogged.map((p: { number: number }) => p.number).sort((a: number, b: number) => a - b)

/** The local panel and the cloud copy answer the same, whatever the filters. */
async function expectSame() {
  for (const period of ['7d', '30d', 'all']) {
    for (const filter of ['', '&includeTests=1', '&project=demo', '&project=otro', '&project=nadie']) {
      const query = `period=${period}${filter}`
      const { syncedAt: _, ...there } = await defects(cloud, query)
      const { syncedAt: __, ...here } = await defects(local, query)
      expect(there, query).toEqual(here)
    }
  }
}

describe('criterion 1: the unlogged notice', () => {
  it('lists a coder pull request without a row until it is noted, even with a dash', async () => {
    await note(line(5, 'demo', 100))
    await session('a', { prs: [1] })
    await session('b', { prs: [2] })
    await session('no-coder', { prs: [3], agent: 'qa' })
    await session('alone', { prs: [4], agent: null })
    await collect(home.config())
    expect(await unlogged()).toEqual([1, 2])

    await note(line(5, 'demo', 100), line(3, 'demo', 1, '—', '—'), line(3, 'demo', 2, '1/0/0'))
    await collect(home.config())
    expect(await unlogged()).toEqual([])
  })

  it('lists once a pull request that several sessions link, newest first', async () => {
    await note(line(5, 'demo', 100))
    await session('old', { prs: [1], main: 24 * 9, sub: 24 * 9 })
    await session('again', { prs: [1], main: 24 * 8, sub: 24 * 8 })
    await session('new', { prs: [2], main: 30, sub: 30 })
    await collect(home.config())
    expect((await defects(local)).unlogged.map((p: { number: number }) => p.number)).toEqual([2, 1])
  })

  it('leaves out test sessions, also when tests are included', async () => {
    await note(line(5, 'demo', 100))
    await session('real', { prs: [1] })
    await session('scratch', { prs: [2], cwd: '/private/tmp/scratch' })
    await collect(home.config())
    expect(await unlogged()).toEqual([1])
    expect(await unlogged('period=all&includeTests=1')).toEqual([1])
  })

  it('leaves out sessions with activity in the last 24 hours, in the session or in coder', async () => {
    await note(line(5, 'demo', 100))
    await session('quiet', { prs: [1], main: 25, sub: 25 })
    await session('recent', { prs: [2], main: 23, sub: 23 })
    await session('main-recent', { prs: [3], main: 1, sub: 120 })
    await session('sub-recent', { prs: [4], main: 120, sub: 1 })
    await collect(home.config())
    expect(await unlogged()).toEqual([1])
  })

  it('follows the project filter and not the period', async () => {
    await note(line(5, 'demo', 100))
    await session('here', { prs: [1], main: 24 * 90, sub: 24 * 90 })
    await session('there', { project: 'otro', prs: [2] })
    await collect(home.config())
    for (const period of ['7d', '30d', 'all']) {
      expect(await unlogged(`period=${period}`), period).toEqual([1, 2])
      expect(await unlogged(`period=${period}&project=demo`), period).toEqual([1])
      expect(await unlogged(`period=${period}&project=otro`), period).toEqual([2])
    }
  })
})

describe('criterion 2: an unlogged pull request never counts as clean', () => {
  it('is not a point, nor part of an average, nor a row of the table', async () => {
    await note(...Array.from({ length: 10 }, (_, i) => line(20 - i, 'demo', i + 1, '1/0/0', '1/0/0')))
    await session('unlogged', { prs: [50] })
    await collect(home.config())
    const body = await defects(local)
    expect(body.unlogged.map((p: { number: number }) => p.number)).toEqual([50])
    expect(body.rows).toHaveLength(10)
    expect(JSON.stringify([body.rows, body.agents])).not.toContain(url('demo', 50))
    await send()
    await expectSame()
  })
})

describe('criterion 3: the cloud copy shows the figures of the local panel', () => {
  it('matches after a sync, with enough rows for averages and status, and after more changes', async () => {
    await note(
      ...Array.from({ length: 24 }, (_, i) => line(45 - i, 'demo', i + 1, i < 14 ? '2/1/3' : '0/0/1', i % 2 ? '0/1/0' : '—')),
      line(2, 'otro', 1, '—', '—'),
      line(1, 'demo', 90, '1/1/1', '0/0/0').replace('anotada', 'reconstruida'),
      '| ayer | rota | no-es-un-enlace | tres | — | anotada |',
    )
    await session('a', { prs: [200] })
    await session('b', { project: 'otro', prs: [201] })
    await session('scratch', { prs: [202], cwd: '/private/tmp/scratch' })
    await session('recent', { prs: [203], main: 1, sub: 1 })
    await send()
    expect((await defects(local)).skippedRows).toBe(1)
    expect((await defects(local)).rows).toHaveLength(26)
    await expectSame()

    await note(line(3, 'demo', 200, '0/0/0'), line(2, 'demo', 1, '3/0/0'))
    await session('c', { prs: [204] })
    await send()
    await expectSame()
  }, 30_000)

  it('matches with a row whose link is not https', async () => {
    await note(line(3, 'demo', 1), line(2, 'demo', 2, '1/0/0', '—', 'http://git.example.com/demo/pull/2'))
    await session('a', { prs: [200] })
    await send()
    await expectSame()
  })

  it('matches with the variants of a hand written link', async () => {
    await note(line(3, 'demo', 1, '0/1/0', '—', `<${url('demo', 1)}>`), line(2, 'demo', 2, '0/1/0', '—', `[#2](${url('demo', 2)})`))
    await session('a', { prs: [1, 2, 3] })
    await send()
    expect(await unlogged()).toEqual([3])
    await expectSame()
  })
})

describe('criterion 4: fixing or deleting a row reaches the cloud with a send', () => {
  const seed = async () => {
    await note(line(3, 'demo', 1, '1/0/0'), line(2, 'demo', 2, '0/1/0'))
    await session('a', { prs: [1, 2] })
    await send()
    expect((await defects(cloud)).rows).toHaveLength(2)
  }

  it('fixes one row and deletes another', async () => {
    await seed()
    await note(line(3, 'demo', 1, '0/0/4'))
    await send()
    const there = await defects(cloud)
    expect(there.rows).toEqual([expect.objectContaining({ pr: url('demo', 1), coder: { blocking: 0, important: 0, minor: 4 } })])
    expect(await unlogged('period=all', cloud)).toEqual([2])
    await expectSame()
  })

  it.each(['emptied', 'deleted', 'left with only the header'])('empties the copy when the note is %s', async (how) => {
    await seed()
    if (how === 'deleted') await rm(join(home.home, NOTE))
    else if (how === 'emptied') await home.put(NOTE, '')
    else await note()
    await send()
    expect((await defects(cloud)).rows).toEqual([])
    await expectSame()
  })

  it('delivers on the next send what failed to arrive', async () => {
    await seed()
    await note(line(3, 'demo', 1, '1/0/0'))
    const failing = (await listen(createServer((_req, res) => void res.writeHead(500).end()))).url
    const good = cloudUrl
    cloudUrl = failing
    await expect(send()).rejects.toThrow()
    cloudUrl = good
    expect((await defects(cloud)).rows).toHaveLength(2)
    await send()
    expect((await defects(cloud)).rows).toHaveLength(1)
  }, 30_000)

  it.each(['emptied', 'deleted'])('empties the copy with --all when sync-state.json is lost and the note is %s', async (how) => {
    await seed()
    await rm(join(home.config().dataDir, 'sync-state.json'))
    if (how === 'deleted') await rm(join(home.home, NOTE))
    else await home.put(NOTE, '')
    await send('--all')
    expect((await defects(cloud)).rows).toEqual([])
  })
})

describe('criterion 5: the server rejects what is not the log', () => {
  const counts = { blocking: 0, important: 1, minor: 0 }
  const row = { date: '2026-03-10', project: 'demo', pr: url('demo', 1), coder: counts, qa: null, reconstructed: false }
  const body = (changes: object, top: object = {}) => ({ defects: { rows: [{ ...row, ...changes }], skippedRows: 0, ...top } })

  it.each<[string, object]>([
    ['an http link', body({ pr: 'http://example.com/pull/1' })],
    ['a javascript link', body({ pr: 'javascript:alert(1)' })],
    ['a data link', body({ pr: 'data:text/html,x' })],
    ['a link without scheme', body({ pr: '//example.com/pull/1' })],
    ['a link with https later', body({ pr: 'ftp://example.com/?u=https://example.com' })],
    ['negative blocking', body({ coder: { ...counts, blocking: -1 } })],
    ['negative important', body({ coder: { ...counts, important: -1 } })],
    ['negative minor', body({ qa: { ...counts, minor: -1 } })],
    ['negative skipped rows', body({}, { skippedRows: -1 })],
    ['a count as text', body({ coder: { ...counts, minor: '1' } })],
    ['an unknown field in a row', body({ note: 'inventado' })],
    ['an unknown field in the counts', body({ coder: { ...counts, note: 'inventado' } })],
    ['an unknown field in the log', body({}, { path: '/home/nobody' })],
    ['an unknown field beside the log', { ...body({}), extra: 1 }],
    ['a row without project', { defects: { rows: [{ ...row, project: undefined }], skippedRows: 0 } }],
    ['a log without rows', { defects: { skippedRows: 0 } }],
  ])('%s: 400 and the stored log stays', async (_name, payload) => {
    expect((await post(cloud, body({ pr: url('demo', 9) }), auth)).status).toBe(200)
    expect((await post(cloud, payload, auth)).status).toBe(400)
    expect((await defects(cloud)).rows.map((r: { pr: string }) => r.pr)).toEqual([url('demo', 9)])
  })

  it('takes the valid row the cases start from, and not without the token', async () => {
    expect((await post(cloud, body({}), { 'content-type': 'application/json' })).status).toBe(401)
    expect((await post(cloud, body({}), auth)).status).toBe(200)
  })
})
