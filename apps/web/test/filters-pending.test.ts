// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { filters, useFiltersInUrl } from '../src/composables/filters'

const Screen = defineComponent({ render: () => h('div') })
const Root = defineComponent({
  setup() {
    useFiltersInUrl()
    return () => h('div')
  },
})

describe('a filter changed while a screen is still loading', () => {
  it('does not cancel the navigation and ends up in its address', async () => {
    let arrive = () => {}
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: Screen },
        { path: '/agentes', component: () => new Promise<typeof Screen>((done) => (arrive = () => done(Screen))) },
      ],
    })
    await router.push('/')
    const wrapper = mount(Root, { global: { plugins: [router] } })
    await flushPromises()

    void router.push('/agentes')
    await flushPromises()
    filters.period = '30d'
    await flushPromises()
    arrive()
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/agentes?periodo=30d')
    wrapper.unmount()
  })

  it('keeps writing the address after a screen fails to load', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: Screen },
        { path: '/agentes', component: () => Promise.reject(new Error('no se pudo descargar')) },
      ],
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    filters.period = '7d'
    await router.push('/')
    const wrapper = mount(Root, { global: { plugins: [router] } })
    await flushPromises()

    await router.push('/agentes').catch(() => {})
    await flushPromises()
    filters.period = '30d'
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/?periodo=30d')
    // Listening for the error must not silence it.
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ message: 'no se pudo descargar' }))
    logged.mockRestore()
    wrapper.unmount()
  })

  it('still waits for the latest screen when an earlier, replaced one fails', async () => {
    let fail = () => {}
    let arrive = () => {}
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: Screen },
        {
          path: '/agentes',
          component: () => new Promise<typeof Screen>((_done, no) => (fail = () => no(new Error('sin red')))),
        },
        { path: '/skills', component: () => new Promise<typeof Screen>((done) => (arrive = () => done(Screen))) },
      ],
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    filters.period = '7d'
    await router.push('/')
    const wrapper = mount(Root, { global: { plugins: [router] } })
    await flushPromises()

    void router.push('/agentes').catch(() => {})
    await flushPromises()
    void router.push('/skills')
    await flushPromises()
    fail()
    await flushPromises()
    filters.period = '30d'
    await flushPromises()
    arrive()
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/skills?periodo=30d')
    logged.mockRestore()
    wrapper.unmount()
  })
})
