import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { INGEST_LIMITS as MAX, MIN_TOKEN_LENGTH, hasActivity, type IngestPayload } from '@harness-dashboard/shared'
import { toCloudCatalog, toCloudDefects, toCloudLearnings, toCloudReading, toCloudSummary } from './cloud-summary'
import type { Config } from './config'
import { withLock } from './lock'
import { readCatalog, readQuota, readStoredDefects, readStoredLearnings, readSummaries, writeAtomic } from './storage'

export interface SyncTarget {
  /** Address of POST /api/ingest. */
  endpoint: string
  token: string
}

/** A configuration or delivery problem, in words for the user. Never holds the token. */
export class SyncError extends Error {}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

function endpointOf(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new SyncError('HARNESS_DASHBOARD_SYNC_URL no es una dirección válida.')
  }
  const local = parsed.protocol === 'http:' && LOCAL_HOSTS.includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !local) {
    throw new SyncError('HARNESS_DASHBOARD_SYNC_URL tiene que empezar por https:// (http:// solo en localhost).')
  }
  if (parsed.username || parsed.password) throw new SyncError('HARNESS_DASHBOARD_SYNC_URL no puede llevar credenciales.')
  return new URL('api/ingest', `${parsed.origin}${parsed.pathname.replace(/\/*$/, '/')}`).href
}

/** The token from the environment or from a file that only its owner can read. */
export async function loadSyncTarget(env: NodeJS.ProcessEnv = process.env): Promise<SyncTarget> {
  if (!env.HARNESS_DASHBOARD_SYNC_URL) throw new SyncError('Falta HARNESS_DASHBOARD_SYNC_URL.')
  const endpoint = endpointOf(env.HARNESS_DASHBOARD_SYNC_URL)
  let token = env.HARNESS_DASHBOARD_INGEST_TOKEN
  if (!token) {
    const home = env.HOME || homedir()
    const file = resolve(
      (env.HARNESS_DASHBOARD_INGEST_TOKEN_FILE || join(home, '.config/harness-dashboard/ingest-token')).replace(
        /^~(?=\/|$)/,
        home,
      ),
    )
    const info = await stat(file).catch(() => null)
    if (!info) throw new SyncError(`Falta el token: define HARNESS_DASHBOARD_INGEST_TOKEN o crea ${file}.`)
    if (info.mode & 0o077) throw new SyncError(`Otros usuarios pueden leer ${file}: ejecuta chmod 600.`)
    token = (await readFile(file, 'utf8')).trim()
  }
  if (token.length < MIN_TOKEN_LENGTH || !/^[\x21-\x7e]+$/.test(token)) {
    throw new SyncError(`El token necesita ${MIN_TOKEN_LENGTH} caracteres o más, sin espacios.`)
  }
  return { endpoint, token }
}

/** What the server already has, as digests. */
interface SyncState {
  endpoint: string
  sessions: Record<string, string>
  quota: string[]
  catalog: string | null
  defects: string | null
  learnings: string | null
}

const hashOf = (json: string) => createHash('sha256').update(json).digest('hex').slice(0, 32)

async function readState(file: string, endpoint: string): Promise<SyncState> {
  try {
    const state = JSON.parse(await readFile(file, 'utf8')) as SyncState
    // Another server has none of it.
    if (state.endpoint === endpoint && state.sessions && Array.isArray(state.quota)) {
      // A state from before the defect log or the learnings were sent has none.
      return { ...state, defects: state.defects ?? null, learnings: state.learnings ?? null }
    }
  } catch {
    // Missing or damaged: everything is sent again, which is harmless.
  }
  return { endpoint, sessions: {}, quota: [], catalog: null, defects: null, learnings: null }
}

interface Item {
  kind: 'session' | 'quota' | 'catalog' | 'defects' | 'learnings'
  key: string
  hash: string
  json: string
}

/** Forgets what was delivered, but not which sessions and catalog the server has. */
const unsent = (state: SyncState): SyncState => ({
  endpoint: state.endpoint,
  sessions: Object.fromEntries(Object.keys(state.sessions).map((id) => [id, ''])),
  quota: [],
  catalog: state.catalog === null ? null : '',
  // Even an empty log is sent again: a lost state does not say whether the server holds one.
  defects: '',
  learnings: '',
})

async function pending(config: Config, state: SyncState): Promise<Item[]> {
  const items: Item[] = []
  const add = (kind: Item['kind'], key: string, value: object, sent: (hash: string) => boolean) => {
    const json = JSON.stringify(value)
    const hash = hashOf(json)
    if (!sent(hash)) items.push({ kind, key, hash, json })
  }
  const catalog = toCloudCatalog(await readCatalog(config.dataDir))
  // Without any catalog there is nothing to tell.
  if (catalog.skills.length > 0 || state.catalog !== null) add('catalog', 'catalog', catalog, (h) => h === state.catalog)

  const log = await readStoredDefects(config.dataDir)
  if (log) {
    const defects = toCloudDefects(log)
    // An emptied log still has to replace the one the server holds.
    if (defects.rows.length > 0 || defects.skippedRows > 0 || state.defects !== null) {
      add('defects', 'defects', defects, (h) => h === state.defects)
    }
  }

  const stored = await readStoredLearnings(config.dataDir)
  if (stored) {
    const learnings = toCloudLearnings(stored)
    const something = Object.values(learnings).some((n) => n.rows?.length !== 0 || n.skippedRows > 0 || n.unreadable)
    // Emptied notes still have to replace those the server holds.
    if (something || state.learnings !== null) {
      add('learnings', 'learnings', learnings, (h) => h === state.learnings)
    }
  }

  const readings = new Set(state.quota)
  for (const raw of await readQuota(config.dataDir)) {
    const reading = toCloudReading(raw)
    if (reading) {
      add('quota', String(reading.at), reading, (h) => {
        const known = readings.has(h)
        readings.add(h)
        return known
      })
    }
  }

  for (const summary of await readSummaries(config.dataDir)) {
    if (!/^[\w-]{1,80}$/.test(summary.id)) continue
    // One left without activity still has to replace the figures the server holds.
    if (!hasActivity(summary) && !Object.hasOwn(state.sessions, summary.id)) continue
    add('session', summary.id, toCloudSummary(summary), (h) => h === state.sessions[summary.id])
  }
  return items
}

// Room for the braces and field names around the items.
const BODY_BYTES = MAX.bytes - 1000

function batches(items: Item[]): Item[][] {
  const all: Item[][] = []
  let batch: Item[] = []
  let bytes = 0
  let count = { session: 0, quota: 0, catalog: 0, defects: 0, learnings: 0 }
  const limit = { session: MAX.sessions, quota: MAX.quota, catalog: 1, defects: 1, learnings: 1 }
  for (const item of items) {
    const size = Buffer.byteLength(item.json) + 1
    if (batch.length > 0 && (bytes + size > BODY_BYTES || count[item.kind] >= limit[item.kind])) {
      all.push(batch)
      batch = []
      bytes = 0
      count = { session: 0, quota: 0, catalog: 0, defects: 0, learnings: 0 }
    }
    batch.push(item)
    bytes += size
    count[item.kind]++
  }
  if (batch.length > 0) all.push(batch)
  return all
}

function body(batch: Item[]): string {
  const of = (kind: Item['kind']) => batch.filter((i) => i.kind === kind).map((i) => i.json)
  const sessions = of('session')
  const quota = of('quota')
  const [catalog] = of('catalog')
  const [defects] = of('defects')
  const [learnings] = of('learnings')
  const fields = [
    sessions.length ? `"sessions":[${sessions.join(',')}]` : '',
    quota.length ? `"quota":[${quota.join(',')}]` : '',
    catalog ? `"catalog":${catalog}` : '',
    defects ? `"defects":${defects}` : '',
    learnings ? `"learnings":${learnings}` : '',
  ]
  return `{${fields.filter(Boolean).join(',')}}`
}

export interface SyncOptions {
  /** Send everything again, to rebuild the server's copy. */
  all?: boolean
  /** Pauses before each retry, in milliseconds. */
  retryDelays?: number[]
  timeoutMs?: number
}

/** Only the server's own confirmation counts: any other page may answer 200. */
function accepted(answer: string): boolean {
  try {
    return (JSON.parse(answer) as { ok?: unknown } | null)?.ok === true
  } catch {
    return false
  }
}

/** Retries what may pass on its own: no network, a busy or failing server. */
async function post(target: SyncTarget, json: string, options: SyncOptions): Promise<'ok' | 'rejected'> {
  const delays = options.retryDelays ?? [1000, 4000, 10_000]
  for (let attempt = 0; ; attempt++) {
    let problem: string
    try {
      const response = await fetch(target.endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${target.token}`, 'content-type': 'application/json' },
        body: json,
        // The data and the token go to the configured address only.
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
      })
      const answer = await response.text()
      const { status } = response
      if (response.ok && accepted(answer)) return 'ok'
      if (status === 400 || status === 413) return 'rejected'
      if (status === 401 || status === 403) throw new SyncError('El servidor ha rechazado el token.')
      problem = `respuesta ${status}${response.ok ? ' sin confirmación' : ''}`
      if (status < 500 && status !== 408 && status !== 429) throw new SyncError(`No se puede enviar: ${problem}.`)
    } catch (error) {
      if (error instanceof SyncError) throw error
      problem = 'sin conexión con el servidor'
    }
    const delay = delays[attempt]
    if (delay === undefined) throw new SyncError(`No se ha podido enviar (${problem}). Se reintentará en el próximo envío.`)
    await new Promise((done) => setTimeout(done, delay))
  }
}

export interface SyncResult {
  sessions: number
  quota: number
  catalog: boolean
  defects: boolean
  learnings: boolean
  /** Items the server does not accept; they are tried again next time. */
  rejected: number
}

/**
 * Sends what changed since the last successful delivery, and nothing otherwise.
 * Throws LockedError if another sync is running.
 */
export async function sync(config: Config, target: SyncTarget, options: SyncOptions = {}): Promise<SyncResult> {
  return withLock(config.dataDir, 'sync', async () => {
    const file = join(config.dataDir, 'sync-state.json')
    let state = await readState(file, target.endpoint)
    if (options.all) {
      state = unsent(state)
      // Before sending: if it fails, the next run still has everything to send.
      await writeAtomic(file, JSON.stringify(state))
    }
    const result: SyncResult = { sessions: 0, quota: 0, catalog: false, defects: false, learnings: false, rejected: 0 }

    const remember = async (batch: Item[]) => {
      for (const item of batch) {
        if (item.kind === 'session') {
          state.sessions[item.key] = item.hash
          result.sessions++
        } else if (item.kind === 'quota') {
          state.quota.push(item.hash)
          result.quota++
        } else if (item.kind === 'catalog') {
          state.catalog = item.hash
          result.catalog = true
        } else if (item.kind === 'defects') {
          state.defects = item.hash
          result.defects = true
        } else {
          state.learnings = item.hash
          result.learnings = true
        }
      }
      // After each batch, so an interrupted run does not start over.
      await writeAtomic(file, JSON.stringify(state))
    }

    const deliver = async (batch: Item[]): Promise<void> => {
      if ((await post(target, body(batch), options)) === 'ok') return remember(batch)
      // One bad item must not hold back the rest: halve until it is alone.
      if (batch.length === 1) {
        result.rejected++
        return
      }
      const half = Math.ceil(batch.length / 2)
      await deliver(batch.slice(0, half))
      await deliver(batch.slice(half))
    }

    for (const batch of batches(await pending(config, state))) await deliver(batch)
    return result
  })
}
