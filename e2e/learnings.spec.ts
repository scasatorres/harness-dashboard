import { execFileSync } from 'node:child_process'
import { chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, startServer, test } from './fixtures'
import { put, session } from './quality-seed'

// Acceptance tests of the learnings part of the Calidad screen. Everything here is invented.
const DATED = '| Lección | Ámbito | Veces | Proyectos | Desde | Repetida | Estado |\n|---|---|---|---|---|---|---|'
const SHORT = '| Lección | Ámbito | Veces | Proyectos | Estado |\n|---|---|---|---|---|'
const ROUTES = '| Situación | Ruta | Resultado | Veces | Proyectos | Estado |\n|---|---|---|---|---|---|'
const CODER = 'vault/Aprendizajes/Agentes/coder.md'
const QA = 'vault/Aprendizajes/Agentes/qa.md'
const ENRUTADO = 'vault/Aprendizajes/Enrutado.md'
const WORD = 'identificadorlarguisimosinespacios'.repeat(4)

const row = (text: string, added = '', repeated = '', state = 'activa', project = 'taller', times = 1, scope = 'general') =>
  `| ${text} | ${scope} | ${times} | ${project} | ${added} | ${repeated} | ${state} |`

/** coder: 9 active (2 failing) + 2 reinforced + 3 retired = 11 loaded. qa: 2 loaded. */
function seed(home: string) {
  session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 2, qa: 1 } })
  session(home, { id: 'b', project: 'reservas', days: 2, agents: { coder: 1 } })
  put(home, CODER, ['# coder', '', DATED,
    row('Antigua sin repetir', '2026-02-01', '', 'activa', 'reservas'),
    row('Sin fecha de alta conocida'),
    row('Falla en el taller', '2026-02-01', '2026-03-05', 'activa', 'taller', 4, 'Playwright'),
    row('Reforzada que se repitió', '2026-03-10', '2026-03-11', 'reforzada', 'taller', 3),
    row('Reciente sin repetir', '2026-03-10', '', 'activa', 'taller', 2),
    row('Retirada que se repitió', '2026-03-10', '2026-03-12', 'retirada'),
    row('Falla en reservas', '2026-03-10', '2026-03-15', 'activa', 'reservas', 2),
    ...[1, 2, 3, 4].map((i) => row(`Relleno ${i}`, '2026-01-15')),
    row(`Lección larga ${WORD} ${'con muchas palabras seguidas '.repeat(12)}FINAL`, '2026-01-15', '', 'reforzada', 'taller', 1, WORD),
    row('Retirada dos', '2026-01-15', '', 'retirada'),
    row('Retirada tres', '', '', 'retirada'),
    ''].join('\n'))
  put(home, QA, [SHORT, '| Prueba el caso vacío | general | 3 | taller | activa |', '| Cubre el error | general | 1 | reservas | reforzada |', ''].join('\n'))
  put(home, ENRUTADO, [ROUTES,
    `| Falla la integración ${WORD} | depurar y luego coder | Resuelto | 5 | taller | confirmado |`,
    '| Pantalla nueva | designer antes que coder | Sin rehacer | 3 | reservas | confirmado |',
    '| Cambio de una línea | sesión principal | Sin defectos | 2 | taller | observado |',
    '| Refactor grande | plan por partes | Sin graves | 7 | taller | norma |',
    '| Ruta mala | todo a la vez | Rehecho | 1 | taller | descartado |',
    ''].join('\n'))
}

const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name })
const learn = (page: Page) => region(page, /^Aprendizajes/)
const pending = (page: Page) => region(page, 'Pendiente de ti')
const agent = (page: Page, name: string) => learn(page).getByRole('group', { name, exact: true })
const lessons = (page: Page, name: string) => agent(page, name).locator('details:has(> summary dl), li > details')
const item = (page: Page, text: string) => learn(page).locator('li > details').filter({ hasText: text })
const SHOTS = '/private/tmp/claude-501/s/627466778343/scratchpad/shots'

async function shots(page: Page, name: string) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `${SHOTS}/calidad-${name}-${width}.png`, fullPage: true })
    await page.screenshot({ path: `e2e/.screens/calidad-aprendizajes-${name}-${width}.png`, fullPage: true })
  }
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const cut = await page.locator('main').locator('*').evaluateAll((els) =>
    els.filter((el) => {
      if (!el.checkVisibility() || el.closest('svg') || el.closest('.vh') || el.closest('caption')) return false
      const box = el.getBoundingClientRect()
      if (box.width <= 1) return false
      return box.right > window.innerWidth + 1 || (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
    }).map((el) => `${el.tagName}.${el.className} ${el.textContent?.slice(0, 60)}`))
  expect(cut).toEqual([])
}

const openAll = (page: Page) => page.locator('main details').evaluateAll((els) => els.forEach((e) => ((e as HTMLDetailsElement).open = true)))

let server: Awaited<ReturnType<typeof startServer>>
const serve = (port: number, seeding: (home: string) => void) => {
  test.beforeAll(async ({}, info) => {
    server = await startServer(port + info.parallelIndex, { seed: seeding })
  })
  test.afterAll(async () => server?.stop())
}

test.describe('learnings', () => {
  serve(4900, seed)
  const open = async (page: Page, query = '') => {
    await page.goto(`${server.url}/calidad${query}`)
    await expect(agent(page, 'coder')).toBeVisible()
  }

  test('1: active lessons of 20, state, times and dates', async ({ page }) => {
    await open(page)
    await expect(agent(page, 'coder')).toContainText('11 activas de 20')
    await expect(agent(page, 'qa')).toContainText('2 activas de 20')
    const failing = item(page, 'Falla en el taller')
    await openAll(page)
    for (const value of ['Activa', 'Playwright', '4 veces', 'taller', /1 feb/, /5 mar/]) await expect(failing).toContainText(value)
    await expect(item(page, 'Reforzada que se repitió')).toContainText('Reforzada')
    await expect(item(page, 'Reforzada que se repitió')).not.toContainText(/No funciona/)
    await expect(item(page, 'Retirada que se repitió')).toContainText('Retirada')
    await expect(item(page, 'Retirada que se repitió')).not.toContainText(/No funciona/)
    await expect(item(page, 'Sin fecha de alta conocida')).toContainText('sin fecha')
    await expect(item(page, 'Prueba el caso vacío')).toContainText('3 veces')
  })

  test('1: ordered by date added, unknown last, retired apart and closed', async ({ page }) => {
    await open(page)
    const shown = agent(page, 'coder').locator('li > details:visible')
    await expect(shown).toHaveCount(5)
    await expect(item(page, 'Retirada dos')).toBeHidden()
    await openAll(page)
    const titles = await agent(page, 'coder').getByRole('heading', { level: 5 }).allInnerTexts()
    expect(titles.map((t) => t.replace(/\s*\(\d+\)/, '').trim())).toEqual([
      expect.stringMatching(/10 mar/), expect.stringMatching(/1 feb/), expect.stringMatching(/15 ene/), 'Sin fecha de alta',
    ])
    const order = (await agent(page, 'coder').locator('li > details > summary').allInnerTexts()).map((t) => t.split('\n')[0])
    expect(order).toHaveLength(14)
    const at = (s: string) => order.findIndex((t) => t!.startsWith(s))
    expect(at('Falla en reservas')).toBeLessThan(at('Falla en el taller'))
    expect(at('Reciente sin repetir')).toBeLessThan(at('Antigua sin repetir'))
    expect(at('Antigua sin repetir')).toBeLessThan(at('Relleno 1'))
    expect(at('Relleno 4')).toBeLessThan(at('Sin fecha de alta conocida'))
    expect(order.slice(-3).every((t) => t!.startsWith('Retirada'))).toBe(true)
  })

  test('1: routes with their state', async ({ page }) => {
    await open(page)
    for (const title of ['Confirmadas', 'Observadas', 'Convertidas en norma', 'Descartadas']) await expect(learn(page).locator('summary').filter({ hasText: title })).toBeVisible()
    await openAll(page)
    const table = learn(page).getByRole('table', { name: /Observadas/ })
    await expect(table.getByRole('row').filter({ hasText: 'Cambio de una línea' })).toContainText(/sesión principal.*Sin defectos.*2.*taller/s)
  })

  test('2: pending holds repeated active lessons and confirmed routes only', async ({ page }) => {
    await open(page)
    await openAll(page)
    for (const text of ['Falla en el taller', 'Falla en reservas', 'Falla la integración', 'Pantalla nueva']) await expect(pending(page).getByRole('link', { name: new RegExp(text) })).toBeVisible()
    for (const text of ['Reforzada que se repitió', 'Retirada que se repitió', 'Reciente sin repetir', 'Cambio de una línea', 'Refactor grande', 'Ruta mala']) await expect(pending(page)).not.toContainText(text)
    // The later slice: suggestions to retire or merge, finder and rounds of lessons, trend hints.
    await expect(page.locator('main')).not.toContainText(/retirar o fusionar|fusionar|podar|Antes y después|Pista/i)
  })

  test('2: a pending link opens its target and takes the focus there, by keyboard', async ({ page }) => {
    await open(page)
    await pending(page).getByRole('link', { name: /Falla en reservas/ }).press('Enter')
    const lesson = item(page, 'Falla en reservas')
    await expect(lesson).toHaveAttribute('open', '')
    await expect(lesson.locator('summary')).toBeFocused()
    await expect(lesson.locator('summary')).toBeInViewport()
    await pending(page).locator('summary').filter({ hasText: /Rutas confirmadas/ }).press('Enter')
    await pending(page).getByRole('link', { name: /Pantalla nueva/ }).press('Enter')
    await expect(learn(page).getByRole('table', { name: /Confirmadas/ })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.textContent ?? '')).toMatch(/Confirmadas|Rutas/)
  })

  test('3: project filter applies on the open screen, the count and the period do not', async ({ page }) => {
    await open(page)
    await expect(learn(page)).toContainText(/periodo no se aplica/i)
    await openAll(page)
    const before = await learn(page).innerText()
    for (const name of ['30 días', 'Todo']) {
      await page.getByRole('radio', { name }).check({ force: true })
      await expect(page.getByRole('radio', { name })).toBeChecked()
      await expect(agent(page, 'coder')).toContainText('11 activas de 20')
      await expect.poll(async () => { await openAll(page); return learn(page).innerText() }).toBe(before)
    }
    const select = page.getByLabel('Proyecto')
    await select.focus()
    await select.selectOption({ label: 'reservas' })
    await expect(learn(page)).not.toContainText('Falla en el taller')
    await expect(select).toBeFocused()
    await openAll(page)
    await expect(agent(page, 'coder')).toContainText('11 activas de 20')
    await expect(agent(page, 'qa')).toContainText('2 activas de 20')
    await expect(item(page, 'Falla en reservas')).toBeVisible()
    await expect(item(page, 'Cubre el error')).toBeVisible()
    await expect(learn(page)).not.toContainText('Prueba el caso vacío')
    await expect(learn(page)).not.toContainText('Refactor grande')
    await expect(pending(page)).not.toContainText(/Falla en el taller|Falla la integración/)
    await expect(pending(page)).toContainText('Falla en reservas')
    await expect(pending(page)).toContainText('Pantalla nueva')
  })

  test('6: 375 px with everything closed and opened, and screenshots', async ({ page }) => {
    await open(page)
    await shots(page, 'poblado')
    await page.setViewportSize({ width: 375, height: 800 })
    await noSideScroll(page)
    await openAll(page)
    await noSideScroll(page)
    const long = item(page, 'Lección larga').locator('summary > span').first()
    expect(await long.evaluate((e) => e.scrollHeight - e.clientHeight), 'an opened lesson shows all its text').toBeLessThanOrEqual(1)
    await shots(page, 'lecciones-abiertas')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shots(page, 'oscuro')
  })

  test('6: learnings failing leaves the rest, warns in pending, and retry recovers with focus', async ({ page }) => {
    let fail = true
    await page.route('**/api/learnings**', (route) => (fail ? route.fulfill({ status: 500, json: { error: 'inventado' } }) : route.continue()))
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText(/No se (ha|han) podido/)
    await expect(region(page, 'Defectos por pull request')).toContainText('Todavía no hay registro')
    await expect(region(page, 'Gasto de calidad').getByRole('heading', { name: 'Construir' })).toBeVisible()
    await expect(pending(page)).toContainText(/no se han podido leer/i)
    await expect(pending(page)).not.toContainText('Nada pendiente')
    await shots(page, 'error-aprendizajes')
    const retry = learn(page).getByRole('button', { name: 'Reintentar' })
    await retry.focus()
    const again = page.waitForResponse((r) => r.url().includes('/api/learnings'))
    await page.keyboard.press('Enter')
    await again
    await expect(retry).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    fail = false
    await retry.press('Enter')
    await expect(agent(page, 'coder')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  })

  test('6: defects and spend failing leave the learnings and their pending', async ({ page }) => {
    await page.route(/\/api\/(defects|agents)/, (route) => route.fulfill({ status: 500, json: { error: 'inventado' } }))
    await open(page)
    await expect(agent(page, 'coder')).toContainText('11 activas de 20')
    await expect(pending(page).getByRole('link', { name: /Falla en reservas/ })).toBeVisible()
  })

  test('6: late learnings are announced and never taken as nothing', async ({ page }) => {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/api/learnings**', async (route) => { await held; await route.continue() })
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText('Cargando')
    await expect(learn(page)).not.toContainText(/activas de 20|Todavía no hay/)
    await expect(pending(page)).not.toContainText('Nada pendiente')
    release()
    await expect(agent(page, 'coder')).toContainText('11 activas de 20')
  })
})

test.describe('no learning notes', () => {
  serve(4920, (home) => session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } }))

  test('4: empty state', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText('Todavía no hay notas de aprendizajes')
    await expect(learn(page)).not.toContainText(/activas de 20|No se (ha|han) podido/)
    await shots(page, 'vacio')
    await page.setViewportSize({ width: 375, height: 800 })
    await noSideScroll(page)
  })
})

test.describe('bad rows, a note never read and the limits of the cap', () => {
  serve(4940, (home) => {
    session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
    put(home, CODER, [DATED, ...Array.from({ length: 20 }, (_, i) => row(`Llena ${i + 1}`, '2026-01-15')),
      row('Fila mala', '', '', 'pendiente'), '| rota |', ''].join('\n'))
    put(home, QA, [SHORT, ...Array.from({ length: 5 }, (_, i) => `| Cinco ${i + 1} | general | 1 | taller | activa |`), ''].join('\n'))
    put(home, ENRUTADO, `${ROUTES}\n| a | b | c | 3 | taller | confirmado |\n`)
    chmodSync(join(home, ENRUTADO), 0o000)
  })

  test('4: bad rows are counted, the unreadable note is named, 20 of 20 and exactly five shown', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(agent(page, 'coder')).toContainText('20 activas de 20')
    await expect(learn(page)).toContainText(/2 filas.*no se (pueden|puede) leer/s)
    await expect(learn(page)).toContainText(/no se (puede|pueden|ha podido|han podido) leer[^.]*\b|ilegible/i)
    await expect(learn(page)).toContainText(/rutas|Enrutado/i)
    await expect(learn(page)).not.toContainText('Todavía no hay rutas anotadas')
    await expect(pending(page)).not.toContainText('Nada pendiente')
    await expect(agent(page, 'qa').locator('li > details:visible')).toHaveCount(5)
    await expect(agent(page, 'qa').locator('summary').filter({ hasText: /Ver / })).toHaveCount(0)
    await expect(agent(page, 'coder').locator('summary').filter({ hasText: 'Ver las otras 15 de coder' })).toBeVisible()
    await shots(page, 'ilegibles-aprendizajes')
    await page.setViewportSize({ width: 375, height: 800 })
    await noSideScroll(page)
  })
})

test.describe('notes that change while the screen is open', () => {
  // Each test changes the notes: it starts from its own.
  const seeding = (home: string) => {
    session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
    put(home, CODER, [DATED,
      ...[1, 2, 3].map((i) => row(`Falla ${i}`, '2026-03-10', '2026-03-15')),
      ...Array.from({ length: 4 }, (_, i) => row(`Relleno ${i + 1}`, '2026-03-10')),
      row('Falla 4 escondida', '2026-01-15', '2026-03-15'), ''].join('\n'))
    put(home, QA, [SHORT, '| Prueba el caso vacío | general | 3 | taller | activa |', ''].join('\n'))
  }
  test.beforeEach(async ({}, info) => {
    server = await startServer(4960 + info.parallelIndex, { seed: seeding })
  })
  test.afterEach(async () => server?.stop())
  // The local panel collects every minute and the button only reads again: collect now, as that minute would.
  const refresh = async (page: Page) => {
    execFileSync(process.execPath, ['--import', 'tsx', 'packages/collector/src/cli.ts'], {
      stdio: 'ignore',
      env: {
        ...process.env,
        HOME: server.home,
        HARNESS_DASHBOARD_CLAUDE_DIR: join(server.home, '.claude'),
        HARNESS_DASHBOARD_DATA_DIR: join(server.home, 'data'),
        HARNESS_DASHBOARD_VAULT_DIR: join(server.home, 'vault'),
        HARNESS_DASHBOARD_DIGEST: 'off',
      },
    })
    const again = page.waitForResponse((r) => r.url().includes('/api/learnings') && r.request().method() === 'GET')
    await page.getByRole('banner').getByRole('button', { name: /Recogida|Actualizar/ }).click()
    await again
  }

  test('2: the fourth failing lesson is folded, and its link opens both folds', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    const fourth = pending(page).getByRole('link', { name: /Falla 4 escondida/ })
    await expect(pending(page).getByRole('link', { name: /Falla \d/ }).locator('visible=true')).toHaveCount(3)
    await expect(fourth).toBeHidden()
    await pending(page).getByText('Ver la otra').click()
    await fourth.press('Enter')
    await expect(item(page, 'Falla 4 escondida').locator('summary')).toBeFocused()
    await expect(item(page, 'Falla 4 escondida').locator('summary')).toBeInViewport()
  })

  test('4: unreadable keeps the last data, missing empties it', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(agent(page, 'qa')).toContainText('1 activas de 20')
    chmodSync(join(server.home, QA), 0o000)
    put(server.home, CODER, [DATED, row('Nueva tras recoger', '2026-03-20'), ''].join('\n'))
    await refresh(page)
    await expect(agent(page, 'coder')).toContainText('1 activas de 20')
    await expect(item(page, 'Nueva tras recoger')).toBeVisible()
    await expect(pending(page)).not.toContainText('Falla 1')
    await expect(agent(page, 'qa')).toContainText('1 activas de 20')
    await expect(learn(page)).toContainText(/qa\.md no se puede leer: se muestra lo último leído/)
    await expect(pending(page)).not.toContainText('Nada pendiente')
    rmSync(join(server.home, QA), { force: true })
    await refresh(page)
    await expect(agent(page, 'qa')).toContainText('0 activas de 20')
    await expect(agent(page, 'qa')).toContainText('qa no tiene lecciones todavía')
    await expect(learn(page)).not.toContainText('no se puede leer')
    await expect(pending(page)).toContainText('Sin registro de defectos')
    await expect(pending(page).getByRole('link')).toHaveCount(0)
  })
})
