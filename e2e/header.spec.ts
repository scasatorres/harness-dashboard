import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit, type Locator, type Page } from '@playwright/test'
import { expect, seedHome, startServer, test } from './fixtures'

// Acceptance tests of the header slice: single row, refresh, user menu, dropdowns, hover.

let cloud: ChildProcess
let cloudUrl: string

test.beforeAll(async ({}, info) => {
  const port = 4600 + info.parallelIndex
  cloudUrl = `http://localhost:${port}`
  const up = () => fetch(`${cloudUrl}/api/session`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${port} is in use`)
  cloud = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/cloud-server.ts', String(port)], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'ignore',
  })
  await expect.poll(up, { timeout: 15_000 }).toBe(true)
})
test.afterAll(async () => {
  const exited = new Promise((done) => cloud.once('exit', done))
  cloud.kill()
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

const userMenu = (page: Page) => page.getByRole('button', { name: 'Menú de usuario' })
const refresh = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Actualizar/ })
const signOut = (page: Page) => page.getByRole('button', { name: 'Cerrar sesión' })
const radio = (page: Page, name: string) => page.getByRole('radio', { name })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Secciones' })
const notice = (page: Page) => page.getByRole('alert').filter({ hasText: 'No se ha podido cerrar la sesión' })

async function openCloud(page: Page, path = '/') {
  await page.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: STUB }))
  await page.goto(cloudUrl + path)
}
async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Iniciar sesión con Google' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
  await expect(page.getByRole('main').getByText(/US\$/).first()).toBeVisible()
}
async function ready(page: Page, path: string) {
  await page.goto(path)
  await expect(page.getByRole('main').getByText(/US\$|Candidata/).filter({ visible: true }).first()).toBeVisible()
}
/** Fixes one field of /api/meta, keeping the rest of the real answer. */
async function patchMeta(page: Page, patch: () => object) {
  await page.route('**/api/meta', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), ...patch() } })
  })
}
const noScroll = async (page: Page, what = '') =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `horizontal scroll ${what}`).toBeLessThanOrEqual(0)
const box = async (locator: Locator) => (await locator.boundingBox())!
async function target(locator: Locator, what: string) {
  const b = await box(locator)
  expect.soft(Math.round(b.height), `${what} height`).toBeGreaterThanOrEqual(44)
  expect.soft(Math.round(b.width), `${what} width`).toBeGreaterThanOrEqual(44)
}
const todayAt = (hours: number, minutes: number) => {
  const d = new Date()
  d.setHours(hours, minutes, 0, 0)
  return d.toISOString()
}

/** Text that does not reach AA, blending translucent backgrounds (the hover one) over what is behind. */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (c: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = c
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const lum = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const rect = el.getBoundingClientRect()
      if (rect.width <= 1 || el.closest('option')) continue
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      const layers: number[][] = []
      for (let node: Element | null = el; node; node = node.parentElement) {
        const b = node.getBoundingClientRect()
        if (node !== el && !(x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)) continue
        const c = rgba(getComputedStyle(node).backgroundColor)
        if (c[3]! > 0) layers.push(c)
        if (c[3] === 255) break
      }
      let bg = rgba(getComputedStyle(document.body).backgroundColor)
      for (const c of layers.reverse()) bg = bg.map((v, i) => (i < 3 ? (c[i]! * c[3]! + v * (255 - c[3]!)) / 255 : 255))
      const style = getComputedStyle(el)
      const [a, b] = [lum(rgba(style.color)), lum(bg)].sort((p, q) => q - p)
      const ratio = (a! + 0.05) / (b! + 0.05)
      const size = parseFloat(style.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) bad.push(`${el.textContent!.trim().slice(0, 30)} ${ratio.toFixed(2)}`)
    }
    return bad
  })

async function contrastHovering(page: Page, targets: [string, Locator][]) {
  for (const [name, locator] of targets) {
    await locator.hover()
    await expect.soft.poll(() => lowContrast(page), { message: `contrast hovering ${name}` }).toEqual([])
  }
}

async function headerInOneRow(page: Page, width: number) {
  const middle = async (l: Locator) => (await box(l)).y + (await box(l)).height / 2
  const brand = page.getByRole('banner').getByRole('link', { name: /harness/i })
  const row = await middle(userMenu(page))
  for (const [name, l] of [['brand', brand], ['refresh', refresh(page)]] as const)
    expect(Math.abs((await middle(l)) - row), `${name} in the same row`).toBeLessThanOrEqual(6)
  expect((await box(brand)).x + (await box(brand)).width).toBeLessThanOrEqual((await box(refresh(page))).x)
  expect((await box(refresh(page))).x + (await box(refresh(page))).width).toBeLessThanOrEqual((await box(userMenu(page))).x)
  const sections = await box(nav(page))
  if (width === 375) expect(sections.y + sections.height, 'sections in the bottom bar').toBeGreaterThanOrEqual(page.viewportSize()!.height - 2)
  else for (const link of await nav(page).getByRole('link').all()) expect(Math.abs((await middle(link)) - row)).toBeLessThanOrEqual(6)
}

for (const width of [375, 760, 1280]) {
  test(`local header: one row, 44 px targets and no horizontal scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await ready(page, '/')
    await headerInOneRow(page, width)
    await noScroll(page)
    await target(refresh(page), 'refresh')
    await target(userMenu(page), 'menu button')
    for (const link of await nav(page).getByRole('link').all()) await target(link, 'section link')
    await userMenu(page).click()
    for (const name of ['Sistema', 'Claro', 'Oscuro']) await target(radio(page, name), name)
    await noScroll(page, 'with the menu open')
  })
}

test('local refresh shows the time of the last collection and reads the data again', async ({ page }) => {
  let collectedAt = todayAt(0, 7)
  await patchMeta(page, () => ({ collectedAt }))
  const asked: string[] = []
  page.on('request', (r) => r.url().includes('/api/') && asked.push(new URL(r.url()).pathname))
  await ready(page, '/')
  await expect(refresh(page)).toContainText('0:07')
  await expect(refresh(page)).toHaveAccessibleName(/Última recogida: .*0:07/)

  collectedAt = todayAt(0, 9)
  asked.length = 0
  await refresh(page).focus()
  await page.keyboard.press('Enter')
  await expect(refresh(page)).toContainText('0:09')
  await expect.poll(() => asked.filter((p) => p !== '/api/meta' && p !== '/api/session').length, { message: 'view data read again' }).toBeGreaterThan(0)
  expect(asked).toContain('/api/meta')
  await expect(refresh(page)).toBeFocused()
})

test('cloud: nothing requested before sign-in, then the refresh shows the last sync and reads again', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => r.url().includes('/api/') && asked.push(new URL(r.url()).pathname))
  await openCloud(page)
  await expect(page.getByRole('heading', { name: 'Entra para ver tu panel' })).toBeVisible()
  await expect(userMenu(page)).toBeVisible()
  await expect(refresh(page)).toHaveCount(0)
  expect(asked).toEqual(['/api/session'])

  await signIn(page)
  const { syncedAt } = await (await page.request.get(`${cloudUrl}/api/meta`)).json()
  const time = await page.evaluate((at) => new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }), syncedAt)
  await expect(refresh(page)).toContainText(time)
  await expect(refresh(page)).toHaveAccessibleName(new RegExp(`Última sincronización: .*${time}`))

  asked.length = 0
  await refresh(page).click()
  await expect.poll(() => asked.includes('/api/meta') && asked.some((p) => p !== '/api/meta' && p !== '/api/session')).toBe(true)
})

test('cloud: no refresh button when the panel cannot be reached', async ({}, info) => {
  // Loopback hosts are taken for the local panel, so the copy is visited under an invented name.
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP panel.example.com 127.0.0.1'] })
  try {
    const page = await browser.newPage({ locale: 'es-ES' })
    await page.route('**/api/session', (route) => route.abort())
    await page.goto(`http://panel.example.com:${4600 + info.parallelIndex}/`)
    await expect(page.getByRole('heading', { name: 'No se puede conectar con el panel' })).toBeVisible()
    await expect(userMenu(page)).toBeVisible()
    await expect(refresh(page)).toHaveCount(0)
  } finally {
    await browser.close()
  }
})

test('the user menu opens and closes with mouse, keyboard and Escape, returning focus', async ({ page }) => {
  await ready(page, '/')
  const button = userMenu(page)
  const system = radio(page, 'Sistema')
  const closed = async () => {
    await expect(system).toBeHidden()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
  }
  const opened = async () => {
    await expect(system).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
  }
  await closed()
  await button.click()
  await opened()
  await button.click()
  await closed()
  await button.click()
  await page.mouse.click(5, 300)
  await closed()

  for (const key of ['Enter', 'Space']) {
    await button.focus()
    await page.keyboard.press(key)
    await opened()
    await page.keyboard.press(key)
    await closed()
    await expect(button).toBeFocused()
    await page.keyboard.press(key)
    await opened()
    await page.keyboard.press('Tab')
    await expect(system).toBeFocused()
    await page.keyboard.press('Escape')
    await closed()
    await expect(button).toBeFocused()
  }
  await button.click()
  await radio(page, 'Claro').click()
  await page.keyboard.press('Escape')
  await closed()
  await expect(button).toBeFocused()
})

test('each theme chosen by keyboard or mouse persists after reload against the system one', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ colorScheme: 'light' })
  await ready(page, '/')
  const light = await background()

  await userMenu(page).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(radio(page, 'Oscuro')).toBeChecked()
  await expect.poll(background).not.toBe(light)
  const dark = await background()
  await page.reload()
  await expect.poll(background).toBe(dark)
  await userMenu(page).click()
  await expect(radio(page, 'Oscuro')).toBeChecked()

  await radio(page, 'Claro').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await expect.poll(background).toBe(light)

  await userMenu(page).click()
  await radio(page, 'Sistema').click()
  await page.reload()
  await expect.poll(background).toBe(dark)
})

const LONG = 'proyecto-inventado-con-un-nombre-larguisimo-que-no-cabe-en-ningun-desplegable-del-panel'
function seedLong(home: string) {
  seedHome(home)
  const dir = join(home, '.claude/projects', LONG)
  mkdirSync(dir, { recursive: true })
  const base = { timestamp: new Date(Date.now() - 3_600_000).toISOString(), cwd: `/home/nobody/${LONG}`, gitBranch: 'main', sessionId: 'larga' }
  const lines = [
    { ...base, type: 'user', message: { role: 'user', content: 'hola' } },
    { ...base, type: 'assistant', message: { id: 'larga-1', model: 'claude-opus-4-8', content: [], usage: { input_tokens: 1000, output_tokens: 100 } } },
  ]
  writeFileSync(join(dir, 'larga.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
}

/** The chevron is drawn inside the select's border, in room the text does not use. */
async function chevronInside(page: Page, select: Locator, what: string) {
  await expect(select).toBeVisible()
  const m = await select.evaluate((el) => {
    const s = el.getBoundingClientRect()
    const icon = el.parentElement!.querySelector('svg')
    const i = icon?.getBoundingClientRect()
    const style = getComputedStyle(el)
    return {
      appearance: style.appearance,
      padding: parseFloat(style.paddingRight),
      s: { left: s.left, right: s.right, top: s.top, bottom: s.bottom, height: s.height },
      i: i && { left: i.left, right: i.right, top: i.top, bottom: i.bottom, width: i.width },
    }
  })
  expect(m.appearance, `${what}: native arrow replaced`).toBe('none')
  expect(m.i, `${what}: has a chevron`).toBeTruthy()
  expect(m.i!.width).toBeGreaterThan(0)
  expect(m.i!.left, `${what}: chevron left`).toBeGreaterThan(m.s.left)
  expect(m.i!.right, `${what}: chevron inside the right border`).toBeLessThanOrEqual(m.s.right - 1)
  expect(m.i!.top).toBeGreaterThanOrEqual(m.s.top)
  expect(m.i!.bottom).toBeLessThanOrEqual(m.s.bottom)
  expect(m.padding, `${what}: room reserved for the chevron`).toBeGreaterThanOrEqual(m.s.right - m.i!.left)
  expect(m.s.height).toBeGreaterThanOrEqual(44)
  expect(m.s.right, `${what}: inside the screen`).toBeLessThanOrEqual(page.viewportSize()!.width)
}

async function chevrons(page: Page, url: string, engine: string) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    for (const [name, path, label] of [['resumen', '/', 'Proyecto'], ['agentes', '/agentes', 'Ordenar por'], ['skills', '/skills', 'Ordenar por']] as const) {
      await ready(page, url + path)
      const select = page.getByRole('combobox', { name: label })
      if (await select.isHidden()) await page.locator('main summary').first().click()
      if (label === 'Proyecto') await select.selectOption({ label: LONG })
      await chevronInside(page, select, `${engine} ${name} ${width}`)
      await noScroll(page, `${engine} ${name} ${width}`)
      await select.locator('..').screenshot({ path: `e2e/.screens/desplegable-${engine}-${name}-${width}.png` })
      if (label === 'Proyecto') await page.screenshot({ path: `e2e/.screens/desplegable-largo-${engine}-${width}.png`, fullPage: true })
    }
  }
}

test('dropdown chevrons stay inside the border with the longest project name (Chromium)', async ({ page }, info) => {
  const server = await startServer(4700 + info.parallelIndex, { seed: seedLong })
  try {
    await chevrons(page, server.url, 'chromium')
  } finally {
    await server.stop()
  }
})

test('dropdown chevrons stay inside the border with the longest project name (WebKit)', async ({}, info) => {
  test.skip(!existsSync(webkit.executablePath()), 'WebKit is not installed')
  const server = await startServer(4720 + info.parallelIndex, { seed: seedLong })
  const browser = await webkit.launch()
  try {
    await chevrons(await browser.newPage({ locale: 'es-ES' }), server.url, 'webkit')
  } finally {
    await browser.close()
    await server.stop()
  }
})

for (const scheme of ['light', 'dark'] as const) {
  const tema = scheme === 'light' ? 'claro' : 'oscuro'
  for (const width of [375, 1280]) {
    const shot = (page: Page, name: string, fullPage = true) =>
      page.screenshot({ path: `e2e/.screens/${name}-${tema}-${width}.png`, fullPage })

    test(`local hover, open menu and screens, ${scheme} at ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      for (const [name, path] of [['resumen', '/'], ['agentes', '/agentes'], ['skills', '/skills'], ['sesiones', '/sesiones']] as const) {
        await ready(page, path)
        await noScroll(page, name)
        await shot(page, `${name}-local`)
        const hover: [string, Locator][] = [['refresh', refresh(page)], ['menu button', userMenu(page)]]
        for (const link of await nav(page).getByRole('link').all()) hover.push(['section', link])
        const row = page.locator('main tbody tr, main li').filter({ visible: true }).first()
        if (await row.count()) hover.push([`${name} row`, row])
        await contrastHovering(page, hover)
      }
      await userMenu(page).click()
      await expect(radio(page, 'Sistema')).toBeVisible()
      await shot(page, 'menu-local', false)
      expect.soft(await lowContrast(page), 'menu open').toEqual([])
      await contrastHovering(page, ['Sistema', 'Claro', 'Oscuro'].map((n) => [n, radio(page, n)]))
    })

    test(`cloud access, menu, never synced and failed sign-out, ${scheme} at ${width}px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      await openCloud(page)
      await expect(page.getByRole('button', { name: 'Iniciar sesión con Google' })).toBeVisible()
      await shot(page, 'acceso')
      await userMenu(page).click()
      await expect(signOut(page)).toHaveCount(0)
      await shot(page, 'menu-acceso', false)
      // The Google button is a stand-in here: its colours say nothing about the app.
      expect.soft((await lowContrast(page)).filter((t) => !t.startsWith('Iniciar sesión con Google')), 'access menu').toEqual([])
      await page.keyboard.press('Escape')
      await signIn(page)
      await headerInOneRow(page, width)
      await noScroll(page)
      await shot(page, 'resumen-nube')
      for (const [name, label] of [['agentes', 'Agentes'], ['skills', 'Skills'], ['sesiones', 'Sesiones']] as const) {
        await nav(page).getByRole('link', { name: label }).click()
        await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible()
        await expect(page.getByRole('main').getByText(/US\$|Candidata|alpha/).filter({ visible: true }).first()).toBeVisible()
        await noScroll(page, name)
        await shot(page, `${name}-nube`)
      }
      await nav(page).getByRole('link', { name: 'Resumen' }).click()

      await userMenu(page).click()
      await target(signOut(page), 'Cerrar sesión')
      await shot(page, 'menu-nube', false)
      expect.soft(await lowContrast(page), 'cloud menu').toEqual([])
      await contrastHovering(page, [['Cerrar sesión', signOut(page)]])

      await page.route('**/api/session', (route) => (route.request().method() === 'DELETE' ? route.abort() : route.continue()))
      await signOut(page).click()
      await expect(notice(page)).toBeVisible()
      await expect(userMenu(page)).toBeFocused()
      await expect(nav(page)).toBeVisible()
      expect((await page.request.get(`${cloudUrl}/api/sessions`)).status(), 'session stays').toBe(200)
      const retry = notice(page).getByRole('button', { name: /Reintentar|Volver a intentarlo/ })
      await expect(retry).toBeVisible()
      await target(retry, 'retry')
      await noScroll(page, 'with the notice')
      await shot(page, 'fallo-salir')
      expect.soft(await lowContrast(page), 'notice').toEqual([])
      await contrastHovering(page, [['retry', retry]])

      // A retry that fails again keeps the notice; one that works signs out.
      await retry.focus()
      await page.keyboard.press('Enter')
      await expect(notice(page)).toBeVisible()
      await page.unroute('**/api/session')
      await notice(page).getByRole('button', { name: /Reintentar|Volver a intentarlo/ }).focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText('Has cerrado la sesión.')).toBeVisible()
      await expect(refresh(page)).toHaveCount(0)
      expect((await page.request.get(`${cloudUrl}/api/sessions`)).status()).toBe(401)

      // Before the first sync, and with an old one: the longest texts of the button.
      let syncedAt: string | null = null
      await patchMeta(page, () => ({ syncedAt }))
      await signIn(page)
      await expect(refresh(page)).toContainText('todavía ninguna')
      await expect(refresh(page)).toHaveAccessibleName(/Última sincronización: todavía ninguna/)
      await headerInOneRow(page, width)
      await noScroll(page, 'never synced')
      await shot(page, 'sin-sincronizar')
      syncedAt = '2026-09-28T23:58:00.000Z'
      await refresh(page).click()
      await expect(refresh(page)).toHaveAccessibleName(/sep/)
      await headerInOneRow(page, width)
      await noScroll(page, 'old sync')
    })
  }
}
