import type { AgentRow } from '@harness-dashboard/shared'
import { describe, expect, it } from 'vitest'
import { qualitySpend } from '../src/lib/quality'

// Everything here is invented.
const agent = (name: string, costUsd: number | null, unpricedTokens = 0, models = ['claude-opus-4-8']): AgentRow => ({
  unpricedModels: unpricedTokens > 0 ? models : [],
  agent: name,
  isMain: false,
  launches: 1,
  models,
  sharePercentage: null,
  tokens: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
  totalTokens: unpricedTokens,
  costUsd,
  unpricedTokens,
})
describe('spend of building against checking', () => {
  it('adds coder against qa and pr-reviewer, and leaves the other agents out', () => {
    const spend = qualitySpend({
      agents: [agent('coder', 31.4), agent('qa', 9.8), agent('pr-reviewer', 6.1), agent('designer', 50), agent('main', 90)],
    })
    expect(spend.build.costUsd).toBeCloseTo(31.4)
    expect(spend.check.costUsd).toBeCloseTo(15.9)
    expect(spend.costUsd).toBeCloseTo(47.3)
    expect(spend.proportion).toMatchObject({ buildPercentage: 66, checkPercentage: 34 })
    expect(spend.proportion!.checkPerBuild).toBeCloseTo(0.506, 2)
  })

  it('flags a model without price and gives no proportion', () => {
    const spend = qualitySpend({
      agents: [agent('coder', 31.4), agent('qa', 9.8), agent('pr-reviewer', null, 1_200_000, ['modelo-nuevo-1'])],
    })
    expect(spend.unpriced).toEqual([{ agent: 'pr-reviewer', models: ['modelo-nuevo-1'], tokens: 1_200_000 }])
    expect(spend.proportion).toBeNull()
    expect(spend.check).toMatchObject({ partial: true, costUsd: 9.8 })
    expect(spend.check.agents[1]).toMatchObject({ agent: 'pr-reviewer', ran: true, costUsd: null })
  })

  it('never turns a side without any price into 0', () => {
    const spend = qualitySpend({ agents: [agent('coder', null, 10, ['modelo-nuevo-1'])] })
    expect(spend.build.costUsd).toBeNull()
    expect(spend.costUsd).toBeNull()
  })

  it('names only the models that left that agent without a price', () => {
    const spend = qualitySpend({
      agents: [
        { ...agent('qa', 9.8, 500, ['claude-opus-4-8', 'modelo-nuevo-1']), unpricedModels: ['modelo-nuevo-1'] },
        agent('coder', 4, 100),
      ],
    })
    expect(spend.unpriced.map((u) => u.models)).toEqual([['claude-opus-4-8'], ['modelo-nuevo-1']])
  })

  it('tells an agent that did not run from one that cost nothing', () => {
    const spend = qualitySpend({ agents: [agent('coder', 4)] })
    expect(spend.check).toMatchObject({ ran: false, costUsd: null, partial: false })
    expect(spend.proportion).toBeNull()
  })
})
