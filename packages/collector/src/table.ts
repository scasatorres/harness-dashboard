import { readFile } from 'node:fs/promises'

/** Reading the Markdown tables of notes that people edit by hand. */

export function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replaceAll('\\|', '|').trim())
}

const isDelimiter = (line: string) => line.includes('-') && cellsOf(line).every((c) => /^:?-+:?$/.test(c))

export function isDate(day: string): boolean {
  const time = Date.parse(`${day}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(day)
}

/** Header cells are compared without case or accents. */
const plain = (cells: string[]) => cells.join('|').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * The first table of the note with one of the headers: which one, and the lines of its rows. Null without it.
 * `looksLikeRow` tells a row written without its leading pipe, after a blank line, from prose.
 */
export function readTable(
  markdown: string,
  headers: string[],
  looksLikeRow: (cells: string[], header: string) => boolean,
): { header: string; lines: string[] } | null {
  const lines = markdown.split(/\r?\n/)
  let fenced = false
  let start = -1
  let header = ''
  for (let i = 0; i < lines.length - 1 && start < 0; i++) {
    if (/^ {0,3}(```|~~~)/.test(lines[i]!)) fenced = !fenced
    else if (!fenced && isDelimiter(lines[i + 1]!)) {
      header = plain(cellsOf(lines[i]!))
      if (headers.includes(header)) start = i + 2
    }
  }
  if (start < 0) return null

  // A blank line left by hand does not hide the rows after it, whether or not they start with a pipe.
  const rows: string[] = []
  let interrupted = false
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!line) {
      interrupted = true
      continue
    }
    if (line.startsWith('#') || /^(```|~~~)/.test(line) || (interrupted && !line.startsWith('|') && !looksLikeRow(cellsOf(line), header))) break
    // Another table starts here.
    if (interrupted && isDelimiter(lines[i + 1] ?? '')) break
    rows.push(line)
  }
  return { header, lines: rows }
}

/** The text of a note, empty if it does not exist, or null if it cannot be read. */
export async function readNote(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? '' : null
  }
}
