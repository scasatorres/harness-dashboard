import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'
import { summary } from '../apps/api/test/support/cloud-fixtures'
import { setQuota, startServer } from './fixtures'

// Acceptance tests of the key figures and the comparison in Resumen. Everything here is invented.
// Sonnet 5.6 per million tokens: input 2, 5 min write 2.5, 1 h write 4, cache read 0.1 US$.

interface Entry {
  days: number
  project?: string
  input?: number
  write5m?: number
  write1h?: number
  read?: number
  model?: string
  reportedUsd?: number
}

const M = 1_000_000
const RARE = 'claude-inventado-9'

function seed(entries: Entry[]) {
  return (home: string) => {
    entries.forEach((e, i) => {
      const { days, project = 'demo', input = 0, write5m = 0, write1h = 0, read = 0, model = 'claude-sonnet-5-6', reportedUsd } = e
      const at = new Date()
      at.setDate(at.getDate() - days)
      at.setHours(10, 0, 0, 0)
      const timestamp = new Date(Math.min(at.getTime(), Date.now() - 60_000)).toISOString()
      const cwd = project === 'pruebas' ? '/private/tmp/scratch' : `/home/nobody/${project}`
      const id = `s${i}`
      const base = { timestamp, cwd, gitBranch: 'main', sessionId: id }
      const lines: object[] = [
        { ...base, type: 'user', message: { role: 'user', content: 'hola' } },
        {
          ...base,
          type: 'assistant',
          message: {
            id: `${id}-1`,
            model,
            content: [],
            usage: {
              input_tokens: input,
              output_tokens: 0,
              cache_read_input_tokens: read,
              cache_creation_input_tokens: write5m + write1h,
              cache_creation: { ephemeral_5m_input_tokens: write5m, ephemeral_1h_input_tokens: write1h },
            },
          },
        },
      ]
      if (reportedUsd)
        lines.push({
          type: 'cost-state',
          totalCostUSD: reportedUsd,
          modelUsage: { [model]: { inputTokens: input, outputTokens: 0, cacheReadInputTokens: read, costUSD: reportedUsd } },
        })
      const dir = join(home, '.claude/projects', `${project}-dir`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
    })
    setQuota(home, [40, 3600], [30, 4 * 86_400])
  }
}

const MAIN: Entry[] = [
  { days: 0, input: 100_000, write5m: 100_000, write1h: 100_000, read: 700_000 },
  { days: 1, input: M },
  { days: 7, input: 2 * M },
  { days: 8, input: M },
  { days: 14, input: M },
  { days: 15, input: M },
  { days: 45, input: M },
  { days: 61, input: M },
  { days: 2, project: 'otro', input: 3 * M },
  { days: 10, project: 'otro', input: M / 2 },
  { days: 40, project: 'otro', input: 5 * M },
  { days: 2, project: 'pruebas', input: 10 * M },
  { days: 9, project: 'pruebas', input: 10 * M },
]

const CASES: Entry[] = [
  { days: 61, project: 'antiguo', input: M },
  { days: 1, project: 'libre', input: M },
  { days: 1, project: 'cero', input: M },
  { days: 9, project: 'cero' },
  { days: 1, project: 'raro-antes', input: M },
  { days: 9, project: 'raro-antes', input: M, model: RARE },
  { days: 1, project: 'mixto-antes', input: M },
  { days: 9, project: 'mixto-antes', input: M },
  { days: 9, project: 'mixto-antes', input: M, model: RARE },
  { days: 1, project: 'raro-ahora', input: M },
  { days: 2, project: 'raro-ahora', input: M, model: RARE },
  { days: 9, project: 'raro-ahora', input: M },
  { days: 2, project: 'atribuido', input: M, reportedUsd: 50 },
  { days: 9, project: 'atribuido', input: M, reportedUsd: 10 },
]

// Data reaches 13 days back: one short of what "7 días" needs.
const SHORT: Entry[] = [
  { days: 1, input: M },
  { days: 13, input: M },
]

// About a million dollars a day against a few thousandths before.
const HUGE: Entry[] = [
  { days: 61, project: 'un-proyecto-inventado-con-un-nombre-muy-largo-para-medir', input: 1000 },
  { days: 0, input: 500_000 * M, read: 900_000 * M },
  { days: 1, input: 500_000 * M },
  { days: 8, input: 1000 },
]

type Server = Awaited<ReturnType<typeof startServer>>
const servers = {} as Record<'main' | 'cases' | 'short' | 'huge', Server>
let cloud: ChildProcess
let cloudUrl: string

test.beforeAll(async ({}, info) => {
  const base = 4900 + info.parallelIndex * 10
  for (const [i, [name, entries]] of Object.entries(Object.entries({ main: MAIN, cases: CASES, short: SHORT, huge: HUGE })))
    servers[name as keyof typeof servers] = await startServer(base + Number(i), { seed: seed(entries) })

  cloudUrl = `http://localhost:${base + 5}`
  const up = () => fetch(`${cloudUrl}/api/session`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${base + 5} is in use`)
  cloud = spawn(process.execPath, ['--import', 'tsx', 'apps/api/test/support/cloud-server.ts', String(base + 5)], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: 'ignore',
  })
  await expect.poll(up, { timeout: 15_000 }).toBe(true)
  const priced = (id: string, ago: number) => {
    const s = summary(id, ago)
    return { ...s, parts: { main: { ...s.parts.main!, costState: null } } }
  }
  const sent = await fetch(`${cloudUrl}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${'x'.repeat(40)}` },
    body: JSON.stringify({
      catalog: { skills: ['alpha'], preloadedBy: {} },
      sessions: [priced('c1', 1), priced('c2', 2), priced('c3', 3), priced('c9', 9), priced('c61', 61)],
      quota: [],
    }),
  })
  expect(sent.ok, `ingest ${sent.status}`).toBe(true)
})

test.afterAll(async () => {
  for (const server of Object.values(servers)) await server.stop()
  if (cloud) {
    const exited = new Promise((done) => cloud.once('exit', done))
    cloud.kill()
    await exited
  }
})

const strip = (page: Page) => page.getByRole('region', { name: /^Cifras clave/ })
const card = (page: Page, i: number) => strip(page).locator('dl > div').nth(i)
const value = (page: Page, i: number) => card(page, i).locator('.v')
const period = (page: Page, name: string) => page.getByRole('radio', { name })
const project = (page: Page) => page.getByRole('combobox', { name: 'Proyecto' })
/** A change of zero written as a percentage. */
const ZERO = /(^|[^\d,.])[+−-]?0(,0)?\s%/

async function expectFigures(page: Page, figures: (string | RegExp)[]) {
  for (const [i, text] of figures.entries()) await expect(value(page, i), `figure ${i}`).toHaveText(text)
}

test.describe('API: figures and comparison with filters', () => {
  const get = async (server: Server, query: string) => (await fetch(`${server.url}/api/overview?${query}`)).json()
  const rows = [
    ['period=7d', [8.92, 3, 8.92 / 3, 14], [12, 5, 140], [3, 3, 0]],
    ['period=7d&project=demo', [2.92, 2, 1.46, 35], [6, 4, 50], [2, 2, 0]],
    ['period=7d&project=otro', [6, 1, 6, 0], [6, 1, 500], [1, 1, 0]],
    ['period=7d&includeTests=1', [28.92, 4, 7.23, 70 / 15], [32, 25, 28], [4, 4, 0]],
    ['period=30d', [19.92, 8, 2.49, 700 / 10.5 / 10 ], [19, 12, 700 / 12], [7, 2, 250]],
    ['period=30d&project=demo', [12.92, 6, 12.92 / 6, 10], [12, 2, 500], [5, 1, 400]],
  ] as const

  for (const [query, figures, cost, sessions] of rows) {
    test(query, async () => {
      const body = await get(servers.main, query)
      expect(body.total.costUsd).toBeCloseTo(figures[0])
      expect(body.figures.sessions).toBe(figures[1])
      expect(body.figures.costPerSessionUsd).toBeCloseTo(figures[2])
      expect(body.comparison.status).toBe('ready')
      for (const [key, [current, previous, change]] of [['cost', cost], ['sessions', sessions]] as const) {
        expect(body.comparison[key].current, key).toBeCloseTo(current)
        expect(body.comparison[key].previous, key).toBeCloseTo(previous)
        expect(body.comparison[key].changePercentage, key).toBeCloseTo(change)
      }
    })
  }

  test('the rest of the overview keeps the values of the same data', async () => {
    const body = await get(servers.main, 'period=7d')
    const days = body.daily.map((d: { costUsd: number }) => d.costUsd)
    expect(days).toHaveLength(7)
    // Today, yesterday and two days ago; nothing in the four days before.
    for (const [i, cost] of [0, 0, 0, 0, 6, 2, 0.92].entries()) expect(days[i], `day ${i}`).toBeCloseTo(cost)
    for (const rows of [body.agents, body.models]) {
      expect(rows).toHaveLength(1)
      expect(rows[0].costUsd).toBeCloseTo(8.92)
    }
    expect(body.unattributedUsd).toBe(0)
  })

  test('cache use is cache reads over all input', async () => {
    // 700k read; input of the 7 days: 1M today, 1M yesterday, 3M in "otro".
    expect((await get(servers.main, 'period=7d')).figures.cacheUsePercentage).toBeCloseTo(14)
    expect((await get(servers.main, 'period=7d&project=demo')).figures.cacheUsePercentage).toBeCloseTo(35)
    expect((await get(servers.main, 'period=7d&project=otro')).figures.cacheUsePercentage).toBe(0)
    expect((await get(servers.main, 'period=7d&includeTests=1')).figures.cacheUsePercentage).toBeCloseTo(70 / 15)
  })
})

test('the four figures and their changes follow filters changed by keyboard on the open screen', async ({ page }) => {
  await page.goto(servers.main.url)
  await expectFigures(page, [/^8,92\sUS\$$/, '3', /^2,97\sUS\$$/, /^14,0\s%$/])
  await expect(card(page, 0)).toContainText(/\+140,0\s% que los 7 días anteriores/)
  await expect(card(page, 0)).toContainText(/De 5,00 a 12,00\sUS\$/)
  await expect(card(page, 1)).toContainText('Igual que los 7 días anteriores')

  await period(page, '7 días').focus()
  await page.keyboard.press('ArrowRight')
  await expect(period(page, '30 días')).toBeFocused()
  await expectFigures(page, [/^19,92\sUS\$$/, '8', /^2,49\sUS\$$/, /^6,7\s%$/])
  await expect(card(page, 0)).toContainText('Coste equivalente en 30 días')
  await expect(card(page, 0)).toContainText(/\+58,3\s% que los 30 días anteriores/)
  await expect(card(page, 1)).toContainText(/\+250,0\s%/)
  await expect(period(page, '30 días')).toBeFocused()

  await project(page).focus()
  await project(page).selectOption('demo')
  await expectFigures(page, [/^12,92\sUS\$$/, '6', /^2,15\sUS\$$/, /^10,0\s%$/])
  await expect(card(page, 0)).toContainText(/\+500,0\s%/)
  await expect(project(page)).toBeFocused()

  await period(page, '7 días').check()
  await project(page).selectOption({ label: 'Todos los proyectos' })
  const tests = page.getByRole('switch', { name: 'Incluir pruebas' })
  await tests.focus()
  await page.keyboard.press('Space')
  await expectFigures(page, [/^28,92\sUS\$$/, '4', /^7,23\sUS\$$/, /^4,7\s%$/])
  await expect(card(page, 0)).toContainText(/\+28,0\s%/)
  await expect(tests).toBeFocused()
})

test('unattributed cost counts in the total, the average and the comparison', async ({ page }) => {
  await page.goto(`${servers.cases.url}/?proyecto=atribuido`)
  await expectFigures(page, [/^50,00\sUS\$$/, '1', /^50,00\sUS\$$/])
  await expect(card(page, 0)).toContainText(/\+400,0\s%/)
  await expect(card(page, 0)).toContainText(/De 10,00 a 50,00\sUS\$/)
  await expect(strip(page)).toContainText(/48,00\sUS\$ no los asigna Claude Code/)
})

test('every case without comparison says why, never 0 %, and sessions stay when only cost cannot be compared', async ({ page }) => {
  await page.goto(servers.cases.url)
  const cost = card(page, 0)
  const sessions = card(page, 1)
  const cases: [string, RegExp, RegExp][] = [
    ['libre', /Sin comparación\. .*no tuvieron coste/, /Sin comparación\. .*no tuvieron sesiones/],
    ['cero', /Sin comparación\. .*no tuvieron coste/, /Igual que los 7 días anteriores/],
    ['raro-antes', /Sin comparación\. .*no tiene precio/, /Igual que los 7 días anteriores/],
    ['mixto-antes', /Sin comparación\. .*tokens sin precio en los 7 días anteriores/, /−50,0\s%/],
    ['raro-ahora', /Sin comparación\. .*tokens sin precio en los 7 días hasta ayer/, /\+100,0\s%/],
  ]
  for (const [name, why, change] of cases) {
    await project(page).selectOption(name)
    await expect(cost, name).toContainText(why)
    await expect(sessions, name).toContainText(change)
    await expect(cost, name).not.toContainText(ZERO)
    await expect(sessions, name).not.toContainText(ZERO)
    await expect(cost.locator('.v'), name).toContainText(/US\$|sin precio/)
  }

  await project(page).selectOption('libre')
  await period(page, 'Todo').check()
  for (const c of [cost, sessions]) {
    await expect(c).toContainText(/Sin comparación\. .*Todo/)
    await expect(c).not.toContainText(ZERO)
  }
  await expect(strip(page)).not.toContainText('Se comparan')
})

test('data one day short of the previous period, and short of the 60 days of "30 días"', async ({ page }) => {
  await page.goto(servers.short.url)
  for (const i of [0, 1]) {
    await expect(card(page, i)).toContainText(/Sin comparación\. Hacen falta 14 días cerrados de datos y hay 13/)
    await expect(card(page, i)).not.toContainText(ZERO)
  }
  await period(page, '30 días').check()
  for (const i of [0, 1]) await expect(card(page, i)).toContainText(/Hacen falta 60 días cerrados de datos y hay 13/)
})

test('while the data of a new filter is late, figures never sit under the wrong period', async ({ page }) => {
  await page.goto(servers.main.url)
  await expect(value(page, 0)).toHaveText(/8,92/)
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  await page.route('**/api/overview?*period=30d*', async (route) => {
    await gate
    await route.continue()
  })
  const asked = page.waitForRequest(/period=30d/)
  await period(page, '30 días').check()
  await asked
  const shown = (await strip(page).count()) ? await card(page, 0).innerText() : ''
  if (shown.includes('en 30 días')) expect(shown).not.toMatch(/8,92/)
  release()
  await expect(value(page, 0)).toHaveText(/19,92/)
})

test('changing a filter while the next screen is still downloading does not cancel the navigation', async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>((done) => (release = done))
  await page.goto(servers.main.url)
  await expect(value(page, 0)).toHaveText(/8,92/)
  await page.route('**/assets/*.js', async (route) => {
    await gate
    await route.continue()
  })
  const asked = page.waitForRequest(/\/assets\/.*\.js$/)
  await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: 'Agentes' }).click()
  await asked
  await period(page, '30 días').check()
  await expect(value(page, 0)).toHaveText(/19,92/)
  release()
  await expect(page.getByRole('heading', { level: 1, name: 'Agentes' })).toBeVisible()
  await expect(page).toHaveURL(/\/agentes\?periodo=30d$/)
  await expect(period(page, '30 días')).toBeChecked()
})

test('a previous cost under a cent is not written as 0', async ({ page }) => {
  await page.goto(servers.huge.url)
  // 1 000 input tokens before: 0,002 US$.
  await expect(card(page, 0)).toContainText('que los 7 días anteriores')
  await expect(card(page, 0)).not.toContainText(/De 0,00 a/)
})

/** Contrast of every visible text and delta icon of the strip against what is behind it. */
function lowContrast(page: Page) {
  return strip(page).evaluate((root) => {
    const rgba = (css: string) => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      c.fillStyle = css
      c.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data
      return [r!, g!, b!, a! / 255]
    }
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1)
    const background = (el: Element | null): number[] =>
      el ? over(rgba(getComputedStyle(el).backgroundColor), background(el.parentElement)) : [255, 255, 255, 1]
    const light = (c: number[]) =>
      [0, 1, 2]
        .map((i) => c[i]! / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
    const found: string[] = []
    let measured = 0
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const isIcon = el.tagName === 'svg'
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).join('')
      const box = el.getBoundingClientRect()
      // Screen-reader-only text takes no room.
      if ((!text && !isIcon) || box.width <= 2 || box.height <= 2) continue
      const style = getComputedStyle(el)
      const bg = background(el)
      let opacity = 1
      for (let e: Element | null = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
      const [r, g, b, a] = rgba(style.color)
      const [hi, lo] = [light(over([r!, g!, b!, a! * opacity], bg)), light(bg)].sort((x, y) => y - x)
      const ratio = (hi! + 0.05) / (lo! + 0.05)
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700)
      measured++
      if (ratio < (isIcon || large ? 3 : 4.5)) found.push(`${text || 'icon'}: ${ratio.toFixed(2)}`)
    }
    return { found, measured }
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`AA contrast in the strip and its notes, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    for (const path of [servers.main.url, `${servers.cases.url}/?proyecto=mixto-antes`, `${servers.cases.url}/?proyecto=atribuido`]) {
      await page.goto(path)
      await expect(value(page, 0)).toBeVisible()
      const { found, measured } = await lowContrast(page)
      expect(measured).toBeGreaterThan(10)
      expect(found, path).toEqual([])
    }
  })

  test(`spending more or less is told by sign and text, in the text colour, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    for (const [path, sign] of [[servers.main.url, '+'], [`${servers.cases.url}/?proyecto=mixto-antes`, '−']] as const) {
      await page.goto(path)
      const i = sign === '+' ? 0 : 1
      const delta = card(page, i).locator('.delta')
      await expect(delta).toContainText(new RegExp(`\\${sign}[\\d.,]+\\s% que los 7 días anteriores`))
      const ink = await page.locator('body').evaluate((b) => getComputedStyle(b).color)
      // The arrow and the change itself; the "De X a Y" line below is secondary text.
      const colours = await delta.evaluate((d) => [d.querySelector('svg')!, d.querySelector(':scope > span')!].map((e) => getComputedStyle(e).color))
      expect(colours).toEqual([ink, ink])
    }
  })

  test(`no horizontal scroll nor clipped figures at 375 px with large amounts, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [375, 760, 999]) {
      await page.setViewportSize({ width, height: 800 })
      for (const query of ['', '?periodo=30d', '?periodo=todo']) {
        await page.goto(`${servers.huge.url}/${query}`)
        await expect(value(page, 0)).toBeVisible()
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(overflow, `page at ${width} ${query}`).toBeLessThanOrEqual(0)
        const spilled = await strip(page).evaluate((root) =>
          [...root.querySelectorAll('dl > div')].flatMap((cell) => {
            const box = cell.getBoundingClientRect()
            const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
            const found: string[] = []
            for (let n = texts.nextNode(); n; n = texts.nextNode()) {
              const range = document.createRange()
              range.selectNodeContents(n)
              for (const r of range.getClientRects())
                if (r.width > 2 && (r.right > box.right + 1 || r.left < box.left - 1)) found.push(n.textContent!.trim())
            }
            return found
          }),
        )
        expect(spilled, `cells at ${width} ${query}`).toEqual([])
      }
    }
  })
}

async function shoot(page: Page, name: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(value(page, 0)).toBeVisible()
      await page.screenshot({ path: `e2e/.screens/resumen-${name}-${scheme}-${width}.png`, fullPage: true })
    }
  }
}

test('screenshots of the local panel for design review', async ({ page }) => {
  const shots: [string, string][] = [
    ['local-7d', servers.main.url],
    ['local-30d', `${servers.main.url}/?periodo=30d`],
    ['local-todo', `${servers.main.url}/?periodo=todo`],
    ['local-datos-cortos', servers.short.url],
    ['local-anteriores-sin-coste', `${servers.cases.url}/?proyecto=libre`],
    ['local-anteriores-sin-precio', `${servers.cases.url}/?proyecto=raro-antes`],
    ['local-anteriores-parte-sin-precio', `${servers.cases.url}/?proyecto=mixto-antes`],
    ['local-actuales-sin-precio', `${servers.cases.url}/?proyecto=raro-ahora`],
    ['local-no-asignado', `${servers.cases.url}/?proyecto=atribuido`],
    ['local-importes-grandes', servers.huge.url],
  ]
  test.setTimeout(90_000)
  for (const [name, url] of shots) {
    await page.goto(url)
    await shoot(page, name)
  }
})

test('the cloud copy shows the four figures and the comparison, without horizontal scroll', async ({ page }) => {
  const signedIn = await page.request.post(`${cloudUrl}/api/session`, {
    headers: { 'x-requested-with': 'harness-dashboard' },
    data: { credential: 'allowed' },
  })
  expect(signedIn.ok()).toBe(true)
  await page.route('https://accounts.google.com/**', (route) => route.abort())
  await page.goto(cloudUrl)
  await expect(card(page, 0)).toContainText(/% que los 7 días anteriores/)
  await expect(card(page, 1)).toContainText(/% que los 7 días anteriores/)
  await expect(strip(page).locator('dl > div')).toHaveCount(4)
  await page.setViewportSize({ width: 375, height: 800 })
  // The chart takes a moment to follow the new width.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await shoot(page, 'nube-7d')
  await page.getByRole('radio', { name: 'Todo' }).evaluate((e: HTMLElement) => e.click())
  await expect(card(page, 0)).toContainText('Sin comparación')
  await shoot(page, 'nube-todo')
})
