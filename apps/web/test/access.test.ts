// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { filters } from '../src/composables/filters'
import { session } from '../src/composables/session'
import { createAppRouter } from '../src/router'

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })

// A stand-in for the server and for Google's script.
let signedIn = false
let answer: (method: string, url: string) => Response | undefined
let google: (value: { credential: string }) => void
let requests: string[] = []

beforeEach(() => {
  signedIn = false
  answer = () => undefined
  requests = []
  Object.assign(session, { status: 'checking', clientId: '', reason: null })
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never
  window.google = {
    accounts: {
      id: {
        initialize: (options) => (google = options.callback),
        renderButton: (parent) => parent.append('Botón de Google'),
      },
    },
  }
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    requests.push(`${method} ${url}`)
    const special = answer(method, url)
    if (special) return special
    if (url === '/api/session') {
      if (method === 'GET') return json({ mode: 'cloud', clientId: 'invented', signedIn })
      signedIn = method === 'POST'
      return json({ ok: true })
    }
    if (!signedIn) return json({ error: 'unauthorized' }, 401)
    if (url === '/api/meta') return json({ sessionCount: 0, syncedAt: null, projects: [] })
    if (url.startsWith('/api/skills')) return json({ syncedAt: null })
    return json({ error: 'not-found' }, 404)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

async function open(path = '/skills') {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  const app = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await settle()
  return { app, router }
}
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await flushPromises()
    await new Promise((done) => setTimeout(done, 5))
  }
}

describe('access to the deployed copy', () => {
  it('asks to sign in before asking for any data, and returns to the same route', async () => {
    const { app, router } = await open()
    expect(app.get('h1').text()).toBe('Entra para ver tu panel')
    expect(app.find('nav').exists()).toBe(false)
    expect(requests).toEqual(['GET /api/session'])
    google({ credential: 'invented' })
    await settle()
    expect(app.find('nav').exists()).toBe(true)
    expect(app.text()).toContain('Cerrar sesión')
    expect(app.text()).toContain('Última sincronización: todavía ninguna.')
    expect(app.text()).toContain('Todavía no ha llegado ningún dato')
    expect(router.currentRoute.value.path).toBe('/skills')
    app.unmount()
  })

  it('shows the rejected address', async () => {
    answer = (method) => (method === 'POST' ? json({ error: 'forbidden-account', email: 'lucia@example.com' }, 403) : undefined)
    const { app } = await open()
    google({ credential: 'invented' })
    await settle()
    expect(app.get('h1').text()).toBe('Esta cuenta no tiene acceso')
    expect(app.text()).toContain('lucia@example.com')
    app.unmount()
  })

  it('removes the data when the session is closed or lost', async () => {
    signedIn = true
    const { app } = await open()
    filters.project = 'demo'
    await app.findAll('button.link').find((b) => b.text() === 'Cerrar sesión')!.trigger('click')
    await settle()
    expect(app.text()).toContain('Has cerrado la sesión.')
    expect(app.text()).not.toContain('sincronización')
    expect(filters.project).toBeNull()

    google({ credential: 'invented' })
    await settle()
    answer = (_method, url) => (url === '/api/meta' ? json({}, 401) : undefined)
    app.unmount()
    Object.assign(session, { status: 'checking', reason: null })
    const again = await open()
    expect(again.app.get('h1').text()).toBe('La sesión ha caducado')
    again.app.unmount()
  })

  it('asks for the data again on «Actualizar»', async () => {
    signedIn = true
    const { app } = await open()
    const asked = () => requests.filter((r) => r === 'GET /api/meta').length
    const before = asked()
    await app.findAll('button.link').find((b) => b.text() === 'Actualizar')!.trigger('click')
    await settle()
    expect(asked()).toBe(before + 1)
    app.unmount()
  })

  it('says that signing out failed and stays in', async () => {
    signedIn = true
    answer = (method) => (method === 'DELETE' ? json({}, 500) : undefined)
    const { app } = await open()
    await app.findAll('button.link').find((b) => b.text() === 'Cerrar sesión')!.trigger('click')
    await settle()
    expect(app.text()).toContain('No se ha podido cerrar la sesión.')
    expect(app.find('nav').exists()).toBe(true)
    app.unmount()
  })

  it('asks for nothing of Google on the local panel', async () => {
    delete window.google
    answer = (_method, url) =>
      url === '/api/session' ? json({ mode: 'local' }) : url === '/api/meta' ? json({ sessionCount: 0 }) : json({})
    const { app } = await open()
    expect(app.text()).not.toContain('Cerrar sesión')
    expect(document.querySelector('script[src*="google"]')).toBeNull()
    app.unmount()
  })
})
