// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { DEFAULT_FILTERS, filters, filtersQuery, parseFilters } from '../src/composables/filters'
import { session } from '../src/composables/session'
import { createAppRouter } from '../src/router'

describe('filters in the address', () => {
  it('reads them', () => {
    expect(parseFilters({ periodo: '30d', proyecto: 'demo', pruebas: '1' })).toEqual({
      period: '30d',
      project: 'demo',
      includeTests: true,
    })
    expect(parseFilters({ periodo: 'todo' }).period).toBe('all')
  })

  it('falls back to the default on anything unknown or malformed', () => {
    const defaults = { period: '7d', project: null, includeTests: false }
    expect(parseFilters({})).toEqual(defaults)
    expect(parseFilters({ periodo: '90d', proyecto: '', pruebas: 'si' })).toEqual(defaults)
    expect(parseFilters({ periodo: ['30d', 'todo'], proyecto: ['a', 'b'], pruebas: null })).toEqual(defaults)
  })

  it('writes only what is not the default', () => {
    expect(filtersQuery({ period: '7d', project: null, includeTests: false })).toEqual({})
    expect(filtersQuery({ period: 'all', project: 'demo', includeTests: true })).toEqual({
      periodo: 'todo',
      proyecto: 'demo',
      pruebas: '1',
    })
  })
})

describe('the panel and its address', () => {
  const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
  let signedIn = true
  let expired = false

  beforeEach(() => {
    signedIn = true
    expired = false
    Object.assign(session, { status: 'checking', clientId: '', reason: null })
    Object.assign(filters, DEFAULT_FILTERS)
    window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never
    window.google = { accounts: { id: { initialize() {}, renderButton() {} } } }
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === '/api/session') {
        if (init?.method === 'DELETE') signedIn = false
        return json({ mode: 'cloud', clientId: 'invented', signedIn })
      }
      if (!signedIn || expired) return json({ error: 'unauthorized' }, 401)
      if (url === '/api/meta') return json({ sessionCount: 0, syncedAt: null, projects: ['demo'] })
      return json({ syncedAt: null })
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await flushPromises()
      await new Promise((done) => setTimeout(done, 5))
    }
  }
  async function open(path: string) {
    const router = createAppRouter(createMemoryHistory())
    await router.push(path)
    const app = mount(App, { global: { plugins: [router] }, attachTo: document.body })
    await settle()
    const address = () => router.currentRoute.value.fullPath
    return { app, router, address }
  }
  const FULL = '?periodo=30d&proyecto=demo&pruebas=1'

  it('applies the link, and its own links keep the filters', async () => {
    const { app, address } = await open(`/skills${FULL}`)
    expect(filters).toEqual({ period: '30d', project: 'demo', includeTests: true })
    expect(address()).toBe(`/skills${FULL}`)
    const links = app.findAll('header a').map((a) => a.attributes('href'))
    expect(links).toEqual(['/', '/', '/agentes', '/skills', '/calidad', '/sesiones'].map((path) => path + FULL))
    app.unmount()
  })

  it('follows the filters without adding history, so going back changes only the screen', async () => {
    const { app, router, address } = await open('/skills')
    await router.push('/agentes')
    filters.period = '30d'
    await settle()
    expect(address()).toBe('/agentes?periodo=30d')
    router.back()
    await settle()
    expect(address()).toBe('/skills?periodo=30d')
    expect(filters.period).toBe('30d')
    filters.period = '7d'
    await settle()
    expect(address()).toBe('/skills')
    app.unmount()
  })

  it('drops what it does not know, a project among them', async () => {
    const { app, address } = await open('/skills?periodo=ayer&proyecto=no-existe&pruebas=1')
    expect(address()).toBe('/skills?pruebas=1')
    expect(filters.project).toBeNull()
    app.unmount()
  })

  it('keeps the query of an unknown path', async () => {
    const { app, address } = await open('/nada?periodo=30d')
    expect(address()).toBe('/?periodo=30d')
    app.unmount()
  })

  it('takes the project out of the address when the session is closed', async () => {
    const { app, address } = await open(`/skills${FULL}`)
    await app.get('button.out').trigger('click')
    await settle()
    expect(address()).toBe('/skills')
    expect(filters).toEqual(DEFAULT_FILTERS)
    app.unmount()
  })

  it('takes it out too when the session expires', async () => {
    expired = true
    const { app, address } = await open(`/skills${FULL}`)
    expect(app.get('h1').text()).toBe('La sesión ha caducado')
    expect(address()).toBe('/skills')
    app.unmount()
  })

  it('keeps the link while nobody has signed in yet', async () => {
    signedIn = false
    const { app, address } = await open(`/skills${FULL}`)
    expect(app.get('h1').text()).toBe('Entra para ver tu panel')
    expect(address()).toBe(`/skills${FULL}`)
    app.unmount()
  })
})
