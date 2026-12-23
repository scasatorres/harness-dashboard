import type { Filters } from '@harness-dashboard/shared'
import { reactive, watch } from 'vue'
import { NavigationFailureType, START_LOCATION, isNavigationFailure, useRouter, type LocationQuery } from 'vue-router'

export const DEFAULT_FILTERS: Filters = { period: '7d', project: null, includeTests: false }

/** Shared by the four screens while the panel is open. */
export const filters = reactive<Filters>({ ...DEFAULT_FILTERS })

/** The period as the address writes it; the default one is not written. */
const PERIOD_PARAM: Record<Filters['period'], string> = { '7d': '7d', '30d': '30d', all: 'todo' }

/** Anything unknown, empty or repeated falls back to the default. */
export function parseFilters({ periodo, proyecto, pruebas }: LocationQuery): Filters {
  const periods = Object.keys(PERIOD_PARAM) as Filters['period'][]
  return {
    period: periods.find((p) => PERIOD_PARAM[p] === periodo) ?? DEFAULT_FILTERS.period,
    project: typeof proyecto === 'string' && proyecto ? proyecto : DEFAULT_FILTERS.project,
    includeTests: pruebas === '1',
  }
}

export function filtersQuery({ period, project, includeTests }: Filters): Record<string, string> {
  return {
    ...(period !== DEFAULT_FILTERS.period && { periodo: PERIOD_PARAM[period] }),
    ...(project !== null && { proyecto: project }),
    ...(includeTests && { pruebas: '1' }),
  }
}

/** A link that keeps the chosen filters. */
export const withCurrentFilters = (path: string) => ({ path, query: filtersQuery(filters) })

/**
 * Reads the filters from the address once, on load. From then on the address follows them, replacing the history
 * entry: going back changes the screen, never the filters. Call once, in the root component.
 */
export function useFiltersInUrl(): void {
  const router = useRouter()
  let read = false
  // Replacing the entry would cancel a navigation on its way, such as to a screen still being downloaded.
  let pending = false
  let latest = ''

  router.beforeEach((to) => {
    pending = true
    latest = to.fullPath
  })
  router.afterEach((_to, _from, failure) => {
    // A cancelled one was replaced by another, still on its way.
    if (isNavigationFailure(failure, NavigationFailureType.cancelled)) return
    pending = false
    write()
  })
  // A navigation that throws, such as a screen that cannot be downloaded, never reaches `afterEach`.
  router.onError((error, to) => {
    // The router only reports errors nobody listens for.
    console.error(error)
    if (to.fullPath !== latest) return
    pending = false
    write()
  })

  function write() {
    if (!read || pending) return
    const { path, query, hash } = router.currentRoute.value
    const wanted = filtersQuery(filters)
    const keys = Object.keys(wanted)
    if (Object.keys(query).length === keys.length && keys.every((key) => query[key] === wanted[key])) return
    void router.replace({ path, query: wanted, hash })
  }

  watch(
    router.currentRoute,
    (route) => {
      if (route === START_LOCATION) return
      if (!read) Object.assign(filters, parseFilters(route.query))
      read = true
      write()
    },
    { immediate: true },
  )
  watch(filters, write)
}

export const PERIOD_LABEL = { '7d': '7 días', '30d': '30 días', all: 'Todo' } as const
export const PERIOD_PHRASE = { '7d': 'en 7 días', '30d': 'en 30 días', all: 'en total' } as const
