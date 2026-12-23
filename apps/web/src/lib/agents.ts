import { GENERIC_AGENT, MAIN_AGENT, type AgentRow } from '@harness-dashboard/shared'

export function agentName(row: { agent: string; isMain: boolean }): string {
  if (row.agent === GENERIC_AGENT) return 'Agente genérico'
  return row.isMain || row.agent === MAIN_AGENT ? 'Sesión principal' : row.agent
}

export interface RankItem {
  name: string
  costUsd: number
  share: number | null
  /** Breakdown shown under the item. */
  parts?: { name: string; costUsd: number; share: number | null }[]
}

/** Only priced rows take part in a ranking. */
export function agentRank(rows: AgentRow[]): RankItem[] {
  return rows.flatMap((r) => {
    if (r.costUsd === null) return []
    const parts = r.bySkill?.flatMap((s) =>
      s.costUsd === null ? [] : [{ name: s.label, costUsd: s.costUsd, share: s.sharePercentage }],
    )
    return [{ name: agentName(r), costUsd: r.costUsd, share: r.sharePercentage, ...(parts ? { parts } : {}) }]
  })
}

export type AgentSort = 'cost' | 'launches' | 'name'

export function sortAgents(rows: AgentRow[], sort: AgentSort): AgentRow[] {
  return [...rows].sort((a, b) => {
    if (sort === 'name') return agentName(a).localeCompare(agentName(b), 'es')
    if (sort === 'launches') return (b.launches ?? -1) - (a.launches ?? -1)
    return (b.costUsd ?? -1) - (a.costUsd ?? -1)
  })
}
