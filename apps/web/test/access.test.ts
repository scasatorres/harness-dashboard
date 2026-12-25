// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../src/App.vue'
import { filters } from '../src/composables/filters'
import { session } from '../src/composables/session'
import { createAppRouter } from '../src/router'

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })

// A stand-in for the server and for Google's script.
let signedIn = false
let answer: (method: string, url: string) => Response | Promise<Response> | undefined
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
const signOutOption = (app: VueWrapper) => app.get('button.out')
const refresh = (app: VueWrapper) => app.get('header button.refresh')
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
    expect(app.find('button.refresh').exists()).toBe(false)
    expect(app.text()).not.toContain('Cerrar sesión')
    expect(app.findAll('input[name="theme"]')).toHaveLength(3)
    expect(requests).toEqual(['GET /api/session'])
    google({ credential: 'invented' })
    await settle()
    expect(app.find('nav').exists()).toBe(true)
    expect(app.text()).toContain('Cerrar sesión')
    expect(refresh(app).attributes('aria-label')).toBe('Actualizar. Última sincronización: todavía ninguna')
    expect(refresh(app).text()).toContain('todavía ninguna')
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
    await signOutOption(app).trigger('click')
    await settle()
    expect(app.text()).toContain('Has cerrado la sesión.')
    expect(app.text().toLowerCase()).not.toContain('sincronización')
    expect(app.find('button.refresh').exists()).toBe(false)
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

  it('asks for the data again on the refresh button', async () => {
    signedIn = true
    const { app } = await open()
    const asked = () => requests.filter((r) => r === 'GET /api/meta').length
    const before = asked()
    await refresh(app).trigger('click')
    expect(refresh(app).attributes('aria-busy')).toBe('true')
    await settle()
    expect(asked()).toBe(before + 1)
    expect(refresh(app).attributes('aria-busy')).toBeUndefined()
    app.unmount()
  })

  it('says that signing out failed, focuses the menu button and can retry', async () => {
    signedIn = true
    let fail = true
    let release = (_response: Response) => {}
    answer = (method) =>
      method === 'DELETE' && fail ? new Promise<Response>((done) => (release = done)) : undefined
    const { app } = await open()
    await signOutOption(app).trigger('click')
    expect(signOutOption(app).text()).toBe('Cerrando sesión…')
    release(json({}, 500))
    await settle()
    const notice = app.get('[role="alert"].signout-failed')
    expect(notice.text()).toContain('No se ha podido cerrar la sesión.')
    expect(document.activeElement).toBe(app.get('button.user').element)
    expect(signOutOption(app).text()).toBe('Cerrar sesión')
    expect(app.find('nav').exists()).toBe(true)

    fail = false
    await notice.get('button').trigger('click')
    await settle()
    expect(app.text()).toContain('Has cerrado la sesión.')
    app.unmount()
  })

  it('keeps the theme chosen in the menu', async () => {
    const { app } = await open()
    await app.get('input[name="theme"][value="dark"]').setValue(true)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('hd-theme')).toBe('dark')
    await app.get('input[name="theme"][value="system"]').setValue(true)
    expect(document.documentElement.dataset.theme).toBeUndefined()
    app.unmount()
  })

  it('shows the last collection on the local panel and nothing of Google', async () => {
    delete window.google
    let collectedAt: string | null = null
    answer = (_method, url) =>
      url === '/api/session'
        ? json({ mode: 'local' })
        : url === '/api/meta'
          ? json({ sessionCount: 0, collectedAt, projects: [] })
          : json({})
    const { app } = await open()
    expect(refresh(app).attributes('aria-label')).toBe('Actualizar. Última recogida: todavía ninguna')
    collectedAt = new Date().toISOString()
    await refresh(app).trigger('click')
    await settle()
    expect(refresh(app).attributes('aria-label')).toMatch(/^Actualizar\. Última recogida: .*\d\d:\d\d$/)
    expect(app.find('button.out').exists()).toBe(false)
    expect(app.findAll('input[name="theme"]')).toHaveLength(3)
    expect(document.querySelector('script[src*="google"]')).toBeNull()
    app.unmount()
  })

  // The firewall answers for the app when an address asks too much: no JSON.
  const limited = () => new Response('<!doctype html><title>Too Many Requests</title>', { status: 429 })

  it('stays signed in when the firewall limits the requests', async () => {
    signedIn = true
    const { app } = await open()
    answer = () => limited()
    await refresh(app).trigger('click')
    await settle()
    expect(session.status).toBe('signed-in')
    expect(session.reason).toBeNull()
    expect(app.find('nav').exists()).toBe(true)

    await signOutOption(app).trigger('click')
    await settle()
    expect(session.status).toBe('signed-in')
    expect(app.get('[role="alert"].signout-failed').text()).toContain('No se ha podido cerrar la sesión.')
    app.unmount()
  })

  it('does not take a limited sign-in for a rejected account', async () => {
    answer = (method) => (method === 'POST' ? limited() : undefined)
    const { app } = await open()
    google({ credential: 'invented' })
    await settle()
    expect(app.get('h1').text()).toBe('Entra para ver tu panel')
    expect(app.get('[role="alert"]').text()).toContain('No se ha podido iniciar la sesión.')
    app.unmount()
  })

  it('does not ask to sign in when the session check is limited', async () => {
    signedIn = true
    Object.defineProperty(window.location, 'hostname', { value: 'panel.example.com', configurable: true })
    answer = () => limited()
    const { app } = await open()
    expect(session.status).toBe('unreachable')
    expect(app.text()).not.toContain('Botón de Google')

    answer = () => undefined
    await app.get('main button.btn').trigger('click')
    await settle()
    expect(session.status).toBe('signed-in')
    app.unmount()
  })

  it('has no refresh button when the panel cannot be reached', async () => {
    answer = () => json({}, 500)
    Object.defineProperty(window.location, 'hostname', { value: 'panel.example.com', configurable: true })
    const { app } = await open()
    expect(app.text()).toContain('No se puede conectar con el panel')
    expect(app.find('button.refresh').exists()).toBe(false)
    expect(app.find('button.user').exists()).toBe(true)
    app.unmount()
  })
})
