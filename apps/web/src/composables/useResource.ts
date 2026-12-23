import { computed, onScopeDispose, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { ApiError, getJson } from '../lib/api'
import { isCloud } from './session'

export const REFRESH_MS = 60_000
/** The deployed copy receives data every minute, so it looks twice as often. */
export const CLOUD_REFRESH_MS = 30_000

export interface Resource<T> {
  data: T | null
  /** Set when the last request failed; `data` may still hold the previous answer. */
  error: ApiError | Error | null
  reload: () => Promise<void>
}

/**
 * Loads `url` and refreshes it every minute, or every 30 seconds on the deployed copy. With `keep`, the previous answer stays on
 * screen while a new URL loads; without it, only the answer of the current URL shows.
 */
export function useResource<T>(url: MaybeRefOrGetter<string | null>, { keep = true } = {}) {
  const answer = shallowRef<{ url: string; value: T } | null>(null)
  const error = shallowRef<Error | null>(null)
  let latest = 0

  async function reload() {
    const target = toValue(url)
    const request = ++latest
    if (target === null) return
    try {
      const value = await getJson<T>(target)
      if (request !== latest) return
      answer.value = { url: target, value }
      error.value = null
    } catch (cause) {
      if (request !== latest) return
      // Figures of other filters must not pass for the chosen ones.
      if (answer.value?.url !== target) answer.value = null
      error.value = cause as Error
    }
  }

  watch(
    () => toValue(url),
    () => {
      error.value = null
      void reload()
    },
    { immediate: true },
  )
  const timer = setInterval(() => void reload(), isCloud.value ? CLOUD_REFRESH_MS : REFRESH_MS)
  onScopeDispose(() => {
    latest++
    clearInterval(timer)
  })

  const data = computed(() => {
    const current = answer.value
    return current && (keep || current.url === toValue(url)) ? current.value : null
  })
  return { data, error, reload }
}

export type ResourceHandle<T> = ReturnType<typeof useResource<T>>
