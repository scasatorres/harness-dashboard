import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, startServer, test } from './fixtures'

// Everything here is invented.
const day = (ago: number) => {
  const d = new Date()
  d.setDate(d.getDate() - ago)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const url = (project: string, n: number) => `https://github.com/ejemplo/${project}/pull/${n}`
/** blocking/important/minor with `serious` = blocking + important. */
const cell = (serious: number, minor = 3) => `${serious > 1 ? 1 : 0}/${serious > 1 ? serious - 1 : serious}/${minor}`
const row = (ago: number, project: string, n: number, coder: string, qa: string, origin = 'anotada') =>
  `| ${day(ago)} | ${project} | ${url(project, n)} | ${coder} | ${qa} | ${origin} |`
const HEAD = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|'

const LONG = 'plataforma-de-reservas-para-talleres-de-ceramica-y-grabado-beta'

// Criterion 1: sums of 10 are 21, 20, 19, so the averages are 2,1 2,0 1,9.
const KNOWN = [3, 2, 4, 1, 0, 5, 2, 3, 1, 0, 2, 1]
const knownRows = KNOWN.map((v, i) => row(40 - i, 'conocido', i + 1, cell(v, 7), cell(i % 2, 0), i < 4 ? 'reconstruida' : 'anotada'))

// Criterion 2: coder has nine `1`, one `0/0/0` and one `—`: ten PRs, average 0,9.
const dashRows = Array.from({ length: 11 }, (_, i) =>
  row(30 - i, 'guion', i + 1, i === 3 ? '—' : i === 6 ? '0/0/0' : '1/0/0', '0/0/0'))

/** Ten values adding up to `total`. */
const spread = (total: number) => Array.from({ length: 10 }, (_, i) => Math.floor(total / 10) + (i < total % 10 ? 1 : 0))

// Criterion 4: [project, serious in the previous 10, serious in the last 10, expected status]
const STATUS: [string, number, number, string, string, string][] = [
  ['estable', 2, 3, 'Estable', '0,3', '0,2'],
  ['estable-limite', 5, 5, 'Estable', '0,5', '0,5'],
  ['estable-baja', 5, 0, 'Estable', '0,0', '0,5'],
  ['mejora', 30, 10, 'Mejora', '1,0', '3,0'],
  ['mejora-limite', 10, 8, 'Mejora', '0,8', '1,0'],
  ['empeora', 10, 30, 'Empeora', '3,0', '1,0'],
  ['empeora-limite', 8, 10, 'Empeora', '1,0', '0,8'],
  // 0,6 - 0,4 is 0,19999999999999996 in floating point: it is still 0,2.
  ['empeora-decimal', 4, 6, 'Empeora', '0,6', '0,4'],
  ['sin-cambios', 10, 10, 'Sin cambios', '1,0', '1,0'],
  ['sin-cambios-limite', 10, 9, 'Sin cambios', '0,9', '1,0'],
  ['sin-cambios-umbral', 5, 6, 'Sin cambios', '0,6', '0,5'],
]
const statusRows = STATUS.flatMap(([project, before, last]) =>
  [...spread(before), ...spread(last)].map((v, i) => row(20 - i, project, i + 1, cell(v), '—')))
const nineteen = Array.from({ length: 19 }, (_, i) => row(19 - i, 'diecinueve', i + 1, cell(1), '—'))
// Only the last twenty count: fifteen old, very bad PRs change nothing.
const older = [...Array<number>(15).fill(5), ...spread(10), ...spread(10)].map((v, i) => row(35 - i, 'antiguos', i + 1, cell(v), '—'))
// Criterion 5: 25 old PRs with 2 and 5 recent ones with 0.
const periodRows = Array.from({ length: 30 }, (_, i) =>
  row(i < 25 ? 70 - i : 31 - i, LONG, i + 1, cell(i < 25 ? 2 : 0), cell(0, 1), i < 25 ? 'reconstruida' : 'anotada'))

// Valid Markdown written by hand.
const variants = [
  row(5, 'variantes', 1, '0/1/0', '—'),
  `${day(4)} | variantes | ${url('variantes', 2)} | 0/1/0 | — | anotada`,
  `|${day(3)}|variantes|<${url('variantes', 3)}>|0/1/0|—|anotada|`,
  `|   ${day(2)}   |  variantes  |  [#4](${url('variantes', 4)})  |  0/1/0  |  —  |  anotada  |  `,
  row(1, 'variantes', 5, '0/1/0', '—') + '\r',
]
const broken = ['| ayer | rota | no-es-un-enlace | tres | — | anotada |', row(2, 'rota', 2, '1/x', '—')]

const PROJECTS = ['conocido', 'guion', 'diecinueve', 'antiguos', 'variantes', LONG, 'sin-filas', ...STATUS.map((s) => s[0])]

/** One session per project, so that the project filter offers it. */
function seed(home: string, note: string) {
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), content)
  }
  const at = new Date(Date.now() - 3_600_000).toISOString()
  for (const p of PROJECTS)
    put(`.claude/projects/${p}/${p}.jsonl`, [
      { type: 'user', timestamp: at, cwd: `/home/nobody/${p}`, sessionId: p, message: { role: 'user', content: 'hola' } },
      { type: 'assistant', timestamp: at, cwd: `/home/nobody/${p}`, sessionId: p, message: { id: p, model: 'claude-opus-4-8', role: 'assistant', content: [], usage: { input_tokens: 1000, output_tokens: 1000 } } },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  put('vault/Aprendizajes/Agentes/Defectos.md', note)
}

const section = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Defectos por pull request' }) })
const agent = (page: Page, name: 'coder' | 'qa') => section(page).getByRole('group', { name: new RegExp(`^${name}\\b`) })
const points = (group: Locator, name: string) => group.getByRole('list', { name: new RegExp(`Defectos graves de ${name}`) }).getByRole('button')
const status = (group: Locator) => group.getByRole('heading', { level: 3 })

let origin = ''
async function open(page: Page, project = '', period = 'todo') {
  await page.goto(`${origin}/calidad?periodo=${period}${project && `&proyecto=${project}`}`)
  await expect(section(page)).toBeVisible()
  if (project) await expect(page.getByLabel('Proyecto').locator('option:checked')).toHaveText(project)
}

/** Selects each point and reads the moving average shown for it. */
async function averages(group: Locator, name: string) {
  const found: (string | null)[] = []
  for (const button of await points(group, name).all()) {
    await button.focus()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    const text = await group.innerText()
    found.push(/Media de los 10 hasta aquí: ([\d,]+)/.exec(text)?.[1] ?? null)
  }
  return found
}

async function shots(page: Page, name: string) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: `e2e/.screens/calidad-graficos-${name}-${width}.png`, fullPage: true })
  }
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  // Nothing cut with an ellipsis or outside the window.
  const cut = await section(page).locator('*').evaluateAll((els) =>
    els.filter((el) => {
      if (!el.checkVisibility() || el.closest('svg')) return false
      const box = el.getBoundingClientRect()
      if (box.width <= 1) return false
      const style = getComputedStyle(el)
      return box.right > window.innerWidth + 1 || (style.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
    }).map((el) => `${el.tagName} ${el.textContent?.slice(0, 60)}`))
  expect(cut).toEqual([])
}

test.describe('defects with a log', () => {
  let server: Awaited<ReturnType<typeof startServer>>
  test.beforeAll(async ({}, info) => {
    const note = ['# Defectos', '', 'Nota inventada.', '', HEAD, ...knownRows, ...dashRows, ...statusRows, ...nineteen, ...older, ...periodRows, ...variants, ...broken, ''].join('\n')
    server = await startServer(4450 + info.parallelIndex, { seed: (home) => seed(home, note) })
  })
  test.afterAll(async () => server?.stop())
  test.beforeEach(() => { origin = server.url })

  test('1: twelve known rows give the hand-computed points and averages', async ({ page }) => {
    await open(page, 'conocido')
    const coder = agent(page, 'coder')
    await expect(points(coder, 'coder')).toHaveCount(12)
    for (const [i, v] of KNOWN.entries())
      await expect(points(coder, 'coder').nth(i)).toHaveAccessibleName(
        new RegExp(`conocido #${i + 1}: ${v > 1 ? 1 : 0} bloqueantes?, ${v > 1 ? v - 1 : v} importantes?, 7 menores`))
    expect(await averages(coder, 'coder')).toEqual([...Array(9).fill(null), '2,1', '2,0', '1,9'])

    // The line starts at the tenth PR and falls by the same step twice.
    const line = await coder.locator('svg polyline').getAttribute('points')
    const ys = line!.trim().split(/\s+/).map((p) => Number(p.split(',')[1]))
    expect(ys).toHaveLength(3)
    expect(ys[1]! - ys[0]!).toBeGreaterThan(0)
    expect(ys[2]! - ys[1]!).toBeCloseTo(ys[1]! - ys[0]!, 3)

    // Rebuilt points have another shape, and say so.
    await expect(coder.locator('svg:has(polyline) path')).toHaveCount(4)
    await expect(points(coder, 'coder').nth(0)).toHaveAccessibleName(/reconstruida/)
    await expect(points(coder, 'coder').nth(4)).not.toHaveAccessibleName(/reconstruida/)

    // Same vertical scale in both charts.
    const ticks = await coder.locator('svg:has(polyline) text').allTextContents()
    expect(ticks).toEqual(['0', '2', '4', '6'])
    expect(await agent(page, 'qa').locator('svg:has(polyline) text').allTextContents()).toEqual(ticks)
    await shots(page, 'conocido')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shots(page, 'oscuro')
  })

  test('2: a PR with a dash is left out and one with 0/0/0 counts', async ({ page }) => {
    await open(page, 'guion')
    const coder = agent(page, 'coder')
    await expect(points(coder, 'coder')).toHaveCount(10)
    await expect(coder.getByRole('button', { name: /guion #4:/ })).toHaveCount(0)
    await expect(coder.getByRole('button', { name: /guion #7:/ })).toHaveCount(1)
    expect((await averages(coder, 'coder')).at(-1)).toBe('0,9')
    await expect(points(agent(page, 'qa'), 'qa')).toHaveCount(11)
  })

  test('3: minor defects are in the detail and the table, not in the line', async ({ page }) => {
    await open(page, 'conocido')
    const coder = agent(page, 'coder')
    await points(coder, 'coder').last().focus()
    await expect(coder).toContainText('1 defecto grave')
    await expect(coder).toContainText('0 bloqueantes, 1 importante, 7 menores')
    await section(page).getByText('Ver como tabla').click()
    const table = section(page).locator('.astable table')
    await expect(table.getByRole('row')).toHaveCount(13)
    // Newest first.
    await expect(table.getByRole('row').nth(1)).toContainText('conocido #12')
    await expect(table.getByRole('row').nth(1)).toContainText('0 bloqueantes, 1 importante, 7 menores')
    await expect(table.getByRole('row').nth(12)).toContainText('reconstruida')
    await expect(table.getByRole('link', { name: 'conocido #12' })).toHaveAttribute('href', url('conocido', 12))
    await shots(page, 'tabla')
  })

  test('4: nineteen PRs are not enough to compare', async ({ page }) => {
    await open(page, 'diecinueve')
    const coder = agent(page, 'coder')
    await expect(status(coder)).toHaveText(/Faltan datos/)
    await expect(coder).toContainText('Hay 19 pull requests y hacen falta 20')
    await expect(points(coder, 'coder')).toHaveCount(19)
    const qa = agent(page, 'qa')
    await expect(status(qa)).toHaveText(/Faltan datos/)
    await expect(qa).toContainText('qa no ha trabajado en ningún pull request')
    await shots(page, 'pocos')
  })

  for (const [project, , , word, last, before] of STATUS)
    test(`4: ${project} is ${word}`, async ({ page }) => {
      await open(page, project)
      const coder = agent(page, 'coder')
      await expect(status(coder)).toHaveText(new RegExp(`^coder\\s*${word}$`))
      await expect(coder).toContainText(`${last} graves por PR en los últimos 10, ${before} en los 10 anteriores`)
      // The status at the top of the screen says the same.
      const top = page.getByRole('region', { name: 'Estado de coder y qa' })
      await expect(top.getByRole('heading', { name: 'coder', exact: true }).locator('..')).toContainText(word)
      await expect(top.getByRole('heading', { name: 'coder', exact: true }).locator('..')).toContainText(last)
      await expect(top.getByRole('heading', { name: 'coder', exact: true }).locator('..')).toContainText(before)
      if (project === 'empeora') await shots(page, 'empeora')
    })

  test('4: only the last twenty PRs decide the status', async ({ page }) => {
    await open(page, 'antiguos')
    await expect(status(agent(page, 'coder'))).toHaveText(/Sin cambios/)
  })

  test('5: the period only changes the visible points', async ({ page }) => {
    await open(page, LONG)
    const coder = agent(page, 'coder')
    await expect(points(coder, 'coder')).toHaveCount(30)
    await expect(status(coder)).toHaveText(/Mejora/)
    const summary = '1,0 graves por PR en los últimos 10, 2,0 en los 10 anteriores'
    await expect(coder).toContainText(summary)
    const ticks = await coder.locator('svg:has(polyline) text').allTextContents()
    for (const period of ['7 días', '30 días']) {
      await page.getByRole('radio', { name: period }).check({ force: true })
      await expect(points(coder, 'coder')).toHaveCount(5)
      await expect(status(coder)).toHaveText(/Mejora/)
      await expect(coder).toContainText(summary)
      // The average still uses the PRs before the period.
      expect(await averages(coder, 'coder')).toEqual(['1,8', '1,6', '1,4', '1,2', '1,0'])
      expect(await coder.locator('svg:has(polyline) text').allTextContents()).toEqual(ticks)
    }
    await page.getByRole('radio', { name: 'Todo' }).check({ force: true })
    await expect(points(coder, 'coder')).toHaveCount(30)
    await noSideScroll(page)
  })

  test('5: a period without points keeps the status and offers the whole history', async ({ page }) => {
    await open(page, 'conocido')
    await page.getByRole('radio', { name: '7 días' }).check({ force: true })
    const coder = agent(page, 'coder')
    await expect(coder).toContainText('Ningún pull request de coder en los últimos 7 días')
    await expect(status(coder)).toHaveText(/Faltan datos/)
    await expect(points(coder, 'coder')).toHaveCount(0)
    await shots(page, 'periodo-vacio')
    await coder.getByRole('button', { name: 'Ver todo el periodo' }).press('Enter')
    await expect(points(coder, 'coder')).toHaveCount(12)
    await expect(page.getByRole('radio', { name: 'Todo' })).toBeChecked()
    // The button is gone: focus must not fall back to the top of the page.
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  })

  test('5: changing the project on an open screen changes points and status', async ({ page }) => {
    await open(page, 'mejora')
    await expect(status(agent(page, 'coder'))).toHaveText(/Mejora/)
    await page.getByLabel('Proyecto').focus()
    await page.getByLabel('Proyecto').selectOption({ label: 'diecinueve' })
    await expect(status(agent(page, 'coder'))).toHaveText(/Faltan datos/)
    await expect(points(agent(page, 'coder'), 'coder')).toHaveCount(19)
    await expect(page.getByLabel('Proyecto')).toBeFocused()
    await page.getByLabel('Proyecto').selectOption({ label: 'sin-filas' })
    await expect(agent(page, 'coder')).toContainText('coder no ha trabajado')
    await expect(points(agent(page, 'coder'), 'coder')).toHaveCount(0)
  })

  test('5: a late answer for the previous project does not replace the current one', async ({ page }) => {
    await open(page, 'mejora')
    await expect(status(agent(page, 'coder'))).toHaveText(/Mejora/)
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    let answered = () => {}
    const late = new Promise<void>((done) => (answered = done))
    await page.route(/\/api\/defects.*proyecto|\/api\/defects.*diecinueve/, async (route) => {
      if (!route.request().url().includes('diecinueve')) return route.continue()
      await held
      await route.continue()
      answered()
    })
    await page.getByLabel('Proyecto').selectOption({ label: 'diecinueve' })
    await page.getByLabel('Proyecto').selectOption({ label: 'empeora' })
    await expect(status(agent(page, 'coder'))).toHaveText(/Empeora/)
    const finished = page.waitForEvent('requestfinished', (r) => r.url().includes('diecinueve')).catch(() => null)
    release()
    await Promise.race([Promise.all([late, finished]), page.waitForEvent('requestfailed').catch(() => null)])
    await expect(status(agent(page, 'coder'))).toHaveText(/Empeora/)
    await expect(points(agent(page, 'coder'), 'coder')).toHaveCount(20)
  })

  test('5: including tests changes nothing', async ({ page }) => {
    await open(page)
    const coder = agent(page, 'coder')
    await expect(points(coder, 'coder').first()).toBeVisible()
    const count = await points(coder, 'coder').count()
    const text = await status(coder).innerText()
    await page.getByRole('switch', { name: 'Incluir pruebas' }).check({ force: true })
    await expect(page).toHaveURL(/pruebas=1/)
    await expect(points(coder, 'coder')).toHaveCount(count)
    await expect(status(coder)).toHaveText(text)
  })

  test('7: unreadable rows are counted and the valid variants are read', async ({ page }) => {
    await open(page, 'variantes')
    await expect(section(page)).toContainText('2 filas del registro no se pueden leer')
    await expect(points(agent(page, 'coder'), 'coder')).toHaveCount(5)
    for (let n = 1; n <= 5; n++) await expect(agent(page, 'coder').getByRole('button', { name: new RegExp(`variantes #${n}:`) })).toHaveCount(1)
    await expect(page.getByRole('heading', { name: 'Gasto de calidad' })).toBeVisible()
    await shots(page, 'ilegibles')
  })

  test('8: the points and the table work with the keyboard', async ({ page }) => {
    await open(page, 'conocido')
    const coder = agent(page, 'coder')
    const all = points(coder, 'coder')
    await expect(all).toHaveCount(12)
    // A single tab stop per chart, on the last point.
    expect(await all.evaluateAll((els) => els.filter((e) => (e as HTMLElement).tabIndex === 0).length)).toBe(1)
    await page.getByLabel('Proyecto').focus()
    for (let i = 0; i < 40 && !(await all.last().evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(all.last()).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(all.nth(10)).toBeFocused()
    await expect(coder).toContainText('conocido #11')
    await page.keyboard.press('Home')
    await expect(all.first()).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(all.first()).toBeFocused()
    await page.keyboard.press('End')
    await expect(all.last()).toBeFocused()
    await shots(page, 'teclado')

    const previous = coder.getByRole('button', { name: 'Pull request anterior de coder' })
    await previous.press('Enter')
    await expect(previous).toBeFocused()
    await expect(coder.getByRole('link', { name: 'conocido #11' })).toBeVisible()
    await coder.getByRole('button', { name: 'Pull request siguiente de coder' }).press('Enter')
    await expect(coder.getByRole('link', { name: 'conocido #12' })).toBeVisible()

    await section(page).getByText('Ver como tabla').press('Enter')
    await expect(section(page).locator('.astable table')).toBeVisible()
  })

  test('8: no horizontal scroll at 375 px, with long names and the table open', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    for (const project of ['', LONG]) {
      await open(page, project)
      await expect(points(agent(page, 'coder'), 'coder').last()).toBeVisible()
      await section(page).getByText('Ver como tabla').click()
      await noSideScroll(page)
    }
    await shots(page, 'nombre-largo')
  })

  test('loading and failure leave the rest of the screen working', async ({ page }) => {
    let fail = true
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/api/defects**', async (route) => {
      await held
      await (fail ? route.fulfill({ status: 500, json: { error: 'inventado' } }) : route.continue())
    })
    await open(page)
    await expect(section(page)).toContainText('Cargando los defectos')
    await expect(page.getByRole('heading', { name: 'Gasto de calidad' })).toBeVisible()
    await shots(page, 'cargando')
    release()
    await expect(section(page)).toContainText('No se han podido leer los defectos')
    await shots(page, 'error')
    fail = false
    await section(page).getByRole('button', { name: 'Reintentar' }).press('Enter')
    await expect(points(agent(page, 'coder'), 'coder').first()).toBeVisible()
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
  })
})

test.describe('defects without a log', () => {
  const noLog = async (page: Page) => {
    await page.goto('/calidad')
    await expect(section(page)).toContainText('Todavía no hay registro de defectos')
    await expect(section(page).getByRole('group')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Gasto de calidad' })).toBeVisible()
  }

  test('6: without the note the section says there is no log yet', async ({ page }) => {
    await noLog(page)
    await shots(page, 'sin-registro')
  })

  for (const [name, note] of [['an empty note', ''], ['a note with only the header', `${HEAD}\n`]] as const)
    test(`6: with ${name} the section says there is no log yet`, async ({ page }, info) => {
      const server = await startServer(4470 + info.parallelIndex, { seed: (home) => seed(home, note) })
      try {
        await page.goto(`${server.url}/calidad`)
        await expect(section(page)).toContainText('Todavía no hay registro de defectos')
        await expect(section(page)).not.toContainText('no se pueden leer')
        await expect(page.getByRole('heading', { name: 'Gasto de calidad' })).toBeVisible()
      } finally {
        await server.stop()
      }
    })
})
