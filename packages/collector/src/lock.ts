import { readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ensurePrivateDir } from './storage'

// A live holder refreshes its lock far more often than this.
const STALE_MS = 5 * 60_000
const BEAT_MS = 30_000
const POLL_MS = 100

export class LockedError extends Error {
  constructor() {
    super('Otro proceso tiene el cerrojo.')
  }
}

const create = (path: string) =>
  writeFile(path, String(process.pid), { flag: 'wx', mode: 0o600 }).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') return false
      throw error
    },
  )

function isDead(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

async function isStale(path: string): Promise<boolean> {
  try {
    const age = Date.now() - (await stat(path)).mtimeMs
    return age > STALE_MS || isDead(Number(await readFile(path, 'utf8')))
  } catch {
    return false
  }
}

async function acquire(path: string): Promise<boolean> {
  if (await create(path)) return true
  if (!(await isStale(path))) return false
  // Only one process at a time may replace an abandoned lock.
  const takeover = `${path}.takeover`
  if (!(await create(takeover))) {
    if (await isStale(takeover)) await rm(takeover, { force: true })
    return false
  }
  try {
    if (await isStale(path)) await rm(path, { force: true })
    return await create(path)
  } finally {
    await rm(takeover, { force: true })
  }
}

/**
 * Runs `work` while no other process holds the lock `<dataDir>/<name>.lock`.
 * Waits up to `waitMs` for it and then throws LockedError.
 */
export async function withLock<T>(dataDir: string, name: string, work: () => Promise<T>, waitMs = 0): Promise<T> {
  await ensurePrivateDir(dataDir)
  const path = join(dataDir, `${name}.lock`)
  const deadline = Date.now() + waitMs
  while (!(await acquire(path))) {
    if (Date.now() >= deadline) throw new LockedError()
    await new Promise((done) => setTimeout(done, POLL_MS))
  }
  const beat = setInterval(() => void utimes(path, new Date(), new Date()).catch(() => {}), BEAT_MS)
  try {
    return await work()
  } finally {
    clearInterval(beat)
    await rm(path, { force: true })
  }
}
