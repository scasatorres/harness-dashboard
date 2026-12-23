// Acceptance tests of 0.3.0: unassigned cost and the generic agent. All data is invented.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test as base, type Page } from '@playwright/test'
import { expect, setQuota, startServer } from './fixtures'

const at = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(10, 0, 0, 0)
  return new Date(Math.min(d.getTime(), Date.now() - 60_000)).toISOString()
}

const MODEL = 'claude-sonnet-5-6' // 1M input + 50k output = 2.50 US$
const SECRET = 'TEXTOSECRETO'

interface Sub { agent: string; skill?: string }
interface Spec { id: string; cwd: string; days: number; state?: number; subs?: Sub[]; zero?: boolean }

const SUBS: Sub[] = [
  { agent: 'general-purpose', skill: 'security-review' },
  { agent: 'general-purpose', skill: 'research' },
  { agent: 'general-purpose' },
  { agent: 'general-purpose', skill: 'mi-skill' },
  { agent: 'coder' },
]
// mix: 15 assigned + 10 unassigned. solo: 0 + 7. vieja: 2.5 + 3. limpia: 2.5 + 0. prueba: 2.5 + 1.5.
const SESSIONS: Spec[] = [
  { id: 'mix', cwd: '/home/nobody/uno', days: 1, state: 25, subs: SUBS },
  { id: 'solo', cwd: '/home/nobody/solo', days: 1, state: 7, zero: true },
  { id: 'vieja', cwd: '/home/nobody/dos', days: 20, state: 5.5 },
  { id: 'limpia', cwd: '/home/nobody/limpio', days: 1 },
  { id: 'prueba', cwd: '/private/tmp/x', days: 1, state: 4 },
]

function seed(home: string) {
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), text)
  }
  for (const s of SESSIONS) {
    const head = { timestamp: at(s.days), cwd: s.cwd, gitBranch: 'main', sessionId: s.id }
    const reply = (id: string, extra: object = {}) => ({
      ...head, ...extra, type: 'assistant',
      message: {
        id, model: MODEL, content: [{ type: 'text', text: SECRET }],
        usage: { input_tokens: s.zero ? 0 : 1_000_000, output_tokens: s.zero ? 0 : 50_000 },
      },
    })
    const lines: object[] = [
      { ...head, type: 'user', message: { role: 'user', content: SECRET } },
      reply(`${s.id}-main`),
      { type: 'ai-title', aiTitle: `Sesión ${s.id}` },
    ]
    if (s.state !== undefined)
      lines.push({
        type: 'cost-state', totalCostUSD: s.state,
        modelUsage: { [MODEL]: { inputTokens: 20_000_000, outputTokens: 1_000_000, cacheReadInputTokens: 0, costUSD: s.state } },
      })
    const dir = `.claude/projects/${s.id}`
    put(`${dir}/${s.id}.jsonl`, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
    s.subs?.forEach((sub, i) => {
      const line = reply(`${s.id}-sub${i}`, sub.skill ? { attributionSkill: sub.skill } : {})
      put(`${dir}/${s.id}/subagents/agent-${i}.jsonl`, JSON.stringify(line) + '\n')
      put(`${dir}/${s.id}/subagents/agent-${i}.meta.json`, JSON.stringify({ agentType: sub.agent, description: SECRET }))
    })
  }
  mkdirSync(join(home, 'vault'), { recursive: true })
}

type Server = Awaited<ReturnType<typeof startServer>>
const test = base.extend<{}, { server: Server }>({
  server: [
    async ({}, use, info) => {
      const server = await startServer(4420 + info.parallelIndex, { seed, env: { HARNESS_DASHBOARD_DIGEST: '' } })
      setQuota(server.home, [20, 3600], [20, 3600])
      await use(server)
      await server.stop()
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ server }, use) => use(server.url),
})

const usd = (n: number) => `${n.toFixed(2).replace('.', ',')}\\sUS\\$`
const note = (n: number) => new RegExp(`(^|[^\\d])${usd(n)} no (los |se )?(est[aá]n? )?asigna`)
const anyNote = /no (los |se |lo )?asigna/
const FORBIDDEN = /sin atribuir|unattributed|general-purpose/i
const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name }).click()
const project = (page: Page, label: string) =>
  page.getByRole('combobox', { name: 'Proyecto' }).selectOption({ label })
/** Visible text plus accessible names and tooltips. */
const everything = (page: Page) =>
  page.evaluate(() =>
    [document.body.textContent, ...[...document.querySelectorAll('[aria-label],[title],[alt]')].map(
      (e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')} ${e.getAttribute('alt')}`)].join(' '))
const sum = (rows: any[], key: string) => rows.reduce((n, r) => n + (r[key] ?? 0), 0)

const CASES = [
  { q: 'period=7d', total: 34.5, un: 17 },
  { q: 'period=30d', total: 40, un: 20 },
  { q: 'period=all', total: 40, un: 20 },
  { q: 'period=7d&includeTests=1', total: 38.5, un: 18.5 },
  { q: 'period=7d&project=uno', total: 25, un: 10 },
  { q: 'period=7d&project=solo', total: 7, un: 7 },
  { q: 'period=7d&project=limpio', total: 2.5, un: 0 },
  { q: 'period=7d&project=dos', total: 0, un: 0 },
  { q: 'period=30d&project=dos', total: 5.5, un: 3 },
]

for (const c of CASES) {
  test(`API: totals include unassigned cost and rows do not (${c.q})`, async ({ request }) => {
    const get = async (p: string) => (await request.get(`/api/${p}?${c.q}`)).json()
    const [overview, agents, sessions] = [await get('overview'), await get('agents'), await get('sessions')]
    expect(overview.total.costUsd ?? 0).toBeCloseTo(c.total)
    expect(agents.total.costUsd ?? 0).toBeCloseTo(c.total)
    expect(sum(sessions.sessions, 'periodCostUsd')).toBeCloseTo(c.total)
    for (const r of [overview, agents, sessions]) expect(r.unattributedUsd).toBeCloseTo(c.un)
    for (const rows of [overview.agents, overview.models, agents.agents]) {
      expect(sum(rows, 'costUsd')).toBeCloseTo(c.total - c.un)
      if (c.total > c.un) expect(sum(rows, 'sharePercentage')).toBeCloseTo(100)
      expect(JSON.stringify(rows)).not.toMatch(/sin atribuir|unattributed/i)
    }
    const generic = agents.agents.find((a: any) => a.agent === 'general-purpose')
    if (generic) {
      expect(sum(generic.bySkill, 'costUsd')).toBeCloseTo(generic.costUsd)
      expect(sum(generic.bySkill, 'launches')).toBe(generic.launches)
      expect(sum(generic.bySkill, 'totalTokens')).toBe(generic.totalTokens)
      expect(sum(generic.bySkill, 'sharePercentage')).toBeCloseTo(generic.sharePercentage)
      expect(generic.bySkill.map((s: any) => s.label).sort()).toEqual(
        ['Investigación', 'Revisión de seguridad', 'Sin skill', 'mi-skill'].sort())
    }
  })
}

test('no conversation text is stored or served', async ({ server, request }) => {
  const stored = readdirSync(join(server.home, 'data'), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), 'utf8'))
  expect(stored.length).toBeGreaterThan(4)
  expect(stored.join('')).not.toContain(SECRET)
  for (const p of ['overview', 'agents', 'sessions', 'sessions/mix', 'skills'])
    expect(await (await request.get(`/api/${p}?period=all`)).text(), p).not.toContain(SECRET)
})

test('vault digest: one line with the unassigned cost, generic agent by skill', async ({ server }) => {
  const file = join(server.home, 'vault/Proyectos/harness-dashboard/Resumen de uso.md')
  await expect.poll(() => { try { return readFileSync(file, 'utf8') } catch { return '' } }).not.toBe('')
  const text = readFileSync(file, 'utf8')
  expect(text).not.toMatch(FORBIDDEN)
  const tableRows = text.split('\n').filter((l) => l.startsWith('|'))
  expect(tableRows.join('\n')).not.toMatch(anyNote)
  for (const label of ['Agente genérico', 'Revisión de seguridad', 'Investigación', 'Sin skill', 'mi-skill'])
    expect(tableRows.join('\n'), label).toContain(label)
  const totals = text.split('\n').filter((l) => !l.startsWith('|') && /US\$/.test(l))
  // One line under each total: 7 days and 30 days.
  const lines = totals.filter((l) => anyNote.test(l))
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatch(note(17))
  expect(lines[1]).toMatch(note(20))
})

test('screens: note follows filters changed with the screen mounted', async ({ page }) => {
  for (const screen of ['Resumen', 'Agentes', 'Sesiones']) {
    await page.goto('/')
    await nav(page, screen)
    const main = page.getByRole('main')
    // The open session in the wide list has its own line, so it is left out here.
    const notes = main.locator('p:not(article p)').filter({ hasText: anyNote })
    const check = async (step: string, value: number) => {
      const where = `${screen}: ${step}`
      if (value) {
        await expect(notes.first(), where).toHaveText(note(value))
        await expect(notes, where).toHaveCount(1)
      } else await expect(notes, where).toHaveCount(0)
      expect(await everything(page), where).not.toMatch(FORBIDDEN)
    }
    await check('7d', 17)
    await page.getByRole('radio', { name: '30 días' }).check()
    await check('30d', 20)
    await project(page, 'uno')
    await check('uno', 10)
    await project(page, 'limpio')
    await check('limpio', 0)
    await project(page, 'solo')
    await check('solo', 7)
    await page.getByRole('radio', { name: '7 días' }).check()
    await project(page, 'dos')
    await check('dos 7d, empty', 0)
    await page.getByRole('radio', { name: '30 días' }).check()
    await check('dos 30d', 3)
    await project(page, 'Todos los proyectos')
    await page.getByRole('radio', { name: '7 días' }).check()
    await page.getByText('Incluir pruebas').click()
    await check('tests', 18.5)
    await page.getByText('Incluir pruebas').click()
    await check('no tests', 17)
  }
})

test('all-unattributed period: no empty or broken screen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
  await page.goto('/')
  await project(page, 'solo')
  const main = page.getByRole('main')
  for (const screen of ['Resumen', 'Agentes', 'Sesiones']) {
    await nav(page, screen)
    await expect(main.getByText(note(7)), screen).toBeVisible()
    await expect(main.getByText(new RegExp(usd(7))).first(), screen).toBeVisible()
    await expect(main.getByText(/NaN|Infinity|undefined|null/), screen).toHaveCount(0)
    await expect(main.getByRole('alert'), screen).toHaveCount(0)
  }
  await nav(page, 'Resumen')
  const daily = page.getByRole('region', { name: 'Coste equivalente por día' })
  await daily.getByText('Ver como tabla').click()
  expect(errors).toEqual([])
})

test('session detail: note per session, skills of the generic agent, switching sessions', async ({ page }) => {
  await page.goto('/sesiones/mix')
  const article = page.getByRole('article')
  await expect(article.getByText(anyNote)).toHaveText(note(10))
  await expect(article.getByRole('table').first()).toBeVisible()
  for (const label of ['Agente genérico', 'Revisión de seguridad', 'Investigación', 'Sin skill', 'mi-skill'])
    await expect(article.getByRole('table').first(), label).toContainText(label)
  expect(await everything(page)).not.toMatch(FORBIDDEN)

  await page.getByRole('link', { name: /Sesión solo/ }).click()
  await expect(article.getByRole('heading', { name: 'Sesión solo' })).toBeVisible()
  await expect(article.getByText(anyNote)).toHaveText(note(7))
  await expect(article.getByText(/NaN|Infinity|undefined/)).toHaveCount(0)

  await page.getByRole('link', { name: /Sesión limpia/ }).click()
  await expect(article.getByRole('heading', { name: 'Sesión limpia' })).toBeVisible()
  await expect(article.getByText(anyNote)).toHaveCount(0)
})

test('agents and overview rankings: generic agent with its skills', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('radio', { name: '30 días' }).check()
  await nav(page, 'Agentes')
  const main = page.getByRole('main')
  await expect(main.getByText('Agente genérico').first()).toBeVisible()
  for (const label of ['Revisión de seguridad', 'Investigación', 'Sin skill', 'mi-skill'])
    await expect(main.getByText(label).first(), label).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const)
  for (const width of [375, 1280]) {
    test(`layout ${scheme} ${width}: note and skills visible, no horizontal scroll`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      for (const [path, value] of [['/', 17], ['/agentes', 17], ['/sesiones', 17], ['/sesiones/mix', 10]] as const) {
        await page.goto(path)
        await expect(page.getByRole('main').getByText(note(value)).first(), path).toBeVisible()
        if (path !== '/sesiones') await expect(page.getByText('Revisión de seguridad').first(), path).toBeVisible()
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect(overflow, path).toBeLessThanOrEqual(0)
        await page.screenshot({ path: `e2e/.screens/${path.replaceAll('/', '_')}-${scheme}-${width}.png`, fullPage: true })
      }
    })
  }

test('old summary without a log still shows, with unknown skill', async ({ server, request }) => {
  // Runs on its own copy of the data: a 0.2.0 summary (no skill field, version 3) whose log is gone.
  const dir = join(server.home, 'data/sessions')
  const mix = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).find((t) => JSON.parse(t).id === 'mix')!
  const old = JSON.parse(mix.replaceAll('mix', 'antigua'))
  old.schemaVersion = 3
  for (const part of Object.values<any>(old.parts)) delete part.skill
  writeFileSync(join(dir, 'antigua.json'), JSON.stringify(old))
  const response = await request.get('/api/sessions/antigua')
  expect(response.status()).toBe(200)
  const detail = await response.json()
  const generic = detail.agents.filter((a: any) => a.agent === 'general-purpose')
  expect(generic.length).toBeGreaterThan(0)
  expect(generic.map((a: any) => a.skill)).toEqual(generic.map(() => 'Skill desconocida'))
  expect(detail.costUsd).toBeCloseTo(25)
})

// A priced model must never read "sin precio" just because nothing was assigned in the period.
test('all-unattributed period: a priced model is not shown as "sin precio"', async ({ page }) => {
  await page.goto('/')
  await project(page, 'solo')
  await nav(page, 'Agentes')
  const table = page.getByRole('table', { name: /por agente/ })
  await expect(table.getByRole('row', { name: /Sesión principal/ })).toBeVisible()
  await expect(table.getByRole('row', { name: /Sesión principal/ })).not.toContainText('sin precio')
  await page.goto('/sesiones/solo')
  await expect(page.getByRole('article').getByRole('table')).not.toContainText('sin precio')
})

test('session with cost and no assistant message at all: every screen still works', async ({ page }) => {
  const server = await startServer(4440 + test.info().parallelIndex, {
    seed(home) {
      const lines = [
        { type: 'user', timestamp: at(1), cwd: '/home/nobody/nada', sessionId: 'nada', message: { role: 'user', content: 'hola' } },
        { type: 'ai-title', aiTitle: 'Sesión nada' },
        { type: 'cost-state', totalCostUSD: 6, modelUsage: { [MODEL]: { inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 0, costUSD: 6 } } },
      ]
      mkdirSync(join(home, '.claude/projects/nada'), { recursive: true })
      writeFileSync(join(home, '.claude/projects/nada/nada.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
    },
  })
  try {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    for (const path of ['/', '/agentes', '/sesiones', '/sesiones/nada']) {
      await page.goto(server.url + path)
      const main = page.getByRole('main')
      await expect(main.getByText(note(6)).first(), path).toBeVisible()
      await expect(main.getByText(/NaN|Infinity|undefined|sin precio/), path).toHaveCount(0)
      await expect(main.getByRole('alert'), path).toHaveCount(0)
      expect(await everything(page), path).not.toMatch(FORBIDDEN)
    }
    expect(errors).toEqual([])
  } finally {
    await server.stop()
  }
})
