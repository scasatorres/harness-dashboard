import { spawn, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, startServer, test } from './fixtures'
import { LONG, put, seedLog, session } from './quality-seed'

// Acceptance tests of the Calidad screen. Everything here is invented.
// Figures use a narrow no-break space before the unit.
const text = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s'))

function seed(home: string) {
  seedLog(home)
  session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 4, qa: 1, 'pr-reviewer': 1, designer: 8 }, junk: true })
  session(home, { id: 'b', project: 'reservas', days: 2, agents: { coder: 2, qa: 2 } })
  session(home, { id: 'c', project: LONG, days: 20, agents: { coder: 2 } })
  session(home, { id: 'd', project: 'raro', days: 45, agents: { coder: 2, qa: 1 }, model: { qa: 'claude-inventado-9' } })
  session(home, { id: 'e', project: 'sin-agentes', days: 1, agents: {} })
  session(home, { id: 'f', project: 'scratch', cwd: '/private/tmp/scratch', days: 1, agents: { coder: 4 } })
}

const region = (page: Page, name: string) => page.getByRole('region', { name })
const state = (page: Page) => region(page, 'Estado de coder y qa')
const pending = (page: Page) => region(page, 'Pendiente de ti')
const defects = (page: Page) => region(page, 'Defectos por pull request')
const spend = (page: Page) => region(page, 'Gasto de calidad')
const byProject = (page: Page) => defects(page).getByRole('table', { name: 'Defectos graves y pull requests limpios por proyecto' })
const rows = (page: Page) => byProject(page).getByRole('row')
const period = (page: Page, name: string) => page.getByRole('radio', { name }).check({ force: true })
const project = (page: Page) => page.getByLabel('Proyecto')

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const cut = await page.locator('main, header').locator('*').evaluateAll((els) =>
    els.filter((el) => {
      if (!el.checkVisibility() || el.closest('svg') || el.closest('.vh') || el.closest('caption')) return false
      const box = el.getBoundingClientRect()
      if (box.width <= 1) return false
      return box.right > window.innerWidth + 1 || (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
    }).map((el) => `${el.tagName}.${el.className} ${el.textContent?.slice(0, 60)}`))
  expect(cut).toEqual([])
}

/** The header items share one line. */
async function oneLine(page: Page) {
  const boxes = await page.getByRole('banner').locator('a:visible, button:visible').evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1).map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })))
  const centres = boxes.map((b) => (b.top + b.bottom) / 2)
  expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(8)
  const sorted = [...boxes].sort((a, b) => a.left - b.left)
  for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.left).toBeGreaterThanOrEqual(sorted[i - 1]!.right - 1)
}

async function shots(page: Page, name: string, fullPage = true) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `e2e/.screens/calidad-${name}-${width}.png`, fullPage })
  }
}

const focused = (page: Page) => page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.textContent?.slice(0, 40)}`)

let server: Awaited<ReturnType<typeof startServer>>
const serve = (port: number, seeding: (home: string) => void) => {
  test.beforeAll(async ({}, info) => {
    server = await startServer(port + info.parallelIndex, { seed: seeding })
  })
  test.afterAll(async () => server?.stop())
}

test.describe('quality with data', () => {
  serve(4800, seed)
  const open = async (page: Page, query = '') => {
    await page.goto(`${server.url}/calidad${query}`)
    await expect(spend(page).getByRole('heading', { name: 'Construir' })).toBeVisible()
    await expect(byProject(page)).toBeVisible()
  }

  test('1: Calidad is in the navigation and fits from 375 px, header on one line from 760', async ({ page }) => {
    await page.goto(`${server.url}/`)
    const nav = page.getByRole('navigation', { name: 'Secciones' })
    await page.setViewportSize({ width: 375, height: 800 })
    await nav.getByRole('link', { name: 'Calidad' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Calidad' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Calidad' })).toHaveAttribute('aria-current', 'page')
    await expect(byProject(page)).toBeVisible()
    for (const width of [375, 759, 760, 900, 999, 1000, 1099, 1100, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(nav.getByRole('link', { name: 'Calidad' })).toBeInViewport()
      await noSideScroll(page)
      if (width >= 760) await oneLine(page)
    }
  })

  test('1: Agentes still works and shows no defects', async ({ page }) => {
    await page.goto(`${server.url}/agentes`)
    await expect(page.getByRole('heading', { name: 'Detalle de tokens' })).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'coder' }).first()).toBeVisible()
    await expect(page.locator('main')).not.toContainText(/defectos|sin anotar/i)
  })

  test('2: status and pending come first', async ({ page }) => {
    await open(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const agent of ['coder', 'qa']) await expect(state(page).getByRole('heading', { name: agent, exact: true })).toBeInViewport()
    await expect(state(page)).toContainText('Faltan datos')
    await expect(pending(page)).toContainText('Nada pendiente')
    const top = async (l: ReturnType<typeof state>) => (await l.boundingBox())!.y
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await top(state(page))).toBeLessThan(await top(defects(page)))
      expect(await top(pending(page))).toBeLessThan(await top(defects(page)))
      expect(await top(defects(page))).toBeLessThan(await top(spend(page)))
    }
    await shots(page, 'normal')
    await shots(page, 'primera-vista', false)
    await page.emulateMedia({ colorScheme: 'dark' })
    await shots(page, 'oscuro')
  })

  test('2: the links move focus to their block', async ({ page }) => {
    await open(page)
    const toc = page.getByRole('navigation', { name: 'En esta pantalla' })
    await toc.getByRole('link', { name: 'Gasto' }).press('Enter')
    await expect(page.locator('#cost-title')).toBeFocused()
    await toc.getByRole('link', { name: 'Defectos' }).press('Enter')
    await expect(page.locator('#defects-title')).toBeFocused()
    await state(page).getByRole('link', { name: 'Ver gráfico de qa' }).press('Enter')
    await expect(page.locator('#defects-qa')).toBeFocused()
  })

  test('3: clean percentage and table follow the period on the open screen', async ({ page }) => {
    await open(page)
    await expect(defects(page)).toContainText(text('57 % de pull requests limpios: 4 de 7'))
    await expect(rows(page)).toHaveCount(4)
    for (const [i, name, cells] of [[1, 'reservas', ['3', '3', 'no trabajó', text('2 (67 %)')]], [2, 'taller', ['4', '1', '1', text('2 (50 %)')]], [3, 'Total', ['7', '4', '1', text('4 (57 %)')]]] as const) {
      await expect(rows(page).nth(i).getByRole('rowheader')).toHaveText(name)
      await expect(rows(page).nth(i).getByRole('cell')).toHaveText([...cells])
    }
    await period(page, '30 días')
    await expect(page.getByRole('radio', { name: '30 días' })).toBeFocused()
    await expect(defects(page)).toContainText(text('67 % de pull requests limpios: 6 de 9'))
    await expect(rows(page)).toHaveCount(5)
    await expect(rows(page).filter({ hasText: LONG })).toContainText(text('2 (100 %)'))
    await period(page, 'Todo')
    await expect(defects(page)).toContainText(text('60 % de pull requests limpios: 6 de 10'))
    // Most serious defects first.
    await expect(rows(page).nth(1).getByRole('rowheader')).toHaveText('taller')
  })

  test('3: project filter, missing agent and a project without any pull request', async ({ page }) => {
    await open(page)
    await project(page).focus()
    await project(page).selectOption({ label: 'reservas' })
    await expect(defects(page)).toContainText(text('67 % de pull requests limpios: 2 de 3'))
    await expect(rows(page)).toHaveCount(2)
    await expect(rows(page).nth(1).getByRole('cell')).toHaveText(['3', '3', 'no trabajó', text('2 (67 %)')])
    await expect(project(page)).toBeFocused()
    // Its only pull request had neither coder nor qa: there is no percentage, not even 0 %.
    await project(page).selectOption({ label: 'sin-agentes' })
    await expect(byProject(page)).toHaveCount(0)
    await expect(defects(page)).not.toContainText(/\d\s%/)
    // A wider period could not show anything either.
    await expect(defects(page).getByRole('button', { name: 'Ver todo el periodo' })).toHaveCount(0)
    await shots(page, 'proyecto-sin-pr')
    await project(page).selectOption({ label: LONG })
    await expect(defects(page)).toContainText(/en (los últimos )?7 días/)
    await expect(byProject(page)).toHaveCount(0)
    await shots(page, 'periodo-vacio')
    // The last of the buttons with this name belongs to "Por proyecto".
    await defects(page).getByRole('button', { name: 'Ver todo el periodo' }).last().press('Enter')
    await expect(page.getByRole('radio', { name: 'Todo' })).toBeChecked()
    await expect(defects(page)).toContainText(text('100 % de pull requests limpios: 2 de 2'))
    expect(await focused(page)).not.toMatch(/^BODY/)
  })

  test('4: building against checking, by period', async ({ page }) => {
    await open(page)
    await expect(spend(page)).toContainText(text('62,50 US$ en 7 días'))
    await expect(spend(page)).toContainText(text('37,50 US$ 60 %'))
    await expect(spend(page)).toContainText(text('25,00 US$ 40 %'))
    await expect(spend(page)).toContainText(text('Por cada dólar construyendo, 0,67 comprobando'))
    await expect(spend(page)).toContainText(/No incluye designer, la sesión principal.*Codex/)
    await period(page, '30 días')
    await expect(spend(page)).toContainText(text('75,00 US$ en 30 días'))
    await expect(spend(page)).toContainText(text('Por cada dólar construyendo, 0,50 comprobando'))
  })

  test('4: unreadable log lines that can leave the spend short are warned about', async ({ page }) => {
    const warning = /Se ha omitido 1 línea ilegible en 1 sesión/
    await page.goto(`${server.url}/agentes`)
    await expect(page.locator('main'), 'the warning other screens give').toContainText(warning)
    await open(page)
    await shots(page, 'ilegibles')
    await expect(page.locator('main')).toContainText(warning)
  })

  test('4: a model without price is warned about and leaves no proportion', async ({ page }) => {
    await open(page)
    await period(page, 'Todo')
    await expect(spend(page)).toContainText('Inventado 9, sin precio')
    await expect(spend(page)).toContainText(text('1,1 M tokens quedan fuera'))
    await expect(spend(page)).toContainText(/sin contar lo que no tiene precio/)
    await expect(spend(page)).toContainText(/o más/)
    await expect(spend(page)).not.toContainText(/Por cada dólar/)
    await expect(spend(page)).toContainText(text('87,50 US$'))
    await shots(page, 'sin-precio')
    await project(page).selectOption({ label: 'raro' })
    await expect(spend(page)).toContainText('Inventado 9, sin precio')
    await expect(spend(page)).not.toContainText(text('0,00 US$'))
    await expect(spend(page)).not.toContainText(/Por cada dólar/)
    await shots(page, 'sin-precio-todo-el-comprobar')
  })

  test('4: with one side missing there is no proportion, and no spend is never 0', async ({ page }) => {
    await open(page, '?periodo=30d')
    await project(page).selectOption({ label: LONG })
    await expect(spend(page)).toContainText(text('12,50 US$ en 30 días'))
    await expect(spend(page)).toContainText('sin gasto')
    await expect(spend(page)).not.toContainText(/Por cada dólar/)
    await expect(spend(page)).not.toContainText(text('0,00 US$'))
    await shots(page, 'solo-construir')
    await project(page).selectOption({ label: 'sin-agentes' })
    await expect(spend(page)).not.toContainText(text('12,50 US$'))
    await expect(spend(page)).not.toContainText(/0,00|Por cada dólar|\b0\s%/)
    await shots(page, 'sin-gasto')
  })

  test('4: including tests changes the spend only', async ({ page }) => {
    await open(page)
    const before = await defects(page).innerText()
    const top = await state(page).innerText()
    await expect(page.getByText('«Incluir pruebas» solo cambia el gasto.')).toBeVisible()
    await page.getByRole('switch', { name: 'Incluir pruebas' }).check({ force: true })
    await expect(spend(page)).toContainText(text('87,50 US$ en 7 días'))
    await expect(spend(page)).toContainText(text('0,40 comprobando'))
    expect(await defects(page).innerText()).toBe(before)
    expect(await state(page).innerText()).toBe(top)
    await page.getByRole('switch', { name: 'Incluir pruebas' }).uncheck({ force: true })
    await expect(spend(page)).toContainText(text('62,50 US$ en 7 días'))
  })

  for (const [name, glob, broken, healthy] of [
    ['defects', '**/api/defects**', defects, spend],
    ['spend', '**/api/agents**', spend, defects],
  ] as const)
    test(`5: when ${name} fails the rest works and retry keeps focus`, async ({ page }) => {
      let fail = true
      await page.route(glob, (route) => (fail ? route.fulfill({ status: 500, json: { error: 'inventado' } }) : route.continue()))
      await page.goto(`${server.url}/calidad`)
      await expect(broken(page)).toContainText(/No se (ha|han) podido/)
      if (healthy === spend) await expect(spend(page)).toContainText(text('62,50 US$'))
      else {
        await expect(byProject(page)).toBeVisible()
        await expect(state(page)).toContainText('Faltan datos')
        await expect(pending(page)).toContainText('Nada pendiente')
      }
      if (name === 'defects') {
        await expect(state(page)).not.toContainText(/\b0\b|Faltan datos/)
        await expect(pending(page)).not.toContainText('Nada pendiente')
      }
      await shots(page, name === 'defects' ? 'error-defectos' : 'error-gasto')

      const retry = broken(page).getByRole('button', { name: 'Reintentar' })
      // A retry that fails again keeps the focus too.
      await retry.focus()
      const again = page.waitForResponse((r) => r.url().includes(`/api/${name === 'defects' ? 'defects' : 'agents'}`))
      await page.keyboard.press('Enter')
      await again
      await expect(retry).toBeVisible()
      await expect.poll(() => focused(page)).not.toMatch(/^BODY/)
      fail = false
      await retry.press('Enter')
      await expect(name === 'defects' ? byProject(page) : spend(page).getByRole('heading', { name: 'Construir' })).toBeVisible()
      await expect.poll(() => focused(page)).not.toMatch(/^BODY/)
    })

  test('5: loading is announced block by block', async ({ page }) => {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route(/\/api\/(defects|agents)/, async (route) => {
      await held
      await route.continue()
    })
    await page.goto(`${server.url}/calidad`)
    await expect(defects(page)).toContainText('Cargando')
    await expect(spend(page)).toContainText('Cargando')
    for (const block of [state(page), pending(page), defects(page), spend(page)])
      await expect(block).not.toContainText(/Nada pendiente|\d\s%|US\$/)
    await noSideScroll(page)
    await shots(page, 'cargando')
    release()
    await expect(byProject(page)).toBeVisible()
  })

  test('5: the whole screen failing', async ({ page }) => {
    await page.route(/\/api\/(defects|agents)/, (route) => route.fulfill({ status: 500, json: { error: 'inventado' } }))
    await page.goto(`${server.url}/calidad`)
    await expect(defects(page)).toContainText(/No se (ha|han) podido/)
    await expect(spend(page)).toContainText(/No se (ha|han) podido/)
    await noSideScroll(page)
    await shots(page, 'error')
  })

  test('1: long names and open table fit at 375 px', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(`${server.url}/calidad?periodo=todo`)
    await expect(rows(page).filter({ hasText: LONG })).toHaveCount(1)
    await defects(page).getByText('Ver como tabla').click()
    await expect(spend(page).getByRole('heading', { name: 'Construir' })).toBeVisible()
    await noSideScroll(page)
  })
})

test.describe('quality without a defect log', () => {
  serve(4820, (home) => session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 2, qa: 1 } }))

  test('3: the missing log is named, never 0, and the spend still shows', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(defects(page)).toContainText('Todavía no hay registro de defectos')
    await expect(defects(page)).not.toContainText(/\d\s%|limpios: 0/)
    await expect(state(page)).not.toContainText(/\b0\b/)
    await expect(pending(page)).not.toContainText('Nada pendiente')
    await expect(pending(page)).toContainText(/no se sabe qué pull requests faltan/)
    await expect(spend(page)).toContainText(text('0,50 comprobando'))
    await shots(page, 'sin-registro')
  })
})

test.describe('quality with unreadable log rows and unlogged pull requests', () => {
  serve(4840, (home) => {
    seedLog(home, [[1, 'taller', 1, '0/0/0', '—']])
    put(home, 'vault/Aprendizajes/Agentes/Defectos.md', '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n| ayer | rota | no | tres | — | anotada |\n')
    session(home, { id: 'a', project: 'taller', days: 2, agents: { coder: 1 } })
  })

  test('3: a log with only unreadable rows is warned about and shows no percentage', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(defects(page)).toContainText(/1 fila del registro no se puede leer/)
    await expect(defects(page)).not.toContainText(/\d\s%/)
    await shots(page, 'registro-ilegible')
  })
})

test.describe('cloud copy', () => {
  let cloud: ChildProcess
  let url: string
  test.beforeAll(async ({}, info) => {
    const port = 4860 + info.parallelIndex
    url = `http://localhost:${port}`
    const up = () => fetch(`${url}/api/session`).then(() => true, () => false)
    if (await up()) throw new Error(`port ${port} is in use`)
    cloud = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/support/cloud-server.ts', String(port)], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      stdio: 'ignore',
    })
    await expect.poll(up, { timeout: 15_000 }).toBe(true)
  })
  test.afterAll(async () => {
    if (!cloud || cloud.exitCode !== null) return
    const exited = new Promise((done) => cloud.once('exit', done))
    cloud.kill()
    await exited
  })

  test('1: header with "Sincronización" stays on one line and nothing scrolls sideways', async ({ page }) => {
    await page.route('https://accounts.google.com/**', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `window.google={accounts:{id:{initialize(o){window.__cb=o.callback},renderButton(p){const b=document.createElement('button');b.textContent='Iniciar sesión con Google';b.onclick=()=>window.__cb({credential:'allowed'});p.append(b)}}}}`,
    }))
    await page.goto(`${url}/calidad`)
    await page.getByRole('button', { name: 'Iniciar sesión con Google' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Calidad' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Actualizar.*sincronización/i })).toBeVisible()
    await expect(defects(page)).toContainText(/siguiente envío/)
    for (const width of [375, 760, 800, 900, 1000, 1099, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await noSideScroll(page)
      if (width >= 760) await oneLine(page)
      if (width === 760 || width === 1099) await page.screenshot({ path: `e2e/.screens/calidad-nube-cabecera-${width}.png` })
    }
    await shots(page, 'copia-nube')
  })
})
