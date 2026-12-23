import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The real start command, always with an invented HOME and nothing inherited but PATH.
const root = fileURLToPath(new URL('../../../', import.meta.url))
const started: { child: ChildProcess; home: string }[] = []

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => done(port))
    })
  })

async function start(files: Record<string, string>) {
  const home = await mkdtemp(join(tmpdir(), 'hd-start-'))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(home, path)), { recursive: true })
    await writeFile(join(home, path), content.replaceAll('$HOME', home))
  }
  const port = await freePort()
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/start.ts'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: home, HARNESS_DASHBOARD_PORT: String(port), HARNESS_DASHBOARD_NO_OPEN: '1' },
  })
  started.push({ child, home })
  let output = ''
  child.stdout.on('data', (c) => (output += c))
  child.stderr.on('data', (c) => (output += c))
  const deadline = Date.now() + 10_000
  while (!output.includes(`127.0.0.1:${port}`)) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`start failed: ${output}`)
    await new Promise((done) => setTimeout(done, 50))
  }
  const get = (path: string, host: string = `127.0.0.1:${port}`) =>
    new Promise<{ status: number; text: string; body: any }>((done, fail) => {
      request({ host: '127.0.0.1', port, path, headers: { host }, setHost: false }, (res) => {
        let text = ''
        res.on('data', (c) => (text += c))
        res.on('end', () => {
          let body: any = null
          try {
            body = JSON.parse(text)
          } catch {}
          done({ status: res.statusCode!, text, body })
        })
      })
        .on('error', fail)
        .end()
    })
  return { home, port, pid: child.pid!, get }
}

afterAll(async () => {
  for (const { child, home } of started) {
    if (child.exitCode === null) {
      const exited = new Promise((done) => child.once('exit', done))
      child.kill()
      await exited
    }
    await rm(home, { recursive: true, force: true })
  }
})

const hasLsof = !spawnSync('lsof', ['-v']).error

const routes = ['/api/meta', '/api/quota', '/api/overview', '/api/agents', '/api/skills', '/api/sessions']

describe('start with an empty HOME', () => {
  let app: Awaited<ReturnType<typeof start>>
  beforeAll(async () => {
    app = await start({})
  })

  it('answers every route with empty states and says what is missing', async () => {
    for (const route of routes) expect((await app.get(route)).status, route).toBe(200)
    const meta = (await app.get('/api/meta')).body
    expect(meta).toMatchObject({ projects: [], sessionCount: 0, firstDay: null, vaultAvailable: false, hasQuotaReadings: false })
    const quota = (await app.get('/api/quota')).body
    expect(quota.fiveHour).toEqual({ status: 'none' })
    expect(quota.sevenDay).toEqual({ status: 'none' })
    expect((await app.get('/api/sessions')).body.sessions).toEqual([])
  })

  it('writes nothing outside its data folder', async () => {
    expect((await readdir(app.home)).filter((f) => f !== '.local')).toEqual([])
  })

  // Not every system ships lsof; the test is skipped there.
  it.skipIf(!hasLsof)('listens only on 127.0.0.1', () => {
    const out = execFileSync('lsof', ['-nP', '-a', '-p', String(app.pid), '-iTCP', '-sTCP:LISTEN', '-Fn']).toString()
    expect(out.split('\n').filter((l) => l.startsWith('n'))).toEqual([`n127.0.0.1:${app.port}`])
  })

  it('rejects foreign Host headers on every path', async () => {
    const hosts = ['evil.example', `evil.example:${app.port}`, `127.0.0.1.evil.example:${app.port}`, `localhost.evil.example`, '0.0.0.0', '192.168.1.10', '']
    for (const host of hosts) {
      for (const path of [...routes, '/api/sessions/x', '/']) {
        const res = await app.get(path, host)
        expect([400, 403], `${JSON.stringify(host)} ${path} -> ${res.status}`).toContain(res.status)
      }
    }
  })
})

describe('start with damaged data and no vault', () => {
  const now = Math.floor(Date.now() / 1000)
  const reading = (at: number, five: number, fiveReset: number, seven: number, sevenReset: number) =>
    JSON.stringify({
      at,
      fiveHour: { usedPercentage: five, resetsAt: fiveReset },
      sevenDay: { usedPercentage: seven, resetsAt: sevenReset },
    })
  let app: Awaited<ReturnType<typeof start>>
  beforeAll(async () => {
    const line = JSON.stringify({
      type: 'assistant',
      timestamp: new Date().toISOString(),
      cwd: '/home/nobody/demo',
      message: { id: 'm1', model: 'claude-sonnet-5-6', content: [], usage: { input_tokens: 10, output_tokens: 1 } },
    })
    app = await start({
      '.claude/CLAUDE.md': '<!-- claude-harness:start -->\n- Vault: `$HOME/missing-vault`\n<!-- claude-harness:end -->\n',
      '.claude/projects/demo/s1.jsonl': `{broken\nnull\n\u0000\u0001\n${line}\n{"type":`,
      '.local/share/harness-dashboard/sessions/bad.json': '{nope',
      '.local/share/harness-dashboard/quota.jsonl': [
        '{broken',
        'null',
        '5',
        '{}',
        '{"at":"x","fiveHour":null}',
        // Five hour window: highest wins although an idle session wrote a lower one later.
        reading(now - 300, 40, now + 3600, 90, now - 60),
        reading(now - 200, 55, now + 3600, 90, now - 60),
        reading(now - 100, 12, now + 3600, 90, now - 60),
        // Stale line of an older window, written last.
        reading(now - 50, 99, now - 7200, 80, now - 60),
        '{"at":',
      ].join('\n'),
    })
  })

  it('starts, counts what it could read and reports skipped lines', async () => {
    for (const route of routes) expect((await app.get(route)).status, route).toBe(200)
    expect((await app.get('/api/meta')).body).toMatchObject({ sessionCount: 1, vaultAvailable: false })
    const overview = (await app.get('/api/overview')).body
    expect(overview.total.tokens.input).toBe(10)
    expect(overview.skipped.lines).toBeGreaterThan(0)
    expect((await app.get('/api/sessions/s1')).body).toMatchObject({ vaultAvailable: false, reports: [] })
  })

  it('uses the highest percentage of the current window and shows reset afterwards, not 0', async () => {
    const quota = (await app.get('/api/quota')).body
    expect(quota.fiveHour).toMatchObject({ status: 'current', usedPercentage: 55, freePercentage: 45, resetsAt: now + 3600 })
    expect(quota.sevenDay).toMatchObject({ status: 'reset', lastUsedPercentage: 90, resetAt: now - 60 })
    expect(quota.sevenDay).not.toHaveProperty('usedPercentage')
  })

  it('does not create the missing vault', async () => {
    expect(await readdir(app.home)).not.toContain('missing-vault')
  })
})
