import { describe, expect, it } from 'vitest'
import { noLearnings, type UsageSummary } from '@harness-dashboard/shared'
import type { SummaryStore } from '../../src/data/store'
import { createDashboard } from '../../src/services/dashboard'

const session = (id: string, project: string, isTest = false): UsageSummary => ({
  schemaVersion: 4,
  id,
  project,
  isTest,
  parts: {
    main: {
      agent: 'main',
      firstAt: '2026-03-10T10:00:00.000Z',
      lastAt: '2026-03-10T10:01:00.000Z',
      usage: [
        {
          day: '2026-03-10',
          model: 'claude-sonnet-5-6',
          longPrompt: false,
          usOnly: false,
          fast: false,
          webSearches: 0,
          input: 1000,
          cacheWrite5m: 0,
          cacheWrite1h: 0,
          cacheRead: 0,
          output: 0,
        },
      ],
      skills: [{ name: 'alpha', day: '2026-03-10', uses: 2 }],
      skippedLines: 0,
      aiTitle: 'Invented title',
      customTitle: null,
      prs: [],
      costState: null,
      foreignMessages: false,
    },
  },
})

const sessions = [session('one', 'zeta'), session('two', 'beta'), session('three', 'Pruebas', true)]

const store: SummaryStore = {
  list: async () => sessions,
  get: async (id) => sessions.find((s) => s.id === id) ?? null,
  catalog: async () => ({ skills: ['alpha'], preloadedBy: {} }),
  quota: async () => [],
  defects: async () => ({ rows: [], skippedRows: 0 }),
  learnings: async () => noLearnings(),
}

const all = { period: 'all', project: null, includeTests: false } as const
const options = { store, vaultDir: null, mandatorySkills: ['alpha'] }

describe('createDashboard', () => {
  it('describes what the store holds, without the test project', async () => {
    const meta = await createDashboard({ ...options, collectedAt: () => '2026-03-11T00:00:00.000Z' }).meta()
    expect(meta).toMatchObject({
      projects: ['beta', 'zeta'],
      sessionCount: 3,
      firstDay: '2026-03-10',
      vaultAvailable: false,
      hasQuotaReadings: false,
      collectedAt: '2026-03-11T00:00:00.000Z',
    })
    expect(meta).not.toHaveProperty('syncedAt')
  })

  it('applies the filters and the mandatory skills', async () => {
    const dashboard = createDashboard(options)
    expect((await dashboard.sessions(all)).sessions.map((s) => s.id).sort()).toEqual(['one', 'two'])
    expect((await dashboard.overview({ ...all, project: 'beta' })).total.totalTokens).toBe(1000)
    expect((await dashboard.agents({ ...all, includeTests: true })).total.totalTokens).toBe(3000)
    expect((await dashboard.skills(all)).mandatory).toMatchObject([{ name: 'alpha', uses: 4 }])
    expect((await dashboard.quota()).fiveHour).toEqual({ status: 'none' })
  })

  it('gives the detail of a session, or null without one', async () => {
    const dashboard = createDashboard(options)
    expect(await dashboard.session('one')).toMatchObject({
      id: 'one',
      title: 'Invented title',
      skills: [{ name: 'alpha', uses: 2, mandatory: true }],
      vaultAvailable: false,
      reports: [],
    })
    expect(await dashboard.session('missing')).toBeNull()
  })

  it('says in every response when data was last received', async () => {
    const at = '2026-03-12T08:00:00.000Z'
    const dashboard = createDashboard({ ...options, syncedAt: async () => at })
    const responses = [
      dashboard.meta(),
      dashboard.quota(),
      dashboard.overview(all),
      dashboard.agents(all),
      dashboard.skills(all),
      dashboard.sessions(all),
      dashboard.session('one'),
    ]
    for (const response of await Promise.all(responses)) expect(response).toHaveProperty('syncedAt', at)
  })
})
