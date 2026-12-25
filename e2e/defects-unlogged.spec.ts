import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, startServer, test } from './fixtures'

// Everything here is invented.
const LONG = 'plataforma-de-reservas-para-talleres-de-ceramica-y-grabado-beta'
const HOUR = 3_600_000
const url = (project: string, n: number) => `https://github.com/ejemplo/${project}/pull/${n}`

/** Newest first. */
const SEVEN: [string, number][] = [
  ['taller', 71], ['reservas', 68], [LONG, 66], ['taller', 65], ['reservas', 64], ['taller', 60], [LONG, 58],
]

/** A session with coder per unlogged pull request, and a note with other ones. */
function seed(home: string, prs: [string, number, string?][]) {
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), content)
  }
  const session = (id: string, project: string, hours: number, links: object[]) => {
    const at = new Date(Date.now() - hours * HOUR).toISOString()
    const base = { timestamp: at, cwd: `/home/nobody/${project}`, sessionId: id }
    const reply = (msg: string) => ({
      ...base, type: 'assistant',
      message: { id: msg, model: 'claude-opus-4-8', role: 'assistant', content: [], usage: { input_tokens: 1000, output_tokens: 1000 } },
    })
    const dir = `.claude/projects/${project}/${id}`
    put(`${dir}.jsonl`, [reply(id), ...links].map((l) => JSON.stringify(l)).join('\n') + '\n')
    put(`${dir}/subagents/agent-1.jsonl`, JSON.stringify(reply(`${id}-sub`)) + '\n')
    put(`${dir}/subagents/agent-1.meta.json`, JSON.stringify({ agentType: 'coder' }))
  }
  // Two days old and older, one hour apart: the first one is the newest.
  prs.forEach(([project, n, link], i) =>
    session(`s${n}`, project, 48 + i, [
      { type: 'pr-link', prNumber: n, prUrl: link ?? url(project, n), prRepository: `ejemplo/${project}` },
    ]))
  session('noted', 'anotado', 48, [])
  const day = new Date(Date.now() - 72 * HOUR).toLocaleDateString('sv')
  put(
    'vault/Aprendizajes/Agentes/Defectos.md',
    '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n' +
      Array.from({ length: 12 }, (_, i) => `| ${day} | anotado | ${url('anotado', i + 1)} | 0/${i % 3}/1 | 0/1/0 | anotada |`).join('\n') +
      '\n',
  )
}

const section = (page: Page) =>
  page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Defectos por pull request' }) })
const pending = (page: Page) => page.getByRole('region', { name: 'Pendiente de ti' })
const notice = (page: Page) => pending(page).locator('.pend')
const count = (page: Page) => notice(page).locator('> summary .num')
const shown = (page: Page) => notice(page).getByRole('link').filter({ visible: true })
const name = ([p, n]: [string, number, string?]) => `${p} #${n}`

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const cut = await pending(page).locator('*').evaluateAll((els) =>
    els.filter((el) => {
      if (!el.checkVisibility() || el.closest('svg')) return false
      const box = el.getBoundingClientRect()
      if (box.width <= 1) return false
      return box.right > window.innerWidth + 1 || (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
    }).map((el) => `${el.tagName} ${el.textContent?.slice(0, 60)}`))
  expect(cut).toEqual([])
}

async function shots(page: Page, state: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [375, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.screenshot({ path: `e2e/.screens/calidad-${state}-${scheme}-${width}.png`, fullPage: true })
    }
  }
}

function withPulls(prs: [string, number, string?][], port: number, body: (url: () => string) => void) {
  let server: Awaited<ReturnType<typeof startServer>>
  test.beforeAll(async ({}, info) => {
    server = await startServer(port + info.parallelIndex, { seed: (home) => seed(home, prs) })
  })
  test.afterAll(async () => server?.stop())
  body(() => server.url)
}

test.describe('seven unlogged pull requests', () => {
  withPulls(SEVEN, 4480, (origin) => {
    test('shows the count, the three newest as links and the rest behind "Ver los otros 4"', async ({ page }) => {
      await page.goto(`${origin()}/calidad`)
      await expect(count(page)).toHaveText('7')
      await expect(notice(page)).toContainText('Pull requests sin anotar')
      await expect(notice(page)).toContainText('No cuentan en los gráficos ni en las medias.')
      await expect(shown(page)).toHaveText(SEVEN.slice(0, 3).map(name))
      for (const [i, [p, n]] of SEVEN.slice(0, 3).entries()) await expect(shown(page).nth(i)).toHaveAttribute('href', url(p, n))
      await shots(page, 'sin-anotar')
      await notice(page).getByText('Ver los otros 4').click()
      await expect(shown(page)).toHaveText(SEVEN.map(name))
      await shots(page, 'sin-anotar-abierto')
    })

    test('keeps the unlogged ones out of the points and the table', async ({ page }) => {
      await page.goto(`${origin()}/calidad?periodo=todo`)
      for (const agent of ['coder', 'qa']) {
        const list = section(page).getByRole('list', { name: new RegExp(`Defectos graves de ${agent}`) })
        await expect(list.getByRole('button')).toHaveCount(12)
      }
      await section(page).getByText('Ver como tabla').click()
      const table = section(page).locator('.astable table')
      await expect(table.getByRole('row')).toHaveCount(13)
      for (const pull of SEVEN) await expect(table).not.toContainText(name(pull))
    })

    test('the period keeps it and the project filters it, on the open screen', async ({ page }) => {
      await page.goto(`${origin()}/calidad?periodo=todo`)
      await expect(notice(page)).toContainText('Pull requests sin anotar7')
      for (const period of ['7 días', '30 días', 'Todo']) {
        await page.getByRole('radio', { name: period }).check({ force: true })
        await expect(notice(page)).toContainText('Pull requests sin anotar7')
      }
      const project = page.getByLabel('Proyecto')
      await project.focus()
      for (const [value, total] of [['taller', 3], ['reservas', 2], [LONG, 2]] as const) {
        await project.selectOption({ label: value })
        await expect(notice(page)).toContainText(`Pull requests sin anotar${total}`)
        await expect(shown(page)).toHaveText(SEVEN.filter(([p]) => p === value).map(name))
        await expect(notice(page).getByText(/Ver los otros/)).toHaveCount(0)
        await expect(project).toBeFocused()
      }
      await project.selectOption({ label: 'anotado' })
      await expect(section(page).getByRole('group', { name: /^coder\b/ })).toBeVisible()
      await expect(notice(page)).toHaveCount(0)
      await project.selectOption({ label: 'Todos los proyectos' })
      await expect(notice(page)).toContainText('Pull requests sin anotar7')
    })

    test('works with the keyboard', async ({ page }) => {
      await page.goto(`${origin()}/calidad`)
      await expect(shown(page)).toHaveCount(3)
      await page.getByRole('switch', { name: 'Incluir pruebas' }).focus()
      const first = shown(page).first()
      for (let i = 0; i < 60 && !(await first.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab')
      await expect(first).toBeFocused()
      expect(await first.evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe('none')
      await page.keyboard.press('Tab')
      await expect(shown(page).nth(1)).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(shown(page).nth(2)).toBeFocused()
      await page.keyboard.press('Tab')
      const summary = notice(page).locator('summary').filter({ hasText: 'Ver los otros' })
      await expect(summary).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(shown(page)).toHaveCount(7)
      await page.keyboard.press('Tab')
      await expect(shown(page).nth(3)).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Space')
      await expect(shown(page)).toHaveCount(3)
    })

    test('fits in 375 px with long names, closed and open', async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 800 })
      for (const project of ['', `?proyecto=${LONG}`]) {
        await page.goto(`${origin()}/calidad${project}`)
        await expect(shown(page).first()).toBeVisible()
        await noSideScroll(page)
      }
      await page.goto(`${origin()}/calidad`)
      await notice(page).getByText('Ver los otros 4').click()
      await expect(shown(page)).toHaveCount(7)
      await noSideScroll(page)
      for (const link of await shown(page).all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    })
  })
})

for (const [total, port, text] of [
  [1, 4490, 'No cuenta en los gráficos ni en las medias.'],
  [3, 4500, 'No cuentan en los gráficos ni en las medias.'],
  [4, 4510, 'No cuentan en los gráficos ni en las medias.'],
] as const)
  test.describe(`${total} unlogged`, () => {
    withPulls(SEVEN.slice(0, total), port, (origin) => {
      test(`shows ${Math.min(total, 3)} links${total > 3 ? ' and the rest folded' : ' and nothing folded'}`, async ({ page }) => {
        await page.goto(`${origin()}/calidad`)
        await expect(count(page)).toHaveText(String(total))
        await expect(notice(page)).toContainText(text)
        await expect(shown(page)).toHaveText(SEVEN.slice(0, Math.min(total, 3)).map(name))
        await expect(notice(page).getByText(/Ver los otros/)).toHaveText(total > 3 ? [`Ver los otros ${total - 3}`] : [])
      })
    })
  })

test.describe('a session whose link is not https', () => {
  withPulls([['taller', 5], ['taller', 6, 'javascript:window.__pwned=1'], ['taller', 7, 'http://example.com/pull/7']], 4520, (origin) => {
    test('never becomes a link that is not https', async ({ page }) => {
      await page.goto(`${origin()}/calidad`)
      await expect(notice(page)).toContainText('Pull request sin anotar')
      const hrefs = await notice(page).locator('a').evaluateAll((els) => els.map((e) => e.getAttribute('href')))
      expect(hrefs.filter((h) => !h?.startsWith('https://'))).toEqual([])
    })
  })
})
