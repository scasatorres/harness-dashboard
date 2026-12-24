import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { summary } from '../apps/api/test/support/cloud-fixtures'

// Acceptance tests of the filters in the URL on the deployed copy: access, sign-out and expiry.

let server: ChildProcess
let url: string

test.beforeAll(async ({}, info) => {
  const port = 4800 + info.parallelIndex
  url = `http://localhost:${port}`
  const up = () => fetch(`${url}/api/session`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${port} is in use`)
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/support/cloud-server.ts', String(port)], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'ignore',
  })
  await expect.poll(up, { timeout: 15_000 }).toBe(true)
  const sent = await fetch(`${url}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${'x'.repeat(40)}` },
    body: JSON.stringify({ catalog: { skills: ['alpha'], preloadedBy: {} }, sessions: [summary('cloud-2', 0, { project: 'otro-inventado' })], quota: [] }),
  })
  expect(sent.ok, `ingest ${sent.status}`).toBe(true)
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
    b.onclick = () => window.__callback({ credential: window.__account || 'allowed' })
    parent.append(b)
  },
} } }`

const SECRET = 'proyecto-secreto'
const FILTERS = { periodo: '30d', proyecto: SECRET, pruebas: '1' }
const SEARCH = new URLSearchParams(FILTERS).toString()
const google = (page: Page) => page.getByRole('button', { name: 'Iniciar sesión con Google' })
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name })
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const project = (page: Page) => page.getByRole('combobox', { name: 'Proyecto' })
const query = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams)

async function open(page: Page, path: string) {
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: STUB }))
  await page.goto(url + path)
}
async function controls(page: Page, filtered: boolean) {
  await expect(page.getByRole('radio', { name: filtered ? '30 días' : '7 días' })).toBeChecked()
  await expect(project(page).locator('option:checked')).toHaveText(filtered ? SECRET : 'Todos los proyectos')
  await expect(page.getByRole('switch', { name: 'Incluir pruebas' })).toBeChecked({ checked: filtered })
}
async function signedInFiltered(page: Page, path = '/sesiones') {
  await open(page, `${path}?${SEARCH}`)
  await google(page).click()
  await controls(page, true)
}
/** The session list and its detail have both arrived: no request is left to notice anything. */
async function loaded(page: Page) {
  await expect(page.getByRole('heading', { level: 2, name: 'Título cloud-1' })).toBeVisible()
  await expect(page.getByRole('article').getByRole('table').first()).toBeVisible()
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByText('Has cerrado la sesión.')).toBeVisible()
}
const noProjectInUrl = (page: Page) => expect.poll(() => decodeURIComponent(page.url())).not.toContain(SECRET)

for (const path of ['/', '/agentes', '/skills', '/sesiones', '/sesiones/cloud-1']) {
  test(`a filtered link opened signed out keeps its filters until sign-in: ${path}`, async ({ page }) => {
    await open(page, `${path}?${SEARCH}`)
    await expect(google(page)).toBeVisible()
    expect(query(page)).toEqual(FILTERS)
    await page.reload()
    await expect(google(page)).toBeVisible()
    expect(query(page)).toEqual(FILTERS)
    await google(page).click()
    await controls(page, true)
    expect(new URL(page.url()).pathname).toBe(path)
    expect(query(page)).toEqual(FILTERS)
    await page.reload()
    await controls(page, true)
    expect(query(page)).toEqual(FILTERS)
  })
}

test('a filtered link keeps its filters after first trying an account without access', async ({ page }) => {
  await open(page, `/sesiones?${SEARCH}`)
  await page.evaluate(() => ((window as any).__account = 'other'))
  await google(page).click()
  await expect(page.getByRole('heading', { name: 'Esta cuenta no tiene acceso' })).toBeVisible()
  expect(query(page)).toEqual(FILTERS)
  await page.evaluate(() => ((window as any).__account = 'allowed'))
  await google(page).click()
  await controls(page, true)
  expect(query(page)).toEqual(FILTERS)
})

for (const path of ['/', '/sesiones', '/sesiones/cloud-1']) {
  test(`signing out on ${path} clears the URL and signing in again shows defaults`, async ({ page }) => {
    await signedInFiltered(page, path)
    await signOut(page)
    await noProjectInUrl(page)
    expect(query(page)).toEqual({})
    await google(page).click()
    await controls(page, false)
    expect(query(page)).toEqual({})
  })
}

test('after signing out, a reload shows no project and signing in shows defaults', async ({ page }) => {
  await signedInFiltered(page)
  await signOut(page)
  await page.reload()
  await expect(google(page)).toBeVisible()
  await noProjectInUrl(page)
  await google(page).click()
  await controls(page, false)
})

test('after signing out, Back brings no project name back to the URL', async ({ page }) => {
  await signedInFiltered(page, '/')
  await nav(page, 'Agentes').click()
  await expect(heading(page, 'Agentes')).toBeVisible()
  await nav(page, 'Sesiones').click()
  await expect(heading(page, 'Sesiones')).toBeVisible()
  await signOut(page)
  await noProjectInUrl(page)
  await page.goBack()
  await expect(google(page)).toBeVisible()
  await noProjectInUrl(page)
  await google(page).click()
  await controls(page, false)
  await noProjectInUrl(page)
})

for (const [how, act] of [
  ['changing section', (page: Page) => nav(page, 'Agentes').click()],
  ['refreshing', (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Actualizar/ }).click()],
  ['changing a filter', (page: Page) => page.getByRole('radio', { name: 'Todo' }).click()],
] as const) {
  test(`a session that expires, noticed when ${how}, clears the URL and returns to defaults`, async ({ page }) => {
    await signedInFiltered(page)
    await loaded(page)
    await page.context().clearCookies()
    await act(page)
    await expect(page.getByRole('heading', { name: 'La sesión ha caducado' })).toBeVisible()
    await noProjectInUrl(page)
    expect(query(page)).toEqual({})
    await google(page).click()
    await controls(page, false)
    expect(query(page)).toEqual({})
  })
}

for (const how of ['signing out', 'the session expiring'] as const) {
  test(`no Back step brings the project name back after ${how}, also past a reload`, async ({ page }) => {
    await signedInFiltered(page, '/')
    await nav(page, 'Skills').click()
    await expect(heading(page, 'Skills')).toBeVisible()
    await nav(page, 'Agentes').click()
    await expect(heading(page, 'Agentes')).toBeVisible()
    await page.reload()
    await controls(page, true)
    await nav(page, 'Sesiones').click()
    await expect(heading(page, 'Sesiones')).toBeVisible()
    await loaded(page)
    if (how === 'signing out') await signOut(page)
    else {
      await page.context().clearCookies()
      await page.getByRole('banner').getByRole('button', { name: /^Actualizar/ }).click()
      await expect(page.getByRole('heading', { name: 'La sesión ha caducado' })).toBeVisible()
    }
    await noProjectInUrl(page)
    for (const path of ['/agentes', '/skills', '/']) {
      await page.goBack()
      await expect.poll(() => new URL(page.url()).pathname).toBe(path)
      await expect(google(page)).toBeVisible()
      await noProjectInUrl(page)
    }
    await google(page).click()
    await controls(page, false)
    await noProjectInUrl(page)
  })
}

test('a failed sign-out keeps the filters', async ({ page }) => {
  await signedInFiltered(page)
  await page.route('**/api/session', (route) => route.abort())
  await page.getByRole('button', { name: 'Menú de usuario' }).click()
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('alert')).toContainText('No se ha podido cerrar la sesión')
  await controls(page, true)
  expect(query(page)).toEqual(FILTERS)
})
