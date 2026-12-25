import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

// What a user sees when the firewall answers 429, with a body that is not JSON,
// to the API of the deployed app. Everything here is invented.
// The deployed panel is not on a loopback name, and the web tells the two apart:
// the browser sees this one and every request is forwarded to the test server.
const url = 'https://panel.example.com'
let server: ChildProcess
let backend: string

test.beforeAll(async ({}, info) => {
  const port = 4540 + info.parallelIndex
  backend = `http://localhost:${port}`
  const up = () => fetch(`${backend}/api/session`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${port} is in use`)
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/support/cloud-server.ts', String(port)], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'ignore',
  })
  await expect.poll(up, { timeout: 15_000 }).toBe(true)
})
test.afterAll(async () => {
  const exited = new Promise((done) => server.once('exit', done))
  server.kill()
  await exited
})

const STUB = `window.google = { accounts: { id: {
  initialize(o) { window.__callback = o.callback },
  renderButton(parent) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = 'Iniciar sesión con Google'
    b.onclick = () => window.__callback({ credential: 'allowed' })
    parent.append(b)
  },
} } }`

const google = (page: Page) => page.getByRole('button', { name: 'Iniciar sesión con Google' })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Secciones' })
const link = (page: Page, name: string) => nav(page).getByRole('link', { name })
const refresh = (page: Page) => page.getByRole('button', { name: /^Actualizar/ })
const retry = (page: Page) => page.getByRole('button', { name: 'Reintentar' })
const title = (page: Page) => page.getByText('Título cloud-1').first()
const h1 = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

test.beforeEach(async ({ page }) => {
  await page.route(`${url}/**`, async (route) => {
    const request = route.request()
    const headers = await request.allHeaders()
    for (const name of Object.keys(headers)) if (name.startsWith(':') || name === 'host') delete headers[name]
    if (headers.origin) headers.origin = backend
    const response = await route.fetch({ url: request.url().replace(url, backend), headers, maxRedirects: 0 })
    await route.fulfill({ response })
  })
})

// Requests still being forwarded when a test ends are of no interest.
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }))

async function open(page: Page, path = '/') {
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: STUB }))
  return page.goto(url + path)
}
async function signIn(page: Page, path = '/') {
  await open(page, path)
  await google(page).click()
  await expect(nav(page)).toBeVisible()
}

/** Answers 429 to the API paths that match, until lifted. Counts what it turned away. */
async function limit(page: Page, match: (path: string, method: string) => boolean = () => true) {
  const state = { hits: 0, lift: () => Promise.resolve() }
  const pattern = `${url}/api/**`
  await page.route(pattern, (route) => {
    const request = route.request()
    if (!match(new URL(request.url()).pathname, request.method())) return route.fallback()
    state.hits++
    return route.fulfill({ status: 429, contentType: 'text/html', body: '<!doctype html><title>Too Many Requests</title>' })
  })
  state.lift = () => page.unroute(pattern)
  return state
}

async function stillSignedIn(page: Page) {
  await expect(google(page)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Entra para ver tu panel|La sesión ha caducado|no tiene acceso/ })).toHaveCount(0)
  await expect(page.getByText('Has cerrado la sesión.')).toHaveCount(0)
}
/** Asked from the page, with its cookie. */
const sessionKept = async (page: Page) =>
  expect(await page.evaluate(async () => (await fetch('/api/sessions')).status)).toBe(200)
/** Each part of a screen that failed offers its own retry. */
async function retryAll(page: Page) {
  await expect(async () => {
    if (await retry(page).count()) await retry(page).first().click()
    await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 8_000 })
}

test('a refresh answered 429 keeps the data and the session, and works again later', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page, '/sesiones')
  await expect(title(page)).toBeVisible()
  const limited = await limit(page)
  await refresh(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alert').first()).toContainText('No se han podido actualizar los datos')
  expect(limited.hits).toBeGreaterThan(0)
  await expect(title(page)).toBeVisible()
  await expect(refresh(page)).toBeFocused()
  await expect(refresh(page)).toBeEnabled()
  await stillSignedIn(page)
  await limited.lift()
  await refresh(page).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(title(page)).toBeVisible()
  await sessionKept(page)
  expect(errors).toEqual([])
})

for (const [name, heading] of [
  ['Sesiones', 'Sesiones'],
  ['Agentes', 'Agentes'],
  ['Skills', 'Skills'],
  ['Calidad', 'Calidad'],
] as const) {
  test(`opening ${name} while limited does not sign out, and retrying shows it`, async ({ page }) => {
    await signIn(page)
    await expect(h1(page, 'Resumen')).toBeVisible()
    const limited = await limit(page)
    await link(page, name).click()
    await expect(h1(page, heading)).toBeVisible()
    await expect(page.getByRole('alert').first()).toBeVisible()
    expect(limited.hits).toBeGreaterThan(0)
    await stillSignedIn(page)
    await limited.lift()
    await retryAll(page)
    await expect(h1(page, heading)).toBeVisible()
    await stillSignedIn(page)
    await sessionKept(page)
  })
}

test('changing the period while limited does not sign out', async ({ page }) => {
  await signIn(page)
  await expect(page.getByRole('region', { name: /Cifras clave/ })).toBeVisible()
  const limited = await limit(page)
  await page.getByRole('radio', { name: '30 días' }).click()
  await expect(page.getByRole('alert').first()).toBeVisible()
  await stillSignedIn(page)
  await limited.lift()
  await retryAll(page)
  await expect(page.getByRole('heading', { name: 'Cifras clave en 30 días' })).toBeVisible()
  await sessionKept(page)
})

test('the static web loads while the whole API is limited, and recovers without signing in again', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await signIn(page, '/sesiones')
  await expect(title(page)).toBeVisible()
  const limited = await limit(page)
  const response = await page.reload()
  expect(response!.status()).toBe(200)
  await expect(link(page, 'Resumen')).toBeVisible()
  await expect(h1(page, 'Sesiones')).toBeVisible()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(limited.hits).toBeGreaterThan(0)
  await stillSignedIn(page)
  await limited.lift()
  await retry(page).click()
  await expect(title(page)).toBeVisible()
  await stillSignedIn(page)
  // Still the deployed panel: it can be signed out of.
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
  expect(errors).toEqual([])
})

test('a first visit while limited shows the web and offers the sign-in afterwards', async ({ page }) => {
  const limited = await limit(page)
  const response = await open(page)
  expect(response!.status()).toBe(200)
  await expect(page.getByRole('alert')).toBeVisible()
  await limited.lift()
  await retry(page).click()
  await expect(google(page)).toBeVisible()
})

test('only the session check limited on reload leaves a panel that can still be signed out of', async ({ page }) => {
  await signIn(page)
  const limited = await limit(page, (path) => path === '/api/session')
  await page.reload()
  await expect(link(page, 'Resumen')).toBeVisible()
  await expect.poll(() => limited.hits).toBeGreaterThan(0)
  await stillSignedIn(page)
  await limited.lift()
  // Either the panel or a way to retry; after it, the deployed panel in full.
  await expect(retry(page).or(page.getByRole('region', { name: /Cifras clave/ })).first()).toBeVisible()
  if (await retry(page).count()) await retry(page).first().click()
  await expect(page.getByRole('region', { name: /Cifras clave/ })).toBeVisible()
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
})

test('a sign-out answered 429 does not claim to have signed out', async ({ page }) => {
  await signIn(page)
  const limited = await limit(page, (path, method) => path === '/api/session' && method === 'DELETE')
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('alert')).toContainText('No se ha podido cerrar la sesión')
  expect(limited.hits).toBe(1)
  await expect(nav(page)).toBeVisible()
  await stillSignedIn(page)
  await sessionKept(page)
})

test('a sign-in answered 429 says so and works once lifted', async ({ page }) => {
  await open(page)
  await expect(google(page)).toBeVisible()
  const limited = await limit(page)
  await google(page).click()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(limited.hits).toBeGreaterThan(0)
  await expect(nav(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('proyecto-secreto')
  await limited.lift()
  await expect(google(page).or(retry(page)).first()).toBeVisible()
  if (!(await google(page).count())) await retry(page).click()
  await google(page).click()
  await expect(h1(page, 'Resumen')).toBeVisible()
})
