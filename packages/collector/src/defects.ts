import type { DefectCounts, DefectLog, DefectRow } from '@harness-dashboard/shared'
import { cellsOf, isDate, readNote, readTable } from './table'

const HEADER = 'fecha|proyecto|pr|coder|qa|origen'
/** With who found each defect and the review rounds, which are not read yet. */
const LONG_HEADER = 'fecha|proyecto|pr|coder|qa|halla|rondas|origen'
const DID_NOT_WORK = '—'

/** Undefined when the cell is not valid. */
function countsOf(cell: string): DefectCounts | null | undefined {
  if (cell === DID_NOT_WORK) return null
  const match = /^(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4})$/.exec(cell)
  return match ? { blocking: Number(match[1]), important: Number(match[2]), minor: Number(match[3]) } : undefined
}

/** A bare https address, also written as <address> or as a Markdown link. */
function prOf(cell: string): string | null {
  const address = /^\[[^\]]*\]\(([^)\s]+)\)$/.exec(cell)?.[1] ?? /^<(.*)>$/.exec(cell)?.[1] ?? cell
  // URL would also take "https:/host", which the cloud copy refuses.
  if (/\s/.test(address) || !/^https:\/\//i.test(address) || !URL.canParse(address)) return null
  const url = new URL(address)
  return url.protocol === 'https:' && !url.username && !url.password ? address : null
}

function rowOf(line: string, long: boolean): DefectRow | null {
  const cells = cellsOf(line)
  if (cells.length !== (long ? 8 : 6)) return null
  const [date, project, link, coderCell, qaCell] = cells as [string, string, string, string, string]
  const origin = cells.at(-1)
  const pr = prOf(link)
  const coder = countsOf(coderCell)
  const qa = countsOf(qaCell)
  if (!isDate(date) || !project || !pr || coder === undefined || qa === undefined) return null
  if (origin !== 'anotada' && origin !== 'reconstruida') return null
  return { date, project, pr, coder, qa, reconstructed: origin === 'reconstruida' }
}

/** The rows of the defect table of a note. The person edits it by hand. */
export function parseDefects(markdown: string): DefectLog {
  const log: DefectLog = { rows: [], skippedRows: 0 }
  const table = readTable(markdown, [HEADER, LONG_HEADER], (cells) => /^\d{4}-\d{2}-\d{2}$/.test(cells[0]!))
  for (const line of table?.lines ?? []) {
    const row = rowOf(line, table!.header === LONG_HEADER)
    if (row) log.rows.push(row)
    else log.skippedRows++
  }
  return log
}

/** A missing note means no rows; null means it could not be read. */
export async function readDefectNote(path: string): Promise<DefectLog | null> {
  const text = await readNote(path)
  return text === null ? null : parseDefects(text)
}
