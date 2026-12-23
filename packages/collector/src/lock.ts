import { randomUUID } from 'node:crypto'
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

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

const create = (path: string, owner: string) =>
  writeFile(path, owner, { flag: 'wx', mode: 0o600 }).then(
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

interface Seen {
  owner: string
  mtime: number
}

async function look(path: string): Promise<Seen | null> {
  try {
    return { mtime: (await stat(path)).mtimeMs, owner: await readFile(path, 'utf8') }
  } catch {
    return null
  }
}

const unchanged = (seen: Seen, now: Seen | null) => now?.owner === seen.owner && now.mtime === seen.mtime

/** The lock as found, if its holder is gone; null otherwise. */
async function abandoned(path: string, beatMs: number): Promise<Seen | null> {
  const seen = await look(path)
  if (!seen) return null
  if (isDead(parseInt(seen.owner, 10))) return seen
  if (Date.now() - seen.mtime <= STALE_MS) return null
  // Old but maybe alive, as just after the computer sleeps: give it time to beat.
  await sleep(beatMs * 1.5)
  return unchanged(seen, await look(path)) ? seen : null
}

async function acquire(path: string, owner: string, beatMs: number): Promise<boolean> {
  if (await create(path, owner)) return true
  const stale = await abandoned(path, beatMs)
  if (!stale) return false
  // Only one process at a time may replace an abandoned lock.
  const takeover = `${path}.takeover`
  if (!(await create(takeover, owner))) {
    if (await abandoned(takeover, beatMs)) await rm(takeover, { force: true })
    return false
  }
  try {
    if (unchanged(stale, await look(path))) await rm(path, { force: true })
    return await create(path, owner)
  } finally {
    await rm(takeover, { force: true })
  }
}

/**
 * Runs `work` while no other process holds the lock `<dataDir>/<name>.lock`.
 * Waits up to `waitMs` for it and then throws LockedError. An old lock of a live
 * process is only taken over after it misses a beat, however small `waitMs` is.
 */
export async function withLock<T>(
  dataDir: string,
  name: string,
  work: () => Promise<T>,
  waitMs = 0,
  beatMs = BEAT_MS,
): Promise<T> {
  await ensurePrivateDir(dataDir)
  const path = join(dataDir, `${name}.lock`)
  // The process id, to tell whether it lives, and something no other holder has.
  const owner = `${process.pid} ${randomUUID()}`
  const deadline = Date.now() + waitMs
  while (!(await acquire(path, owner, beatMs))) {
    if (Date.now() >= deadline) throw new LockedError()
    await sleep(POLL_MS)
  }
  const isOwn = async () => (await look(path))?.owner === owner
  const beat = setInterval(async () => {
    if (await isOwn()) await utimes(path, new Date(), new Date()).catch(() => {})
  }, beatMs)
  try {
    return await work()
  } finally {
    clearInterval(beat)
    if (await isOwn()) await rm(path, { force: true })
  }
}
