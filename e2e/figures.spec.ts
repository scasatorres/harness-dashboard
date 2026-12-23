import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, setQuota, test } from './fixtures'

test.describe('API figures agree across screens', () => {
  for (const query of ['period=7d', 'period=30d', 'period=all', 'period=all&project=otro', 'period=7d&includeTests=1']) {
    test(`overview, agents and sessions total the same (${query})`, async ({ request }) => {
      const [overview, agents, sessions] = await Promise.all(
        ['overview', 'agents', 'sessions'].map(async (p) => (await request.get(`/api/${p}?${query}`)).json()),
      )
      const sum = (rows: any[], key: string) => rows.reduce((n, r) => n + (r[key] ?? 0), 0)
      expect(agents.total.costUsd).toBeCloseTo(overview.total.costUsd)
      expect(sum(sessions.sessions, 'periodCostUsd')).toBeCloseTo(overview.total.costUsd)
      expect(sum(overview.daily, 'costUsd')).toBeCloseTo(overview.total.costUsd)
      const assigned = overview.total.costUsd - overview.unattributedUsd
      expect(sum(overview.agents, 'costUsd')).toBeCloseTo(assigned)
      expect(sum(overview.models, 'costUsd')).toBeCloseTo(assigned)
    })
  }
})

test('period, project and tests filters change figures and lists, and are kept between screens', async ({ page }) => {
  const nav = (name: string) => page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name }).click()
  const total = page.getByRole('region', { name: /^Cifras clave/ }).locator('dl > div').first()
  await page.goto('/')
  await expect(page.getByRole('radio', { name: '7 días' })).toBeChecked()
  await expect(total).toContainText(/Coste equivalente en 7 días\s*50,00\sUS\$/)
  await expect(page.getByText(/Ocultas 1 sesión de prueba: 2,50\sUS\$/)).toBeVisible()

  await page.getByRole('radio', { name: '30 días' }).check()
  await expect(total).toContainText(/Coste equivalente en 30 días\s*52,50\sUS\$/)
  await nav('Agentes')
  await expect(page.getByRole('region', { name: 'Quién se lleva el coste' })).toContainText(/52,50\sUS\$/)
  await nav('Sesiones')
  await expect(page.getByRole('link', { name: /veinte días/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /antigua/ })).toHaveCount(0)

  await nav('Resumen')
  await page.getByRole('combobox', { name: 'Proyecto' }).selectOption('otro')
  await expect(total).toContainText(/Coste equivalente en 30 días\s*2,50\sUS\$/)
  await nav('Sesiones')
  await expect(page.getByRole('link', { name: /alfa/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /veinte días/ })).toBeVisible()

  await page.getByRole('combobox', { name: 'Proyecto' }).selectOption({ label: 'Todos los proyectos' })
  await page.getByText('Incluir pruebas').click()
  await expect(page.getByRole('switch', { name: 'Incluir pruebas' })).toBeChecked()
  await expect(page.getByRole('link', { name: /de prueba/ })).toBeVisible()
  await nav('Resumen')
  await expect(total).toContainText(/Coste equivalente en 30 días\s*55,00\sUS\$/)
})

test('an empty filter result says so and offers a way out', async ({ page }) => {
  // Project "otro" has no activity in the last 7 days.
  for (const path of ['/', '/agentes', '/sesiones']) {
    await page.goto(path)
    await page.getByRole('combobox', { name: 'Proyecto' }).selectOption('otro')
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { name: /No hay|Sin |Nada|Ningun/ }).first(), path).toBeVisible()
    await main.getByRole('button', { name: /todo|quitar|ver|filtro/i }).first().click()
    await expect(main.getByText(/US\$/).first(), path).toBeVisible()
  }
})

test('unpriced model is named "sin precio", never 0', async ({ page }) => {
  await page.goto('/sesiones/sinprecio')
  const article = page.getByRole('article')
  await expect(article.getByRole('table')).toContainText('sin precio')
  await expect(article).not.toContainText(/(^|[^\d,.])0,00\sUS\$/)
  await page.goto('/')
  await expect(page.getByRole('region', { name: 'Modelos' })).toContainText(/Inventado 9.*sin precio/)
})

test('regression: the unpriced notice does not say "sin precio" twice', async ({ page }) => {
  await page.goto('/')
  const region = page.getByRole('region', { name: /^Cifras clave/ })
  await expect(region).toContainText('El total no incluye')
  await expect(region).not.toContainText('(sin precio) sin precio')
})

test('unassigned cost is only a note next to the total, and cost is labelled as list price', async ({ page }) => {
  const note = /(De este total|Del coste del periodo), 41,25\sUS\$ no los asigna Claude Code a ningún agente/
  await page.goto('/')
  const daily = page.getByRole('region', { name: 'Coste equivalente por día' })
  await expect(page.getByRole('region', { name: /^Cifras clave/ }).getByText(note)).toBeVisible()
  await expect(daily.getByText('El gráfico y su tabla muestran solo lo asignado.')).toBeVisible()
  await expect(daily.getByRole('button', { name: /8,75\sUS\$\. Opus/ })).toBeVisible()
  await daily.getByText('Ver como tabla').click()
  await expect(daily.getByRole('table')).toContainText('Total')
  for (const path of ['/', '/agentes', '/sesiones', '/sesiones/alfa']) {
    await page.goto(path)
    await expect(page.getByText(note).first(), path).toBeVisible()
    await expect(page.getByRole('main'), path).not.toContainText('Sin atribuir')
    await expect(page.getByText(/precio de lista de la API/).first(), path).toBeVisible()
  }
})

test('skills: mandatory apart, unknown, candidate and unreadable lines', async ({ page }) => {
  await page.goto('/skills')
  const chosen = page.getByRole('table', { name: 'Uso de las skills que se eligen' })
  await expect(chosen.getByRole('row', { name: /idle-skill/ })).toContainText('Candidata a revisar')
  await expect(chosen.getByRole('row', { name: /pre-skill/ })).toContainText('No se puede saber')
  await expect(chosen.getByRole('row', { name: /alpha-skill/ })).toContainText('Usada en 30 días')
  await expect(chosen).not.toContainText(/caveman|router/)
  await expect(page.getByRole('table', { name: 'Uso de las skills obligatorias' })).toContainText('caveman')
  await expect(page.getByText('Se ha omitido 1 línea ilegible en 1 sesión.')).toBeVisible()
})

test('pace indicator follows the 5 point margin', async ({ page, server }) => {
  // Half of the 5 h window elapsed (minus seconds of test run).
  const cases = [[57, 'vas por encima del ritmo'], [53, 'vas al ritmo'], [47, 'vas al ritmo'], [43, 'vas holgado']] as const
  for (const [used, text] of cases) {
    setQuota(server.home, [used, 2.5 * 3600])
    await page.goto('/')
    await expect(page.getByRole('article').first(), `${used} %`).toContainText(text)
  }
})

test('no quota reading and reading lost since reset, never 0 %', async ({ page, server }) => {
  await page.goto('/')
  const week = page.getByRole('article').nth(1)
  await expect(week).toContainText('Sin lectura desde el reinicio')
  await expect(week).not.toContainText(/(^|\D)0\s%/)
  setQuota(server.home)
  await page.reload()
  await expect(page.getByText('Sin lectura todavía')).toHaveCount(2)
})

test('data refreshes every 60 s without losing filters', async ({ page, server }) => {
  await page.clock.install()
  await page.goto('/')
  await page.getByRole('radio', { name: '30 días' }).check()
  const total = page.getByRole('region', { name: /^Cifras clave/ }).locator('dl > div').first().locator('.v')
  await expect(total).toHaveText(/52,50\sUS\$/)

  const source = join(server.home, 'data/sessions')
  const file = readdirSync(source).find((f) => readFileSync(join(source, f), 'utf8').includes('veinte'))!
  const copy = join(source, 'copia.json')
  writeFileSync(copy, readFileSync(join(source, file), 'utf8').replaceAll('veinte', 'copia'))
  setQuota(server.home, [33, 3600])
  try {
    await page.clock.fastForward(61_000)
    await expect(total).toHaveText(/55,00\sUS\$/)
    await expect(page.getByRole('article').first()).toContainText(/33\s% usado/)
    await expect(page.getByRole('radio', { name: '30 días' })).toBeChecked()
  } finally {
    rmSync(copy)
  }
})

test('unknown session and API unreachable are explained', async ({ page }) => {
  await page.goto('/sesiones/no-existe')
  await expect(page.getByRole('alert')).toContainText('Esa sesión no está')
  await page.route('**/api/**', (r) => r.abort())
  for (const path of ['/', '/agentes', '/skills', '/sesiones']) {
    await page.goto(path)
    await expect(page.getByRole('button', { name: 'Reintentar' }).first(), path).toBeVisible()
  }
  await page.unroute('**/api/**')
  await page.getByRole('button', { name: 'Reintentar' }).first().click()
  await expect(page.getByRole('link', { name: /alfa/ })).toBeVisible()
})

test('a hostile vault report executes and loads nothing', async ({ page }) => {
  const external: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith('http://127.0.0.1')) external.push(r.url())
  })
  page.on('dialog', () => external.push('dialog'))
  await page.goto('/sesiones/alfa')
  const article = page.getByRole('article')
  await expect(article.getByRole('heading', { name: 'Informe inventado' })).toBeVisible()
  await expect(article.locator('script, img, iframe, object, embed, [onerror], [onclick]')).toHaveCount(0)
  const hrefs = await article.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href')!))
  expect(hrefs.filter((h) => !/^(https?:|mailto:)/.test(h))).toEqual([])
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined()
  expect(external).toEqual([])
})

test('a session without report says so', async ({ page }) => {
  await page.goto('/sesiones/sinprecio')
  await expect(page.getByRole('article')).toContainText(/no tiene informe|sin informe|ningún informe|no hay informe/i)
})
