import { computed, onScopeDispose, ref, shallowRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { ApiError, getJson } from '../lib/api'
import { isCloud } from './session'

export const REFRESH_MS = 60_000
/**
 * The deployed copy receives data every 15 minutes, and every request wakes its
 * database: it only looks that often, and only while the page is visible.
 */
export const CLOUD_REFRESH_MS = 15 * 60_000

const requested = ref(0)
/** Reloads every resource on screen now. */
export const refreshNow = () => void requested.value++

/** Requests of any resource still waiting for their answer. */
export const pending = ref(0)

export interface Resource<T> {
  data: T | null
  /** Set when the last request failed; `data` may still hold the previous answer. */
  error: ApiError | Error | null
  reload: () => Promise<void>
}

/**
 * Loads `url` and refreshes it every minute. On the deployed copy: every 15 minutes while visible, when the page
 * comes back into view and on `refreshNow`. With `keep`, the previous answer stays on screen while a new URL
 * loads; without it, only the answer of the current URL shows.
 */
export function useResource<T>(url: MaybeRefOrGetter<string | null>, { keep = true } = {}) {
  const answer = shallowRef<{ url: string; value: T } | null>(null)
  const error = shallowRef<Error | null>(null)
  let latest = 0

  async function reload() {
    const target = toValue(url)
    const request = ++latest
    if (target === null) return
    pending.value++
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
    } finally {
      pending.value--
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
  const cloud = isCloud.value
  const hidden = () => cloud && document.visibilityState === 'hidden'
  const timer = setInterval(() => {
    if (!hidden()) void reload()
  }, cloud ? CLOUD_REFRESH_MS : REFRESH_MS)
  const onVisible = () => {
    if (!hidden()) void reload()
  }
  // Back from sleep, the first request may leave before the network is there.
  if (cloud) {
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
  }
  watch(requested, () => void reload())
  onScopeDispose(() => {
    latest++
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onVisible)
  })

  const data = computed(() => {
    const current = answer.value
    return current && (keep || current.url === toValue(url)) ? current.value : null
  })
  return { data, error, reload }
}

export type ResourceHandle<T> = ReturnType<typeof useResource<T>>
