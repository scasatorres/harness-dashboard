import type { ChosenSkillRow, SkillRow, SkillStatus } from '@harness-dashboard/shared'

export const STATUS: Record<SkillStatus, { label: string; tone: 'ok' | 'review' | 'neutral' }> = {
  used: { label: 'Usada en 30 días', tone: 'ok' },
  candidate: { label: 'Candidata a revisar', tone: 'review' },
  unknown: { label: 'No se puede saber', tone: 'neutral' },
  insufficient: { label: 'Datos insuficientes', tone: 'neutral' },
  'not-installed': { label: 'No instalada', tone: 'neutral' },
}

/** What qualifies a skill's figures, shown under its name. */
export function skillNote(row: SkillRow): string | null {
  if (row.preloadedBy.length > 0) return `La precarga ${row.preloadedBy.join(', ')}: esos usos no dejan rastro`
  return row.installed && row.lastUsed === null ? 'Instalada, nunca usada' : null
}

export type SkillSort = 'most' | 'least' | 'name'

export function sortSkills(rows: ChosenSkillRow[], sort: SkillSort): ChosenSkillRow[] {
  return [...rows].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, 'es')
    if (sort === 'name') return byName
    return (sort === 'most' ? b.uses - a.uses : a.uses - b.uses) || byName
  })
}
