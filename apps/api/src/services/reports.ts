import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { SessionReport } from '@harness-dashboard/shared'

const REPORTS_DIR = 'Proyectos/claude-harness/Informes'

export async function vaultAvailable(vaultDir: string | null): Promise<boolean> {
  return !!vaultDir && !!(await stat(vaultDir).catch(() => null))?.isDirectory()
}

/** Reports of the vault that name this session in their `sesion` field. */
export async function findReports(vaultDir: string | null, sessionId: string): Promise<SessionReport[]> {
  if (!vaultDir) return []
  let files: string[]
  try {
    files = await readdir(join(vaultDir, REPORTS_DIR), { recursive: true })
  } catch {
    return []
  }
  const reports: SessionReport[] = []
  for (const file of files.filter((f) => f.endsWith('.md')).sort()) {
    const path = join(vaultDir, REPORTS_DIR, file)
    const text = await readFile(path, 'utf8').catch(() => null)
    if (text === null) continue
    const field = /^(?:- )?(?:sesion|Sesión):[ \t]*[`"']?([\w-]+)/m.exec(text)
    if (field?.[1] !== sessionId) continue
    reports.push({ file: relative(vaultDir, path), markdown: text.replace(/^---\n[\s\S]*?\n---\n/, '').trim() })
  }
  return reports
}
