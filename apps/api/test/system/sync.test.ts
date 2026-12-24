// The real sync command against a fake cloud. Everything here is invented.
import { chmod, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collect, loadSyncTarget, sync } from '@harness-dashboard/collector'
import { assistant, jsonl, tempHome, toolUse, user } from '../../../../packages/collector/test/fixtures'
import { closeServers, TOKEN } from '../support/app'
import { accept, capture, envFor as env, today, writeSession } from '../support/collector'
import { killChildren, run } from '../support/process'

const SECRET = 'QA-SECRET'

let home: Awaited<ReturnType<typeof tempHome>>

beforeEach(async () => (home = await tempHome()))
afterEach(async () => {
  await killChildren()
  closeServers()
  await home.cleanup()
})

const session = (id: string) => writeSession(home, id)
const envFor = (url: string, more: object = {}) => env(home, url, more)
const syncCli = (url: string, more: object = {}) => run('packages/collector/src/sync-cli.ts', envFor(url, more))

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
