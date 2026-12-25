import { execFile } from 'node:child_process'
import { copyFile, lstat, realpath, rename, rm } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { LockedError, withLock } from './lock'

const run = promisify(execFile)
const GIT_TIMEOUT = 5 * 60_000
const NPM_TIMEOUT = 10 * 60_000
const API_TIMEOUT = 15_000

export interface UpdateOptions {
  dataDir: string
  /** The folder the running code is in. */
  folder: string
  /** Runs `npm` in a folder; rejects when it fails. */
  npm?: (args: string[], cwd: string) => Promise<unknown>
  fetch?: typeof fetch
}

/** The dedicated copy of the service: the only folder that updates itself. */
export const copyPath = (dataDir: string) => join(dataDir, 'app')

export async function isCopy(folder: string, dataDir: string): Promise<boolean> {
  try {
    const app = copyPath(dataDir)
    // A link could lead to a development folder.
    if (!(await lstat(app)).isDirectory()) return false
    return (await realpath(folder)) === (await realpath(app))
  } catch {
    return false
  }
}

// What tells git which repository to work on. Its configuration stays.
const GIT_LOCATION = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_SHALLOW_FILE',
  'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_PREFIX',
]

/** The environment for processes that must find their repository by their folder. */
export function ownRepositoryEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !GIT_LOCATION.includes(key)))
}

/** The environment of `npm ci`: its install scripts get neither the token nor the settings of the panel. */
export function installEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(ownRepositoryEnv(env)).filter(([key]) => !key.startsWith('HARNESS_DASHBOARD_')))
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max / 2)}… ${s.slice(-max / 2)}` : s)

/** Why it failed, on one line: what was run and the lines that explain it, else the last ones. */
export function reasonOf(error: unknown): string {
  const [first = '', ...rest] = (error as Error).message
    // An address may carry credentials, and this ends in a log.
    .replace(/(\/\/)[^/\s@]+@/g, '$1***@')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const why = rest.filter((line) => !/^npm warn/i.test(line) && /error|fatal|ERR!/i.test(line))
  return [clip(first, 200), clip((why.length ? why : rest.slice(-5)).join(' '), 600)].join(' ').trim()
}

const runNpm = (args: string[], cwd: string) => {
  const bin = dirname(process.execPath)
  return run(join(bin, 'npm'), args, {
    cwd,
    env: { ...installEnv(), PATH: [bin, process.env.PATH].join(delimiter) },
    timeout: NPM_TIMEOUT,
    maxBuffer: 16 * 1024 * 1024,
  })
}

async function git(folder: string, ...args: string[]): Promise<string> {
  // By `cwd`, so that a failure names the command before any long path.
  const { stdout } = await run('git', args, {
    cwd: folder,
    env: { ...ownRepositoryEnv(), GIT_TERMINAL_PROMPT: '0' },
    timeout: GIT_TIMEOUT,
  })
  return stdout.trim()
}

/** Whether the `deploy` job of a commit ended well on GitHub. */
async function deployed(origin: string, sha: string, request: typeof fetch): Promise<boolean> {
  const repository = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/.exec(origin)
  if (!repository) throw new Error('El origen de la copia no es un repositorio de GitHub.')
  const url = `https://api.github.com/repos/${repository[1]}/${repository[2]}/commits/${sha}/check-runs?check_name=deploy`
  const response = await request(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'harness-dashboard' },
    signal: AbortSignal.timeout(API_TIMEOUT),
  })
  if (!response.ok) throw new Error(`GitHub ha respondido ${response.status}.`)
  const body = (await response.json()) as { check_runs?: { name?: string; conclusion?: string | null }[] }
  return body.check_runs?.some((r) => r.name === 'deploy' && r.conclusion === 'success') ?? false
}

/**
 * Brings the dedicated copy `<dataDir>/app` up to the tip of main, once its
 * deployment has succeeded. The new version is prepared aside and only then
 * swapped in, so a failure leaves the copy as it was. Returns the new commit,
 * or null if nothing changed.
 */
export async function updateCopy({
  dataDir,
  folder,
  npm = runNpm,
  fetch: request = fetch,
}: UpdateOptions): Promise<string | null> {
  if (!(await isCopy(folder, dataDir))) return null
  const app = copyPath(dataDir)
  const next = `${app}.next`
  const old = `${app}.old`

  const update = async () => {
    // Left by a run that failed or was cut short.
    await rm(next, { recursive: true, force: true })
    const sha = (await git(app, 'ls-remote', 'origin', 'refs/heads/main')).split(/\s/)[0]
    if (!sha) throw new Error('El origen de la copia no tiene rama main.')
    if (sha === (await git(app, 'rev-parse', 'HEAD'))) return null
    // As configured, not as `insteadOf` rewrites it.
    const origin = await git(app, 'config', '--get', 'remote.origin.url')
    if (!(await deployed(origin, sha, request))) return null

    await git(dataDir, 'clone', '--quiet', origin, next)
    await git(next, 'reset', '--quiet', '--hard', sha)
    // Local settings, which are not in the repository.
    await copyFile(join(app, '.env'), join(next, '.env')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    await npm(['ci'], next)

    // The previous copy stays until the next update: the running process comes from it.
    await rm(old, { recursive: true, force: true })
    await rename(app, old)
    try {
      await rename(next, app)
    } catch (error) {
      await rename(old, app)
      throw error
    }
    return sha
  }

  return withLock(dataDir, 'update', update).catch((error) => {
    // Another run is updating it.
    if (error instanceof LockedError) return null
    throw error
  })
}
