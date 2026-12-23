import type { Filters } from '@harness-dashboard/shared'
import { reactive } from 'vue'

export const DEFAULT_FILTERS: Filters = { period: '7d', project: null, includeTests: false }

/** Shared by the four screens while the panel is open. */
export const filters = reactive<Filters>({ ...DEFAULT_FILTERS })

export const PERIOD_LABEL = { '7d': '7 días', '30d': '30 días', all: 'Todo' } as const
export const PERIOD_PHRASE = { '7d': 'en 7 días', '30d': 'en 30 días', all: 'en total' } as const
