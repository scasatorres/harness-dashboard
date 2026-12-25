import { access, constants, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { MAIN_AGENT, SCHEMA_VERSION, keepUnread, type SessionPart, type SessionSummary } from '@harness-dashboard/shared'
import { readInstalledCatalog } from './catalog'
import type { Config } from './config'
import { readDefectNote } from './defects'
import { readLearningNotes } from './learnings'
import { parseLog } from './parse'
import { resolveProject } from './project'
import { ensurePrivateDir, readStoredLearnings, readSummaries, sessionFile, writeAtomic } from './storage'

export interface CollectResult {
  sessions: number
  written: number
  skippedLines: number
  /** "file:line" of unreadable lines found in this run. */
  badLines: string[]
  failedFiles: number
}

interface LogFile {
  path: string
  size: number
  mtimeMs: number
  /** When the file was created: a fork is always newer than its original. */
  bornMs: number
  readable: boolean
}

async function entries(dir: string) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

async function subagentFiles(dir: string, prefix: string): Promise<string[]> {
  const found: string[] = []
  for (const e of await entries(join(dir, prefix))) {
    const path = `${prefix}/${e.name}`
    if (e.isDirectory()) found.push(...(await subagentFiles(dir, path)))
    else if (/^agent-.*\.jsonl$/.test(e.name)) found.push(path)
  }
  return found
}

/** Session id to its log files, keyed like SessionSummary.parts. */
async function discover(projectsDir: string): Promise<Map<string, Map<string, LogFile>>> {
  const sessions = new Map<string, Map<string, LogFile>>()
  const add = async (id: string, key: string, path: string) => {
    if (!/^[\w-]+$/.test(id)) return
    const info = await stat(path).catch(() => null)
    if (!info) return
    const readable = await access(path, constants.R_OK).then(
      () => true,
      () => false,
    )
    const files = sessions.get(id) ?? new Map<string, LogFile>()
    // A relocated session can exist twice: keep the longest copy.
    if ((files.get(key)?.size ?? -1) < info.size) {
      // Some file systems do not record the creation time.
      const bornMs = info.birthtimeMs || info.mtimeMs
      files.set(key, { path, size: info.size, mtimeMs: info.mtimeMs, bornMs, readable })
    }
    sessions.set(id, files)
  }
  for (const slug of await entries(projectsDir)) {
    if (!slug.isDirectory()) continue
    const dir = join(projectsDir, slug.name)
    for (const e of await entries(dir)) {
      if (e.isFile() && e.name.endsWith('.jsonl')) await add(e.name.slice(0, -6), MAIN_AGENT, join(dir, e.name))
      else if (e.isDirectory()) {
        const sessionDir = join(dir, e.name)
        for (const key of await subagentFiles(sessionDir, 'subagents')) {
          await add(e.name, key, join(sessionDir, key))
        }
      }
    }
  }
  return sessions
}

async function agentType(logPath: string): Promise<string | null> {
  try {
    const meta = JSON.parse(await readFile(logPath.replace(/\.jsonl$/, '.meta.json'), 'utf8'))
    return typeof meta.agentType === 'string' && meta.agentType ? meta.agentType : null
  } catch {
    return null
  }
}

async function writeIfChanged(path: string, content: string): Promise<void> {
  if ((await readFile(path, 'utf8').catch(() => null)) !== content) await writeAtomic(path, content)
}

export async function collect(config: Config): Promise<CollectResult> {
  await ensurePrivateDir(config.dataDir)
  await ensurePrivateDir(join(config.dataDir, 'sessions'))

  const catalog = await readInstalledCatalog(config.claudeDir)
  await writeIfChanged(join(config.dataDir, 'catalog.json'), JSON.stringify(catalog))
  const defects = await readDefectNote(config.defectsFile)
  // A note that cannot be read right now does not erase the last one read.
  if (defects) await writeIfChanged(join(config.dataDir, 'defects.json'), JSON.stringify(defects))
  const learnings = keepUnread(await readStoredLearnings(config.dataDir), await readLearningNotes(config.learningsFiles))
  await writeIfChanged(join(config.dataDir, 'learnings.json'), JSON.stringify(learnings))
  const skillNames = new Set(catalog.skills)

  const summaries = new Map((await readSummaries(config.dataDir)).map((s) => [s.id, s]))
  const discovered = [...(await discover(join(config.claudeDir, 'projects')))]
  const born = (files: Map<string, LogFile>) => Math.min(...[...files.values()].map((f) => f.bornMs))
  discovered.sort((a, b) => born(a[1]) - born(b[1]) || a[0].localeCompare(b[0]))
  const found = new Map(discovered)

  // Forked sessions copy lines: each one belongs to a single log, "<session>/<part>".
  const owners = new Map<string, string>()
  const claim = (log: string, part: SessionPart) => {
    for (const id of [...part.messageIds, ...(part.invocationIds ?? [])]) owners.set(id, log)
  }
  for (const s of summaries.values()) {
    for (const [key, p] of Object.entries(s.parts)) {
      // Outdated parts that can be read again give up their ids, to be assigned anew.
      if (s.schemaVersion !== SCHEMA_VERSION && found.get(s.id)?.get(key)?.readable) continue
      claim(`${s.id}/${key}`, p)
    }
  }

  const result: CollectResult = { sessions: 0, written: 0, skippedLines: 0, badLines: [], failedFiles: 0 }
  for (const [id, files] of discovered) {
    const previous = summaries.get(id)
    const outdated = previous?.schemaVersion !== SCHEMA_VERSION
    const changed = [...files].filter(([key, file]) => {
      const part = previous?.parts[key]
      return outdated || !part || part.size !== file.size || part.mtimeMs !== file.mtimeMs
    })
    if (changed.length === 0) continue

    // Parts whose log has been deleted are kept.
    const parts: Record<string, SessionPart> = { ...previous?.parts }
    let location: { cwd: string | null; gitBranch: string | null } | null = null
    let failed = false
    for (const [key, file] of changed) {
      const log = `${id}/${key}`
      try {
        const parsed = await parseLog(
          file.path,
          skillNames,
          (m) => (owners.get(m) ?? log) !== log,
          // What the origin already has stored is left out through `owners`.
          (origin) => origin !== id && !!found.get(origin)?.get(MAIN_AGENT)?.readable,
        )
        const agent = key === MAIN_AGENT ? MAIN_AGENT : ((await agentType(file.path)) ?? parsed.agent ?? 'desconocido')
        parts[key] = { size: file.size, mtimeMs: file.mtimeMs, agent, ...parsed.part }
        claim(log, parts[key])
        if (key === MAIN_AGENT || !location) location = parsed
        result.badLines.push(...parsed.badLines.map((n) => `${file.path}:${n}`))
      } catch {
        result.failedFiles++
        failed = true
        const kept = previous?.parts[key]
        if (kept) claim(log, kept)
      }
    }

    const keep = previous && (previous.projectFromGit || !location || (!changed.some(([k]) => k === MAIN_AGENT) && previous.parts.main))
    const project = keep
      ? { project: previous.project, isTest: previous.isTest, projectFromGit: previous.projectFromGit }
      : resolveProject(location?.cwd ?? null, config.home, location?.gitBranch ?? null)
    // A failed upgrade keeps the old version, so that every part is read again next time.
    const schemaVersion = failed && previous ? previous.schemaVersion : SCHEMA_VERSION
    const summary: SessionSummary = { schemaVersion, id, ...project, parts }
    const json = JSON.stringify(summary)
    if (json !== JSON.stringify(previous)) {
      await writeAtomic(sessionFile(config.dataDir, id), json)
      result.written++
    }
    summaries.set(id, summary)
  }

  result.sessions = summaries.size
  for (const s of summaries.values()) {
    for (const p of Object.values(s.parts)) result.skippedLines += p.skippedLines
  }
  return result
}
