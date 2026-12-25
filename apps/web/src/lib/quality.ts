import type { AgentsResponse } from '@harness-dashboard/shared'

const BUILDERS = ['coder']
const CHECKERS = ['qa', 'pr-reviewer']

export interface AgentSpend {
  agent: string
  /** False when it has no usage in the figures. */
  ran: boolean
  /** Of what has a price; null if it did not run or nothing of it has one. */
  costUsd: number | null
  unpricedTokens: number
}

export interface SpendSide {
  agents: AgentSpend[]
  ran: boolean
  /** Of what has a price; null if it did not run or nothing of it has one. */
  costUsd: number | null
  /** Some of it has no price, so `costUsd` falls short. */
  partial: boolean
}

export interface QualitySpend {
  build: SpendSide
  check: SpendSide
  costUsd: number | null
  unpriced: { agent: string; models: string[]; tokens: number }[]
  /** Null if a price is missing or one of the sides has no cost. */
  proportion: { buildPercentage: number; checkPercentage: number; checkPerBuild: number } | null
}

const sum = (costs: (number | null)[]) => {
  const known = costs.filter((c) => c !== null)
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0)
}

/** What building costs against checking it. */
export function qualitySpend({ agents, unpricedModels }: Pick<AgentsResponse, 'agents' | 'unpricedModels'>): QualitySpend {
  const side = (names: string[]): SpendSide => {
    const list = names.map((agent): AgentSpend => {
      const row = agents.find((a) => a.agent === agent)
      return { agent, ran: !!row, costUsd: row?.costUsd ?? null, unpricedTokens: row?.unpricedTokens ?? 0 }
    })
    return {
      agents: list,
      ran: list.some((a) => a.ran),
      costUsd: sum(list.map((a) => a.costUsd)),
      partial: list.some((a) => a.unpricedTokens > 0),
    }
  }
  const build = side(BUILDERS)
  const check = side(CHECKERS)
  const costUsd = sum([build.costUsd, check.costUsd])
  const noPrice = new Set(unpricedModels.map((m) => m.model))
  const unpriced = [...build.agents, ...check.agents]
    .filter((a) => a.unpricedTokens > 0)
    .map(({ agent, unpricedTokens }) => ({
      agent,
      models: agents.find((a) => a.agent === agent)!.models.filter((m) => noPrice.has(m)),
      tokens: unpricedTokens,
    }))

  let proportion: QualitySpend['proportion'] = null
  if (unpriced.length === 0 && build.costUsd && check.costUsd) {
    // The second is what is left, so both add up to 100 once rounded.
    const buildPercentage = Math.round((build.costUsd / (build.costUsd + check.costUsd)) * 100)
    proportion = { buildPercentage, checkPercentage: 100 - buildPercentage, checkPerBuild: check.costUsd / build.costUsd }
  }
  return { build, check, costUsd, unpriced, proportion }
}
