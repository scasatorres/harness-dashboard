import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { installService } from '../src/service'
import { assistant, jsonl, user } from './fixtures'

// The agent's own command, run as launchd would, from a temporary copy of this code. The
// origin is a local repository, `npm` is a script, GitHub is answered inside the process
// and the sync server listens on 127.0.0.1. No network, launchctl or real folders.
const run = promisify(execFile)
const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url))
const ORIGIN = 'https://github.com/someone/project.git'
const TOKEN = 'invented-token-'.repeat(4)

/** `npm ci`: links what the real one would, the workspaces with relative links. */
const FAKE_NPM = `#!/bin/sh
echo "$* in $PWD" >> "$FAKE_LOG/npm"
mkdir -p node_modules/@harness-dashboard
if [ "$FAKE_NPM" = fail ]; then
  i=0
  while [ $i -lt \${FAKE_WARNINGS:-0} ]; do
    echo "npm warn deprecated invented-package@1.0.0: this version is no longer supported" >&2
    i=$((i+1))
  done
  echo "npm error code ENOTFOUND" >&2
  exit 1
fi
ln -s "$FAKE_TSX" node_modules/tsx
ln -s ../../packages/shared node_modules/@harness-dashboard/shared
`

const FAKE_GITHUB = `
import { appendFileSync } from 'node:fs'
const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (url.hostname === '127.0.0.1') return real(input, init)
  appendFileSync(process.env.FAKE_LOG + '/api', url.href + '\\n')
  const mode = process.env.FAKE_DEPLOY
  if (url.hostname !== 'api.github.com' || mode === 'offline') throw new TypeError('fetch failed')
  if (mode === '403') return new Response('{}', { status: 403 })
  const conclusion = mode === 'pending' ? null : mode
  return Response.json({ check_runs: [{ name: 'deploy', conclusion }] })
}
`

let tools: string
let node: string
let root: string
let home: string
let data: string
let app: string
let source: string
let server: Server
let received: string[]
let env: Record<string, string>
let sessions: number

beforeAll(async () => {
  // The service looks for `npm` next to node: a node of our own, with a fake one beside it.
  tools = await mkdtemp(join(tmpdir(), 'hd node '))
  node = join(tools, 'node')
  await copyFile(process.execPath, node, constants.COPYFILE_FICLONE)
  await chmod(node, 0o755)
  await writeFile(join(tools, 'npm'), FAKE_NPM, { mode: 0o755 })
  await writeFile(join(tools, 'github.mjs'), FAKE_GITHUB)
}, 60_000)
afterAll(() => rm(tools, { recursive: true, force: true }))

const gitEnv = () => ({
  PATH: process.env.PATH!,
  HOME: home,
  GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: 'file',
})
const git = async (cwd: string, ...args: string[]) =>
  (await run('git', ['-C', cwd, ...args], { env: gitEnv() })).stdout.trim()

/** A new commit on the origin's main whose delivery says which version ran. */
async function commit(version: string) {
  const file = join(source, 'packages/collector/src/sync-cli.ts')
  const original = await readFile(join(REPOSITORY, 'packages/collector/src/sync-cli.ts'), 'utf8')
  await writeFile(file, `${original}\nconsole.log('code version ${version}')\n`)
  await git(source, 'add', '.')
  await git(source, 'commit', '--quiet', '-m', version)
  return git(source, 'rev-parse', 'HEAD')
}

async function newSession() {
  const id = `session-${++sessions}`
  const file = join(home, '.claude/projects/demo', `${id}.jsonl`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, jsonl(user('2026-03-10', 'invented'), assistant('2026-03-10', `msg_${id}`)))
  return id
}

const install = async (folder: string) => {
  // A clone of the origin with its dependencies, as the README says.
  await git(root, 'clone', '--quiet', ORIGIN, folder)
  await run(join(tools, 'npm'), ['ci'], { cwd: folder, env: { ...env, PATH: gitEnv().PATH } })
  await rm(join(env.FAKE_LOG!, 'npm'))
}

/** Installs the service (with no launchctl) and returns what launchd would run. */
async function agent(repository: string) {
  const { plist } = await installService({
    env: { HOME: home, HARNESS_DASHBOARD_SYNC_URL: env.HARNESS_DASHBOARD_SYNC_URL },
    platform: 'darwin',
    uid: 501,
    repository,
    launchctl: async () => {},
  })
  const xml = await readFile(plist, 'utf8')
  const text = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
  const strings = (block: string) => [...block.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => text(m[1]!))
  const args = strings(/<array>([\s\S]*?)<\/array>/.exec(xml)![1]!).map((a) => (a === process.execPath ? node : a))
  const variables = Object.fromEntries(
    [.../<dict>\s*<key>HOME([\s\S]*?)<\/dict>/.exec(xml)![0].matchAll(/<key>(\w+)<\/key><string>([\s\S]*?)<\/string>/g)].map(
      (m) => [m[1]!, text(m[2]!)],
    ),
  )
  const cwd = text(/<key>WorkingDirectory<\/key><string>([\s\S]*?)<\/string>/.exec(xml)![1]!)
  return async (more: Record<string, string> = {}) => {
    const result = await run(args[0]!, args.slice(1), { cwd, env: { ...variables, ...env, ...more }, timeout: 60_000 }).then(
      (r) => ({ ...r, code: 0 }),
      (e: { stdout: string; stderr: string; code: number }) => e,
    )
    // Both streams go to service.log.
    return { code: result.code, log: result.stdout + result.stderr }
  }
}

const lines = async (name: string) =>
  (await readFile(join(env.FAKE_LOG!, name), 'utf8').catch(() => '')).split('\n').filter(Boolean)
const head = (folder = app) => git(folder, 'rev-parse', 'HEAD')
const exists = (path: string) => stat(path).then(() => true, () => false)
const sent = () => received.join('')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hd run '))
  // Characters that a shell or an XML file could take as its own.
  home = join(root, `o'brien "q" $(touch pwned) ; & <x>`)
  data = join(home, '.local/share/harness-dashboard')
  app = join(data, 'app')
  source = join(root, 'source')
  sessions = 0
  received = []
  await mkdir(data, { recursive: true })
  await mkdir(join(home, '.config/harness-dashboard'), { recursive: true })
  await writeFile(join(home, '.config/harness-dashboard/ingest-token'), TOKEN, { mode: 0o600 })
  await mkdir(join(root, 'log'))
  await mkdir(join(root, 'tmp'))
  await writeFile(
    join(root, 'gitconfig'),
    `[user]\nname = Nobody\nemail = nobody@example.com\n[url "${source}"]\ninsteadOf = ${ORIGIN}\n`,
  )
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      received.push(body)
      res.end('{"ok":true}')
    })
  }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))

  env = {
    ...gitEnv(),
    PATH: `${tools}:/usr/bin:/bin`,
    HARNESS_DASHBOARD_SYNC_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    TMPDIR: join(root, 'tmp'),
    NODE_OPTIONS: `--import ${pathToFileURL(join(tools, 'github.mjs')).href}`,
    FAKE_LOG: join(root, 'log'),
    FAKE_TSX: join(REPOSITORY, 'node_modules/tsx'),
    FAKE_DEPLOY: 'success',
  }

  // The code as it is in this folder, not as last committed.
  for (const path of ['package.json', 'tsconfig.json', '.gitignore', 'config.json', 'packages/shared', 'packages/collector']) {
    if (!(await exists(join(REPOSITORY, path)))) continue
    await cp(join(REPOSITORY, path), join(source, path), {
      recursive: true,
      filter: (from) => !/node_modules|[/\\]test$/.test(from),
    })
  }
  await git(source, 'init', '--quiet', '-b', 'main')
  await commit('one')
})
afterEach(async () => {
  server.close()
  await rm(root, { recursive: true, force: true })
})

describe('service run end to end', { timeout: 120_000 }, () => {
  it('sends with the new version once deploy succeeded', async () => {
    await install(app)
    const start = await agent(app)
    const sha = await commit('two')
    const id = await newSession()
    const { code, log } = await start()
    expect(log).toContain(`Actualizado a ${sha.slice(0, 7)}.`)
    expect(log).toContain('code version two')
    expect(log).not.toContain('code version one')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect(await head()).toBe(sha)
    expect(await head(`${app}.old`)).not.toBe(sha)
    // Nothing in the odd path was taken as a command.
    expect(await readdir(data)).not.toContain('pwned')
    expect(await readdir(root)).not.toContain('pwned')
  })

  it.each(['pending', 'failure', 'skipped', 'offline', '403'])(
    'keeps the copy and sends with deploy %s',
    async (mode) => {
      await install(app)
      const start = await agent(app)
      const before = await head()
      await commit('two')
      const id = await newSession()
      const { code, log } = await start({ FAKE_DEPLOY: mode })
      expect(log).toContain('code version one')
      expect(code).toBe(0)
      expect(sent()).toContain(id)
      expect(await head()).toBe(before)
      expect(await lines('npm')).toEqual([])
      if (mode === 'offline' || mode === '403') {
        expect(log).toContain(`No se ha podido actualizar; se envía con la versión anterior: `)
        expect(log).toContain(mode === '403' ? '403' : 'fetch failed')
      }
    },
  )

  it.each([
    ['npm ci', 'ENOTFOUND', { FAKE_NPM: 'fail' }],
    ['npm ci after many warnings', 'ENOTFOUND', { FAKE_NPM: 'fail', FAKE_WARNINGS: '12' }],
  ])('keeps the copy, sends and says why when %s fails', async (_, reason, more) => {
    await install(app)
    const start = await agent(app)
    const before = await head()
    await commit('two')
    const id = await newSession()
    const { code, log } = await start(more)
    expect(await lines('npm')).toEqual([`ci in ${await realDir(data)}/app.next`])
    expect(log).toContain('code version one')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect(await head()).toBe(before)
    expect(log).toContain('No se ha podido actualizar; se envía con la versión anterior: ')
    expect(log).toContain(reason)
  })

  it('keeps the copy, sends and says why when the clone fails', async () => {
    await install(app)
    const start = await agent(app)
    const before = await head()
    await commit('two')
    const id = await newSession()
    // A file where the clone goes would be removed; a missing object is not: break the origin's.
    const blob = await git(source, 'rev-parse', 'HEAD:packages/collector/src/sync-cli.ts')
    await rm(join(source, '.git/objects', blob.slice(0, 2), blob.slice(2)), { force: true })
    const { code, log } = await start()
    expect(log).toContain('No se ha podido actualizar; se envía con la versión anterior: ')
    expect(log).toMatch(/clone/)
    expect(log).toContain('code version one')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect(await head()).toBe(before)
  })

  it('updates and modifies nothing when installed from another folder', async () => {
    const other = join(home, 'development')
    await install(app)
    await install(other)
    await writeFile(join(other, 'work-in-progress'), 'mine')
    const before = [await head(other), await head(app)]
    const start = await agent(other)
    await commit('two')
    const id = await newSession()
    const { code, log } = await start()
    expect(log).toContain('code version one')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect([await head(other), await head(app)]).toEqual(before)
    expect(await git(other, 'status', '--porcelain')).toBe('?? work-in-progress')
    expect(await lines('api')).toEqual([])
    expect(await lines('npm')).toEqual([])
    expect(await exists(`${other}.old`)).toBe(false)
  })

  it('asks GitHub nothing and installs nothing without changes', async () => {
    await install(app)
    const start = await agent(app)
    const id = await newSession()
    const { code, log } = await start()
    expect(log).toContain('code version one')
    expect(log).not.toContain('actualizar')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect(await lines('api')).toEqual([])
    expect(await lines('npm')).toEqual([])
  })

  it('recovers from a run cut between the two renames, with stale leftovers and lock', async () => {
    await install(app)
    const start = await agent(app)
    const sha = await commit('two')
    await cp(app, `${app}.next`, { recursive: true, verbatimSymlinks: true })
    await run('mv', [app, `${app}.old`])
    // The process that held it is gone.
    await writeFile(join(data, 'update.lock'), '999999999 gone')
    const id = await newSession()
    const { code, log } = await start()
    expect(log).toContain(`Actualizado a ${sha.slice(0, 7)}.`)
    expect(log).toContain('code version two')
    expect(code).toBe(0)
    expect(sent()).toContain(id)
    expect(await exists(`${app}.next`)).toBe(false)
    expect(await exists(join(data, 'update.lock'))).toBe(false)
  })

  it.each(['GIT_DIR', 'GIT_DIR and GIT_WORK_TREE'])('does not touch another repository named by %s', async (which) => {
    const other = join(home, 'development')
    await install(app)
    await install(other)
    // Work that only this repository has: a commit and an uncommitted change.
    const file = join(other, 'packages/collector/src/sync-cli.ts')
    await writeFile(join(other, 'local'), 'mine')
    await git(other, 'add', 'local')
    await git(other, 'commit', '--quiet', '-m', 'only here')
    await writeFile(file, '// uncommitted work\n')
    const before = await head(other)
    const start = await agent(app)
    const sha = await commit('two')
    // As any developer does: the new commit is already there.
    await git(other, 'fetch', '--quiet')
    const id = await newSession()
    const { log } = await start({
      GIT_DIR: join(other, '.git'),
      ...(which.includes('WORK_TREE') ? { GIT_WORK_TREE: other } : {}),
    })
    expect.soft(await head(other), log).toBe(before)
    expect.soft(await readFile(file, 'utf8'), log).toBe('// uncommitted work\n')
    expect.soft(sent()).toContain(id)
    expect.soft(await head(), log).toBe(sha)
  })
})

/** The folder as a process sees itself in it (on macOS the temporary folder is a link). */
async function realDir(path: string) {
  return (await run('/bin/sh', ['-c', 'cd "$0" && pwd -P', path])).stdout.trim()
}
