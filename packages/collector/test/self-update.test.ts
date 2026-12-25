import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installEnv, reasonOf, updateCopy } from '../src/self-update'

// A temporary origin that git reaches as if it were on GitHub; npm and fetch are fakes.
const run = promisify(execFile)
const ORIGIN = 'https://github.com/someone/project.git'
let root: string
let source: string
let data: string
let app: string
let installs: string[]
let asked: string[]

const git = async (cwd: string, ...args: string[]) => (await run('git', ['-C', cwd, ...args])).stdout.trim()

async function commit(version: string) {
  await writeFile(join(source, 'version'), version)
  await git(source, 'add', '.')
  await git(source, 'commit', '--quiet', '-m', version)
  return git(source, 'rev-parse', 'HEAD')
}

const npm = async (args: string[], cwd: string) => {
  installs.push(`${args.join(' ')} in ${cwd}`)
  await mkdir(join(cwd, 'node_modules'))
}
const answer =
  (runs: object[], status = 200) =>
  async (url: string | URL | Request) => {
    asked.push(String(url))
    return new Response(JSON.stringify({ check_runs: runs }), { status })
  }
const deploy = (conclusion: string | null) => ({ name: 'deploy', conclusion })
const update = (more: Partial<Parameters<typeof updateCopy>[0]> = {}) =>
  updateCopy({ dataDir: data, folder: `${app}/`, npm, fetch: answer([deploy('success')]), ...more })
const version = (folder = app) => readFile(join(folder, 'version'), 'utf8')
const missing = (path: string) => expect(stat(path)).rejects.toThrow()

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hd update '))
  source = join(root, 'source')
  data = join(root, 'data')
  app = join(data, 'app')
  installs = []
  asked = []
  const config = join(root, 'gitconfig')
  await writeFile(config, `[user]\nname = Nobody\nemail = nobody@example.com\n[url "${source}"]\ninsteadOf = ${ORIGIN}\n`)
  vi.stubEnv('GIT_CONFIG_GLOBAL', config)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  await mkdir(source)
  await mkdir(data)
  await git(source, 'init', '--quiet', '-b', 'main')
  await commit('one')
  await git(data, 'clone', '--quiet', ORIGIN, app)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

describe('updateCopy', () => {
  it('swaps in the new commit once deploy succeeded, keeping origin and .env', async () => {
    await writeFile(join(app, '.env'), 'A=1')
    const sha = await commit('two')
    expect(await update({ fetch: answer([deploy('skipped'), deploy('success')]) })).toBe(sha)
    expect(asked).toEqual([`https://api.github.com/repos/someone/project/commits/${sha}/check-runs?check_name=deploy`])
    expect(installs).toEqual([`ci in ${app}.next`])
    expect(await version()).toBe('two')
    expect(await readFile(join(app, '.env'), 'utf8')).toBe('A=1')
    expect(await git(app, 'config', '--get', 'remote.origin.url')).toBe(ORIGIN)
    await stat(join(app, 'node_modules'))
    await missing(`${app}.next`)
    // And again, over what the previous update left.
    await commit('three')
    await update()
    expect(await version()).toBe('three')
    expect(await version(`${app}.old`)).toBe('two')
  })

  it.each([
    ['pending', [deploy(null)]],
    ['failed', [deploy('failure')]],
    ['skipped', [deploy('skipped')]],
    ['missing', []],
    ['another job', [{ name: 'test', conclusion: 'success' }]],
  ])('changes nothing with deploy %s', async (_, runs) => {
    await commit('two')
    expect(await update({ fetch: answer(runs) })).toBeNull()
    expect(installs).toEqual([])
    expect(await version()).toBe('one')
  })

  it('changes nothing without an answer from GitHub', async () => {
    await commit('two')
    await expect(update({ fetch: answer([deploy('success')], 403) })).rejects.toThrow('403')
    const offline = async () => {
      throw new Error('fetch failed')
    }
    await expect(update({ fetch: offline })).rejects.toThrow('fetch failed')
    expect(installs).toEqual([])
    expect(await version()).toBe('one')
  })

  it('keeps the copy when npm ci fails, and tries again later', async () => {
    await commit('two')
    const broken = async (_: string[], cwd: string) => {
      await mkdir(join(cwd, 'node_modules'))
      throw new Error('npm error network')
    }
    await expect(update({ npm: broken })).rejects.toThrow('npm error network')
    expect(await version()).toBe('one')
    await update()
    expect(await version()).toBe('two')
  })

  it('keeps the copy when the clone fails', async () => {
    await commit('two')
    const gone = async () => {
      await rename(source, `${source}.gone`)
      return answer([deploy('success')])(ORIGIN)
    }
    await expect(update({ fetch: gone })).rejects.toThrow('clone')
    expect(installs).toEqual([])
    expect(await version()).toBe('one')
  })

  it('does not ask GitHub nor install without changes, and clears leftovers', async () => {
    await mkdir(`${app}.next`)
    expect(await update()).toBeNull()
    expect(asked).toEqual([])
    expect(installs).toEqual([])
    await missing(`${app}.next`)
  })

  it('touches no other folder', async () => {
    const other = join(root, 'development')
    await git(root, 'clone', '--quiet', ORIGIN, other)
    await commit('two')
    expect(await update({ folder: other })).toBeNull()
    expect(await version(other)).toBe('one')
    expect(await version()).toBe('one')
    // Nor one that `app` only links to.
    await rm(app, { recursive: true })
    await symlink(other, app)
    expect(await update({ folder: app })).toBeNull()
    expect(await version(other)).toBe('one')
    expect(asked).toEqual([])
    await missing(`${other}.old`)
  })

  it('updates its own copy whatever repository GIT_* name, keeping the git settings', async () => {
    const other = join(root, 'development')
    await git(root, 'clone', '--quiet', ORIGIN, other)
    const before = await git(other, 'rev-parse', 'HEAD')
    const sha = await commit('two')
    vi.stubEnv('GIT_DIR', join(other, '.git'))
    vi.stubEnv('GIT_WORK_TREE', other)
    vi.stubEnv('GIT_INDEX_FILE', join(other, '.git/index'))
    // The origin is only reachable through GIT_CONFIG_GLOBAL.
    expect(await update()).toBe(sha)
    vi.unstubAllEnvs()
    expect(await version()).toBe('two')
    expect(await git(other, 'rev-parse', 'HEAD')).toBe(before)
  })

  it('recognises its copy through a linked data folder', async () => {
    const link = join(root, 'link')
    await symlink(data, link)
    await commit('two')
    await update({ dataDir: `${link}/` })
    expect(await version()).toBe('two')
  })
})

describe('installEnv', () => {
  it('keeps the settings and token of the panel away from install scripts', () => {
    const env = installEnv({ HOME: '/home/x', HARNESS_DASHBOARD_INGEST_TOKEN: 'invented', HARNESS_DASHBOARD_SYNC_URL: 'u', GIT_DIR: 'd' })
    expect(env).toEqual({ HOME: '/home/x' })
  })
})

describe('reasonOf', () => {
  const warnings = Array.from({ length: 30 }, (_, i) => `npm warn deprecated invented-${i}`).join('\n')

  it('keeps the command and the lines that say why, on one line', () => {
    expect(reasonOf(new Error(`Command failed: npm ci\n${warnings}\nnpm error code ENOTFOUND\n`))).toBe(
      'Command failed: npm ci npm error code ENOTFOUND',
    )
  })

  it('hides the credentials of an address', () => {
    const reason = reasonOf(new Error('Command failed: git clone https://someone:invented@github.com/o/r.git next\nfatal: no\n'))
    expect(reason).toContain('https://***@github.com/o/r.git')
    expect(reason).not.toContain('invented')
  })

  it('hides the credentials when the user name has an @', () => {
    const reason = reasonOf(new Error('Command failed: git clone https://someone@invented.test:secret@github.com/o/r.git next\nfatal: no\n'))
    expect(reason).toContain('https://***@github.com/o/r.git')
    expect(reason).not.toContain('secret')
  })

  it('keeps the end when no line says why', () => {
    const reason = reasonOf(new Error(`Command failed: npm ci\n${warnings}\nkilled`))
    expect(reason).toContain('killed')
    expect(reason).not.toContain('\n')
  })
})

describe('service-run', () => {
  it('sends from a folder that is not the copy, and returns the exit code', async () => {
    const script = fileURLToPath(new URL('../src/service-run.ts', import.meta.url))
    // An address that is refused before anything is read or sent.
    const env = { PATH: process.env.PATH, HOME: root, HARNESS_DASHBOARD_DATA_DIR: data, HARNESS_DASHBOARD_SYNC_URL: 'ftp://nowhere' }
    const failure = await run(process.execPath, ['--import', 'tsx', script], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      env,
    }).catch((error) => error)
    expect(failure.code).toBe(1)
    expect(failure.stderr).toContain('HARNESS_DASHBOARD_SYNC_URL')
    expect(failure.stderr).not.toContain('actualizar')
  })
})
