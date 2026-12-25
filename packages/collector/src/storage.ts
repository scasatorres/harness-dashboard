import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { noLearnings, type Catalog, type DefectLog, type Learnings, type QuotaReading, type SessionSummary } from '@harness-dashboard/shared'
import { storedLearnings } from './learnings'

export async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
}

export async function writeAtomic(path: string, content: string, mode = 0o600): Promise<void> {
  const tmp = join(dirname(path), `.${randomUUID()}.tmp`)
  try {
    await writeFile(tmp, content, { mode })
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return null
  }
}

export const sessionFile = (dataDir: string, id: string) => join(dataDir, 'sessions', `${id}.json`)

export async function readSummary(dataDir: string, id: string): Promise<SessionSummary | null> {
  return readJson<SessionSummary>(sessionFile(dataDir, id))
}

export async function readSummaries(dataDir: string): Promise<SessionSummary[]> {
  let names: string[]
  try {
    names = await readdir(join(dataDir, 'sessions'))
  } catch {
    return []
  }
  const list = await Promise.all(
    names.filter((n) => n.endsWith('.json')).map((n) => readJson<SessionSummary>(join(dataDir, 'sessions', n))),
  )
  return list.filter((s): s is SessionSummary => !!s?.parts)
}

export async function readCatalog(dataDir: string): Promise<Catalog> {
  return (await readJson<Catalog>(join(dataDir, 'catalog.json'))) ?? { skills: [], preloadedBy: {} }
}

/** Null when no log has been collected or it cannot be read. */
export const readStoredDefects = (dataDir: string) => readJson<DefectLog>(join(dataDir, 'defects.json'))

export async function readDefects(dataDir: string): Promise<DefectLog> {
  return (await readStoredDefects(dataDir)) ?? { rows: [], skippedRows: 0 }
}

/** Null when no note has been collected or the file cannot be read. */
export const readStoredLearnings = async (dataDir: string) =>
  storedLearnings(await readJson(join(dataDir, 'learnings.json')))

export async function readLearnings(dataDir: string): Promise<Learnings> {
  return (await readStoredLearnings(dataDir)) ?? noLearnings()
}

export async function readQuota(dataDir: string): Promise<QuotaReading[]> {
  let text: string
  try {
    text = await readFile(join(dataDir, 'quota.jsonl'), 'utf8')
  } catch {
    return []
  }
  return text.split('\n').flatMap((line) => {
    try {
      const reading = JSON.parse(line) as QuotaReading
      return typeof reading.at === 'number' ? [reading] : []
    } catch {
      return []
    }
  })
}
