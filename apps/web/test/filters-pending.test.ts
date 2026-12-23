// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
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
    router.onError(() => {})
    filters.period = '7d'
    await router.push('/')
    const wrapper = mount(Root, { global: { plugins: [router] } })
    await flushPromises()

    await router.push('/agentes').catch(() => {})
    await flushPromises()
    filters.period = '30d'
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/?periodo=30d')
    wrapper.unmount()
  })
})
