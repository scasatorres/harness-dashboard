// The local panel stays local, whatever the shell holds. Everything here is invented.
import { execFileSync, spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempHome } from '../../../../packages/collector/test/fixtures'
import { createCloudApp } from '../../src/cloud'
import { closeServers, freePort, get, post, TOKEN } from '../support/app'
import { summary } from '../support/cloud-fixtures'
import { capture, envFor as env, writeSession } from '../support/collector'
import { killChildren, root, run } from '../support/process'

let home: Awaited<ReturnType<typeof tempHome>>

beforeEach(async () => (home = await tempHome()))
afterEach(async () => {
  await killChildren()
  closeServers()
  await home.cleanup()
})

const session = (id: string) => writeSession(home, id)
const envFor = (url: string, more: object = {}) => env(home, url, more)

describe('database setting', () => {
  const generic = 'postgres://nobody@127.0.0.1:1/foreign'

  it('ignores a generic DATABASE_URL', async () => {
    const env = { DATABASE_URL: generic, HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN }
    await expect(createCloudApp(env)).rejects.toThrow('HARNESS_DASHBOARD_DATABASE_URL is missing')
  })

  it('starts the local panel with a generic DATABASE_URL in the shell', async () => {
    const home = await tempHome()
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/start.ts'], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        HOME: home.home,
        DATABASE_URL: generic,
        HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
        // Any free port.
        HARNESS_DASHBOARD_PORT: String(20_000 + (process.pid % 20_000)),
        HARNESS_DASHBOARD_NO_OPEN: '1',
      },
    })
    let output = ''
    child.stdout.on('data', (c) => (output += c))
    child.stderr.on('data', (c) => (output += c))
    const closed = new Promise((done) => child.once('close', done))
    try {
      await expect.poll(() => output, { timeout: 15_000 }).toContain('http://127.0.0.1:')
    } finally {
      child.kill('SIGKILL')
      await closed
      await home.cleanup()
    }
  }, 20_000)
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
    const port = await freePort()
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
    const port = await freePort()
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
