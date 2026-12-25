import { readCatalog, readDefects, readLearnings, readQuota, readSummaries, readSummary } from '@harness-dashboard/collector'
import { hasActivity } from '@harness-dashboard/shared'
import type { SummaryStore } from './store'

export function fileStore(dataDir: string): SummaryStore {
  return {
    list: async () => (await readSummaries(dataDir)).filter(hasActivity),
    get: async (id) => {
      if (!/^[\w-]+$/.test(id)) return null
      const summary = await readSummary(dataDir, id)
      return summary && hasActivity(summary) ? summary : null
    },
    catalog: () => readCatalog(dataDir),
    quota: () => readQuota(dataDir),
    defects: () => readDefects(dataDir),
    learnings: () => readLearnings(dataDir),
  }
}
