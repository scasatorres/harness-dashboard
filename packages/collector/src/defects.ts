import { readFile } from 'node:fs/promises'
import type { DefectCounts, DefectLog, DefectRow } from '@harness-dashboard/shared'

const HEADER = 'fecha|proyecto|pr|coder|qa|origen'
const DID_NOT_WORK = '—'

function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replaceAll('\\|', '|').trim())
}

const isDelimiter = (line: string) => line.includes('-') && cellsOf(line).every((c) => /^:?-+:?$/.test(c))

/** Undefined when the cell is not valid. */
function countsOf(cell: string): DefectCounts | null | undefined {
  if (cell === DID_NOT_WORK) return null
  const match = /^(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4})$/.exec(cell)
  return match ? { blocking: Number(match[1]), important: Number(match[2]), minor: Number(match[3]) } : undefined
}

function isDate(day: string): boolean {
  const time = Date.parse(`${day}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(day)
}

/** A bare https address, also written as <address> or as a Markdown link. */
function prOf(cell: string): string | null {
  const address = /^\[[^\]]*\]\(([^)\s]+)\)$/.exec(cell)?.[1] ?? /^<(.*)>$/.exec(cell)?.[1] ?? cell
  // URL would also take "https:/host", which the cloud copy refuses.
  if (/\s/.test(address) || !/^https:\/\//i.test(address) || !URL.canParse(address)) return null
  const url = new URL(address)
  return url.protocol === 'https:' && !url.username && !url.password ? address : null
}

function rowOf(line: string): DefectRow | null {
  const cells = cellsOf(line)
  if (cells.length !== 6) return null
  const [date, project, link, coderCell, qaCell, origin] = cells as [string, string, string, string, string, string]
  const pr = prOf(link)
  const coder = countsOf(coderCell)
  const qa = countsOf(qaCell)
  if (!isDate(date) || !project || !pr || coder === undefined || qa === undefined) return null
  if (origin !== 'anotada' && origin !== 'reconstruida') return null
  return { date, project, pr, coder, qa, reconstructed: origin === 'reconstruida' }
}

/** The rows of the defect table of a note. The person edits it by hand. */
export function parseDefects(markdown: string): DefectLog {
  const lines = markdown.split(/\r?\n/)
  const log: DefectLog = { rows: [], skippedRows: 0 }
  let fenced = false
  let start = -1
  for (let i = 0; i < lines.length - 1 && start < 0; i++) {
    if (/^ {0,3}(```|~~~)/.test(lines[i]!)) fenced = !fenced
    else if (!fenced && cellsOf(lines[i]!).join('|').toLowerCase() === HEADER && isDelimiter(lines[i + 1]!)) {
      start = i + 2
    }
  }
  if (start < 0) return log

  // A blank line left by hand does not hide the rows after it, whether or not they start with a pipe.
  let interrupted = false
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!line) {
      interrupted = true
      continue
    }
    if (line.startsWith('#') || /^(```|~~~)/.test(line) || (interrupted && !line.startsWith('|') && !/^\d{4}-\d{2}-\d{2}$/.test(cellsOf(line)[0]!))) break
    // Another table starts here.
    if (interrupted && isDelimiter(lines[i + 1] ?? '')) break
    const row = rowOf(line)
    if (row) log.rows.push(row)
    else log.skippedRows++
  }
  return log
}

/** A missing note means no rows; null means it could not be read. */
export async function readDefectNote(path: string): Promise<DefectLog | null> {
  try {
    return parseDefects(await readFile(path, 'utf8'))
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? parseDefects('') : null
  }
}
