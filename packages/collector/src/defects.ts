import type { DefectCounts, DefectFinders, DefectLog, DefectRow } from '@harness-dashboard/shared'
import { cellsOf, isDate, readNote, readTable } from './table'

const HEADER = 'fecha|proyecto|pr|coder|qa|origen'
/** With who found coder's serious defects and the review rounds. */
const LONG_HEADER = 'fecha|proyecto|pr|coder|qa|halla|rondas|origen'
const DID_NOT_WORK = '—'

/** Undefined when the cell is not valid. */
function countsOf(cell: string): DefectCounts | null | undefined {
  if (cell === DID_NOT_WORK) return null
  const match = /^(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4})$/.exec(cell)
  return match ? { blocking: Number(match[1]), important: Number(match[2]), minor: Number(match[3]) } : undefined
}

/** `qa/review/designer/CI/user`. Null when unknown; undefined when the cell is not valid. */
function findersOf(cell: string): DefectFinders | null | undefined {
  if (cell === DID_NOT_WORK) return null
  const match = /^(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4}) *\/ *(\d{1,4})$/.exec(cell)
  if (!match) return undefined
  const [qa, review, designer, ci, user] = match.slice(1).map(Number) as [number, number, number, number, number]
  return { qa, review, designer, ci, user }
}

/** Null when unknown; undefined when the cell is not valid. */
const roundsOf = (cell: string) => (cell === DID_NOT_WORK ? null : /^\d{1,4}$/.test(cell) ? Number(cell) : undefined)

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
  const foundBy = long ? findersOf(cells[5]!) : null
  const rounds = long ? roundsOf(cells[6]!) : null
  const pr = prOf(link)
  const coder = countsOf(coderCell)
  const qa = countsOf(qaCell)
  if (!isDate(date) || !project || !pr || coder === undefined || qa === undefined) return null
  if (foundBy === undefined || rounds === undefined) return null
  if (origin !== 'anotada' && origin !== 'reconstruida') return null
  return {
    date,
    project,
    pr,
    coder,
    qa,
    reconstructed: origin === 'reconstruida',
    ...(foundBy && { foundBy }),
    ...(rounds !== null && { rounds }),
  }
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
