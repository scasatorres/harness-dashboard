import { localDay, type SessionListRow } from '@harness-dashboard/shared'

export const titleOf = (session: { title: string | null }) => session.title || 'Sesión sin título'

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** Matches title or project, ignoring case and accents. */
export function searchSessions(rows: SessionListRow[], query: string): SessionListRow[] {
  const needle = plain(query.trim())
  return needle ? rows.filter((r) => plain(`${titleOf(r)} ${r.project}`).includes(needle)) : rows
}

/** True when part of the session falls outside the chosen period. */
export function startedBeforePeriod(row: SessionListRow): boolean {
  return !!row.startedAt && localDay(new Date(row.startedAt)) < row.periodFirstDay
}
