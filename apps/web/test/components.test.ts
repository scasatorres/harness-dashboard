import QuotaPanel from '../src/components/QuotaPanel.vue'
import { windowAt } from '../src/lib/quota'
// @vitest-environment happy-dom
import type { QuotaWindowState } from '@harness-dashboard/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import QuotaWindow from '../src/components/QuotaWindow.vue'
import { CLOUD_REFRESH_MS, REFRESH_MS, refreshNow, useResource, type ResourceHandle } from '../src/composables/useResource'
import { session } from '../src/composables/session'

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

describe('windowAt', () => {
  const current = {
    status: 'current' as const,
    usedPercentage: 42,
    freePercentage: 58,
    resetsAt: 1000,
    readAt: 100,
    windowSeconds: 800,
    elapsedPercentage: 25,
  }

  it('moves the elapsed part on, and shows the reset once it has passed', () => {
    expect(windowAt(current, 600)).toMatchObject({ status: 'current', elapsedPercentage: 50 })
    expect(windowAt(current, 1000)).toEqual({
      status: 'reset',
      lastUsedPercentage: 42,
      resetAt: 1000,
      readAt: 100,
      windowSeconds: 800,
    })
    expect(windowAt({ status: 'none' }, 600)).toEqual({ status: 'none' })
  })
})

describe('QuotaPanel', () => {
  afterEach(() => void vi.useRealTimers())

  it('counts down between answers and starts again from a new one', async () => {
    vi.useFakeTimers()
    const window = {
      status: 'current' as const,
      usedPercentage: 42,
      freePercentage: 58,
      resetsAt: 10_000,
      readAt: 1000,
      windowSeconds: 18_000,
      elapsedPercentage: 50,
    }
    const quota = (now: number) => ({ now, fiveHour: window, sevenDay: { status: 'none' as const } })
    const panel = mount(QuotaPanel, { props: { quota: quota(1000) } })
    const left = () => panel.findAllComponents(QuotaWindow)[0]!.props('now')
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(left()).toBe(1300)
    await panel.setProps({ quota: quota(5000) })
    expect(left()).toBe(5000)
    await vi.advanceTimersByTimeAsync(100 * 60_000)
    expect(panel.text()).toContain('Sin lectura desde el reinicio')
    panel.unmount()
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

  it('on the deployed copy looks every 15 minutes, only while visible, on return and on demand', async () => {
    vi.useFakeTimers()
    let visibility: DocumentVisibilityState = 'visible'
    const state = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ n: 1 }))))
    vi.stubGlobal('fetch', fetch)
    session.clientId = 'id.apps.googleusercontent.com'
    const show = (value: DocumentVisibilityState) => {
      visibility = value
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      const wrapper = mount(
        defineComponent({
          setup() {
            useResource('/api/meta')
            return () => null
          },
        }),
      )
      await vi.advanceTimersByTimeAsync(CLOUD_REFRESH_MS - 1)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(fetch).toHaveBeenCalledTimes(2)

      show('hidden')
      await vi.advanceTimersByTimeAsync(CLOUD_REFRESH_MS * 3)
      expect(fetch).toHaveBeenCalledTimes(2)
      show('visible')
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(3)

      refreshNow()
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(4)
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(5)

      wrapper.unmount()
      window.dispatchEvent(new Event('online'))
      show('visible')
      refreshNow()
      await vi.advanceTimersByTimeAsync(CLOUD_REFRESH_MS)
      expect(fetch).toHaveBeenCalledTimes(5)
    } finally {
      session.clientId = ''
      state.mockRestore()
    }
  })
})
