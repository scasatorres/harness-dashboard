// @vitest-environment happy-dom
import type { QuotaWindowState } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import QuotaWindow from '../src/components/QuotaWindow.vue'
import { REFRESH_MS, useResource, type ResourceHandle } from '../src/composables/useResource'

const NOW = 1_800_000_000
const show = (state: QuotaWindowState) => mount(QuotaWindow, { props: { window: 'fiveHour', state, now: NOW } }).text()

describe('quota window', () => {
  it('says there is no reading yet', () => {
    expect(show({ status: 'none' })).toContain('Sin lectura todavía')
  })
  it('never shows 0 % after a reset', () => {
    const text = show({ status: 'reset', lastUsedPercentage: 91, resetAt: NOW - 60, readAt: NOW - 600, windowSeconds: 18000 })
    expect(text).toContain('Sin lectura desde el reinicio')
    expect(text).toContain('91')
    expect(text).not.toMatch(/(^|\s)0\s%/)
  })
  it('shows use, time left and pace', () => {
    const text = show({
      status: 'current',
      usedPercentage: 42,
      freePercentage: 58,
      resetsAt: NOW + 8040,
      readAt: NOW,
      windowSeconds: 18000,
      elapsedPercentage: 55,
    })
    expect(text).toContain('42')
    expect(text).toContain('libre')
    expect(text).toContain('vas holgado')
  })
})

describe('useResource', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('refreshes every minute, keeps the last answer on failure and stops on unmount', async () => {
    vi.useFakeTimers()
    const ok = () => Promise.resolve(new Response(JSON.stringify({ n: 1 })))
    const fetch = vi.fn(ok)
    vi.stubGlobal('fetch', fetch)
    let resource!: ResourceHandle<{ n: number }>
    const wrapper = mount(
      defineComponent({
        setup() {
          resource = useResource<{ n: number }>('/api/meta')
          return () => null
        },
      }),
    )
    await flushPromises()
    expect(resource.data.value).toEqual({ n: 1 })

    fetch.mockImplementation(() => Promise.reject(new Error('down')))
    await vi.advanceTimersByTimeAsync(REFRESH_MS)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(resource.data.value).toEqual({ n: 1 })
    expect(resource.error.value).not.toBeNull()

    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})
