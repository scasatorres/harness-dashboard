import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

let server: ChildProcess
let url: string

test.beforeAll(async ({}, info) => {
  const port = 4500 + info.parallelIndex
  url = `http://localhost:${port}`
  const up = () => fetch(`${url}/api/session`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${port} is in use`)
  server = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/cloud-server.ts', String(port)], {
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

/** Google's script, replaced: its button hands over the credential named in `window.__account`. */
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

async function open(page: Page, path = '/') {
  await page.route('https://accounts.google.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: STUB }),
  )
  await page.goto(url + path)
}
const google = (page: Page) => page.getByRole('button', { name: 'Iniciar sesión con Google' })
const userMenu = (page: Page) => page.getByRole('button', { name: 'Menú de usuario' })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Secciones' })

async function nothingShown(page: Page) {
  await expect(nav(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(/proyecto-secreto|Título cloud-1|US\$|Cuota/)
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}

for (const width of [375, 1280]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`access by keyboard, sign in and out at ${width}px, ${scheme}`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => /Content Security Policy/i.test(m.text()) && errors.push(m.text()))
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: scheme })
      await open(page, '/sesiones')
      await expect(page.getByRole('heading', { name: 'Entra para ver tu panel' })).toBeVisible()
      await expect(google(page)).toBeVisible()
      await nothingShown(page)
      await fits(page)
      await page.screenshot({ path: `e2e/.screens/access-${scheme}-${width}.png`, fullPage: true })

      for (let i = 0; i < 6 && !(await google(page).evaluate((e) => e === document.activeElement)); i++)
        await page.keyboard.press('Tab')
      await expect(google(page)).toBeFocused()
      await page.keyboard.press('Enter')

      await expect(page.getByRole('heading', { level: 1, name: 'Sesiones' })).toBeVisible()
      await expect(page).toHaveURL(`${url}/sesiones`)
      await expect(page.getByText('Título cloud-1').first()).toBeVisible()
      // Focus must not be lost when the button that had it disappears.
      await expect.soft(page.getByRole('main')).toBeFocused()
      console.log('focus after sign-in:', await page.evaluate(() => document.activeElement?.tagName))
      await fits(page)
      await page.screenshot({ path: `e2e/.screens/panel-${scheme}-${width}.png`, fullPage: true })

      await userMenu(page).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Cerrar sesión' }).focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText('Has cerrado la sesión.')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Entra para ver tu panel' })).toBeFocused()
      await expect(google(page)).toBeVisible()
      await nothingShown(page)
      expect((await page.request.get(`${url}/api/sessions`)).status()).toBe(401)
      await page.reload()
      await expect(google(page)).toBeVisible()
      await nothingShown(page)
      expect(errors).toEqual([])
    })
  }
}

test('another account is told so, sees nothing and can then use the right one', async ({ page }) => {
  await open(page)
  await page.evaluate(() => ((window as any).__account = 'other'))
  await google(page).click()
  await expect(page.getByRole('heading', { name: 'Esta cuenta no tiene acceso' })).toBeFocused()
  await expect(page.getByRole('alert')).toContainText('lucia.pruebas@example.com')
  await expect(page.locator('body')).not.toContainText('ana.pruebas')
  await nothingShown(page)
  await page.evaluate(() => ((window as any).__account = 'allowed'))
  await google(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
})

test('a session lost while the panel is open clears the data and keeps the route', async ({ page }) => {
  await open(page)
  await google(page).click()
  await nav(page).getByRole('link', { name: 'Sesiones' }).click()
  await expect(page.getByText('Título cloud-1').first()).toBeVisible()
  await page.context().clearCookies()
  await nav(page).getByRole('link', { name: 'Agentes' }).click()
  await expect(page.getByRole('heading', { name: 'La sesión ha caducado' })).toBeFocused()
  await nothingShown(page)
  await google(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible()
  await expect(page).toHaveURL(`${url}/agentes`)
})

test('a failed sign-out keeps the panel and says so', async ({ page }) => {
  await open(page)
  await google(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
  await page.route('**/api/session', (route) => route.abort())
  await userMenu(page).click()
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await expect(page.getByRole('alert')).toContainText('No se ha podido cerrar la sesión')
  await expect(nav(page)).toBeVisible()
})

// An ellipsis leaves the text in the page, so only the widths tell.
for (const [state, syncedAt] of [
  ['before the first delivery', null],
  ['with a delivery from a previous year', '2024-09-28T23:58:00'],
] as const) {
  test(`the whole time fits in the refresh button at 375px ${state}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.route('**/api/meta', async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      await route.fulfill({ response, json: response.ok() ? { ...body, syncedAt } : body })
    })
    await open(page)
    await google(page).click()
    const value = page.locator('.refresh b')
    await expect(value).toHaveText(syncedAt ? /2024/ : 'todavía ninguna')
    expect(await value.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
    // The narrowest width that still shows the icon.
    await page.setViewportSize({ width: 360, height: 800 })
    for (const part of await page.locator('.refresh b, .refresh small').all()) {
      expect(await part.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
    }
    await fits(page)
    await fits(page)
  })
}

test('a blocked Google script is explained and can be retried', async ({ page }) => {
  await page.route('https://accounts.google.com/**', (route) => route.abort())
  await page.goto(url)
  await expect(page.getByRole('alert')).toContainText('No se ha podido cargar el acceso de Google')
  await nothingShown(page)
  await page.unroute('https://accounts.google.com/**')
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: STUB }))
  await page.getByRole('button', { name: 'Reintentar' }).click()
  await expect(google(page)).toBeVisible()
})

test('the local panel has no login and asks nothing of third parties', async ({ page, baseURL }) => {
  const foreign: string[] = []
  page.on('request', (r) => !r.url().startsWith(baseURL!) && !r.url().startsWith('data:') && foreign.push(r.url()))
  for (const path of ['/', '/agentes', '/skills', '/sesiones']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // Open, so that a hidden option could not pass as absent.
    await userMenu(page).click()
    await expect(page.getByRole('radio', { name: 'Sistema' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Cerrar sesión|Google/ })).toHaveCount(0)
    await expect(page.locator('script[src*="google"]')).toHaveCount(0)
  }
  expect(foreign).toEqual([])
})
