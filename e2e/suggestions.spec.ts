import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, startServer, test } from './fixtures'
import { put, session } from './quality-seed'

// Acceptance tests of who finds the serious defects and of the lesson suggestions. Everything here is invented.
const LOG = '| Fecha | Proyecto | PR | coder | qa | Halla | Rondas | Origen |\n|---|---|---|---|---|---|---|---|'
const LESSONS = '| Lección | Ámbito | Veces | Proyectos | Desde | Repetida | Estado |\n|---|---|---|---|---|---|---|'
const NOTES = 'vault/Aprendizajes/Agentes'
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('sv')

let n = 0
const pr = (ago: number, serious: number, halla = '—', rounds = '—', project = 'taller') =>
  `| ${day(ago)} | ${project} | https://github.com/ejemplo/${project}/pull/${++n} | 0/${serious}/0 | — | ${halla} | ${rounds} | anotada |`
const lesson = (text: string, ago: number | null, project = 'taller', repeated: number | null = null) =>
  `| ${text} | general | 1 | ${project} | ${ago === null ? '' : day(ago)} | ${repeated === null ? '' : day(repeated)} | activa |`
const ten = (from: number, serious: number) => Array.from({ length: 10 }, (_, i) => pr(from - i, serious))

/**
 * Batch of 60 days ago: 1,0 before and 2,0 after. Batch of 3 days ago: not 10 after.
 * 25 pull requests of coder after the old batch. 17 loaded lessons of coder.
 */
function seed(home: string) {
  n = 0
  session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
  session(home, { id: 'b', project: 'reservas', days: 1, agents: { coder: 1 } })
  session(home, { id: 'c', project: 'vacio', days: 1, agents: { coder: 1 } })
  put(home, `${NOTES}/Defectos.md`, [LOG,
    ...ten(70, 1), ...ten(59, 2), ...ten(45, 0),
    pr(2, 3, '1/2/0/0/0', '3'),
    pr(2, 2, '1/0/0/0/0', '1', 'reservas'),
    pr(5, 2),
    pr(2, 0, '—', '2'),
    pr(20, 1, '0/0/1/0/0', '5'),
    ''].join('\n'))
  put(home, `${NOTES}/coder.md`, [LESSONS,
    lesson('Candidata vieja', 60, 'reservas'),
    lesson('Repetida vieja', 60, 'reservas', 40),
    ...Array.from({ length: 6 }, (_, i) => lesson(`Reciente ${i + 1}`, 3)),
    ...Array.from({ length: 9 }, (_, i) => lesson(`Sin alta ${i + 1}`, null)),
    ''].join('\n'))
}

const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name })
const learn = (page: Page) => region(page, /^Aprendizajes/)
const pending = (page: Page) => region(page, 'Pendiente de ti')
const finders = (page: Page) => page.locator('.finders')
const lessonItem = (page: Page, text: string) => learn(page).locator('li > details').filter({ hasText: text })
const text = async (page: Page) => (await finders(page).innerText()).replace(/\s+/g, ' ')
const period = (page: Page, name: string) => page.getByRole('radio', { name }).check({ force: true })
const focused = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? 'BODY' : document.activeElement?.textContent ?? ''))
const openAll = (page: Page) => page.locator('main details').evaluateAll((els) => els.forEach((e) => ((e as HTMLDetailsElement).open = true)))
const overflow = (page: Page) => page.evaluate(() => {
  const wide = [...document.querySelectorAll('main *')].filter((el) => {
    if (!el.checkVisibility() || el.closest('svg, .vh, caption')) return false
    const box = el.getBoundingClientRect()
    return box.width > 1 && (box.right > window.innerWidth + 1 || (getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth))
  }).map((el) => `${el.tagName}.${el.getAttribute('class')} ${el.textContent?.slice(0, 40)}`)
  return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, wide }
})

async function shots(page: Page, name: string) {
  const dir = process.env.HD_SHOTS ?? join('e2e', '.screens')
  mkdirSync(dir, { recursive: true })
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.screenshot({ path: join(dir, `calidad-${name}-${width}.png`), fullPage: true })
    for (const [part, locator] of [['quien', finders(page)], ['pendiente', pending(page)], ['lecciones', learn(page)]] as const)
      if (await locator.isVisible()) await locator.screenshot({ path: join(dir, `calidad-${name}-${part}-${width}.png`) })
  }
}

let server: Awaited<ReturnType<typeof startServer>>
const serve = (port: number, seeding: (home: string) => void) => {
  test.beforeAll(async ({}, info) => {
    server = await startServer(port + info.parallelIndex, { seed: seeding })
  })
  test.afterAll(async () => server?.stop())
}
const open = async (page: Page) => {
  await page.goto(`${server.url}/calidad`)
  await expect(finders(page)).toBeVisible()
  await expect(learn(page).getByRole('group', { name: 'coder', exact: true })).toBeVisible()
}

test.describe('who finds and suggestions', () => {
  serve(5100, seed)

  test('3: shares, rows that do not add up, rounds, following period and project', async ({ page }) => {
    await open(page)
    await period(page, '30 días')
    await expect(finders(page)).toContainText(/Solo 3 de los 5 pull requests de coder/)
    let body = await text(page)
    expect(body).toMatch(/qa 1 25 ?%.*Revisión 2 50 ?%.*designer 1 25 ?%.*CI 0 0 ?%.*Usuario 0 0 ?%/)
    expect(body).toMatch(/En 1 pull request.*no suman/)
    expect(body).toMatch(/2,8 rondas.*sobre 4 pull requests/)

    await period(page, '7 días')
    await expect(finders(page)).toContainText(/Solo 2 de los 4 pull requests de coder/)
    body = await text(page)
    expect(body).toMatch(/qa 1 33 ?%.*Revisión 2 67 ?%.*designer 0 0 ?%/)
    expect(body).toMatch(/2,0 rondas.*sobre 3 pull requests/)

    // Only a row that does not add up: no share, but its round counts.
    await page.getByLabel('Proyecto').selectOption({ label: 'reservas' })
    await expect(finders(page)).toContainText(/1,0 rondas.*sobre 1 pull request\./)
    await expect(finders(page)).toContainText(/no suman/)
    await expect(finders(page)).not.toContainText(/%|NaN|Ningún defecto grave/)

    await page.getByLabel('Proyecto').selectOption({ label: 'vacio' })
    // Without a pull request in the period the block gives way to the empty state.
    await expect(region(page, 'Defectos por pull request')).toContainText(/Ningún pull request/)
    await expect(finders(page)).toHaveCount(0)
  })

  test('4: repeated, candidate and batches, whatever project and period', async ({ page }) => {
    await open(page)
    await openAll(page)
    await expect(lessonItem(page, 'Repetida vieja')).toContainText('No funciona: cámbiala o refuérzala')
    await expect(lessonItem(page, 'Repetida vieja')).not.toContainText('retirar o fusionar')
    await expect(lessonItem(page, 'Candidata vieja')).toContainText('Candidata a retirar o fusionar')
    await expect(lessonItem(page, 'Candidata vieja')).toContainText(/25 pull requests/)
    await expect(lessonItem(page, 'Reciente 1')).not.toContainText('retirar o fusionar')
    await expect(lessonItem(page, 'Sin alta 1')).not.toContainText('retirar o fusionar')
    await expect(pending(page)).toContainText('Candidata vieja')
    await expect(pending(page)).toContainText(/25 pull requests sin repetirse/)

    const headings = await learn(page).getByRole('heading', { level: 5 }).allInnerTexts()
    expect(headings).toHaveLength(3)
    expect(headings[2]).toContain('Sin fecha de alta')
    await expect(learn(page)).toContainText(/1,0 en los 10 anteriores, 2,0 en los 10 siguientes.*tanda entera/i)
    await expect(learn(page)).toContainText(/faltan datos/i)
    await expect(pending(page)).toContainText(/pasaron de 1,0 a 2,0/)

    for (const name of ['7 días', 'Todo']) {
      await period(page, name)
      await openAll(page)
      await expect(lessonItem(page, 'Candidata vieja')).toContainText(/25 pull requests/)
      await expect(pending(page)).toContainText(/pasaron de 1,0 a 2,0/)
    }
    await page.getByLabel('Proyecto').selectOption({ label: 'reservas' })
    await expect(learn(page)).not.toContainText('Reciente 1')
    await openAll(page)
    await expect(lessonItem(page, 'Candidata vieja')).toContainText(/25 pull requests/)
    await expect(learn(page)).toContainText(/1,0 en los 10 anteriores, 2,0 en los 10 siguientes/)
  })

  test('4d: the hint is not a pending item and its link opens the folded batch', async ({ page }) => {
    await open(page)
    await expect(lessonItem(page, 'Candidata vieja')).toBeHidden()
    const link = pending(page).getByRole('link', { name: /Ver la tanda/ })
    await link.press('Enter')
    await expect(learn(page).getByRole('heading', { level: 5 }).filter({ hasText: /\(2\)/ })).toBeInViewport()
    await expect(lessonItem(page, 'Candidata vieja')).toBeVisible()
    await expect.poll(() => focused(page)).toContain('1,0 en los 10 anteriores')
  })

  test('4d: under a project filter every hint link still opens its batch', async ({ page }) => {
    await open(page)
    // No lesson of the worse batch was seen in this project.
    await page.getByLabel('Proyecto').selectOption({ label: 'taller' })
    await expect(learn(page)).not.toContainText('Candidata vieja')
    const link = pending(page).getByRole('link', { name: /Ver la tanda/ })
    if (await link.count()) {
      test.info().annotations.push({ type: 'hint', description: 'shown under the filter' })
      console.log('hint link shown under the project filter')
      await link.press('Enter')
      await expect.poll(() => focused(page), 'the link takes the focus to its batch').toContain('1,0 en los 10 anteriores')
    }
  })

  test('6: 375 px closed and opened, with screenshots', async ({ page }) => {
    await open(page)
    await shots(page, 'sugerencias')
    await pending(page).locator('summary').filter({ hasText: 'retirar o fusionar' }).click()
    await pending(page).getByRole('link', { name: /Ver la tanda/ }).click()
    await lessonItem(page, 'Candidata vieja').locator('summary').click()
    await shots(page, 'sugerencias-abiertas')
    await page.setViewportSize({ width: 375, height: 800 })
    await openAll(page)
    expect(await overflow(page)).toEqual({ page: 0, wide: [] })
  })

  test('5: defects failing leaves the lessons and the rest', async ({ page }) => {
    await page.route('**/api/defects**', (route) => route.fulfill({ status: 500, json: { error: 'inventado' } }))
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText('Candidata vieja')
    await openAll(page)
    await expect(pending(page)).toContainText(/no se han podido leer/i)
    await expect(pending(page)).not.toContainText('Nada pendiente')
    await expect(region(page, 'Gasto de calidad').getByRole('heading', { name: 'Construir' })).toBeVisible()
  })

  test('5: learnings failing leaves who finds', async ({ page }) => {
    await page.route('**/api/learnings**', (route) => route.fulfill({ status: 500, json: { error: 'inventado' } }))
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText(/No se han podido leer/)
    await expect(finders(page)).toContainText(/rondas/)
    await expect(pending(page)).not.toContainText(/Ver la tanda|Nada pendiente/)
  })
})

test.describe('no data in the period, then no serious defect', () => {
  serve(5120, (home) => {
    n = 0
    session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
    session(home, { id: 'b', project: 'reservas', days: 1, agents: { coder: 1 } })
    put(home, `${NOTES}/Defectos.md`, [LOG,
      pr(20, 1, '1/0/0/0/0', '1'), pr(2, 1),
      pr(2, 0, '0/0/0/0/0', '—', 'reservas'),
      ''].join('\n'))
  })

  test('3: empty states, unknown never as 0, and the focus stays', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await page.getByLabel('Proyecto').selectOption({ label: 'taller' })
    await period(page, '7 días')
    await expect(finders(page)).toContainText(/Ningún pull request en 7 días tiene este dato/)
    await expect(finders(page)).not.toContainText(/%|rondas de revisión de media|Todavía no hay datos/)
    await shots(page, 'sin-datos-periodo')
    await finders(page).getByRole('button', { name: 'Ver todo el periodo' }).press('Enter')
    await expect(finders(page)).toContainText(/Solo 1 de los 2/)
    await expect.poll(() => focused(page)).not.toBe('BODY')

    await page.getByLabel('Proyecto').selectOption({ label: 'reservas' })
    await expect(finders(page)).toContainText(/Ningún defecto grave/)
    await expect(finders(page)).not.toContainText(/NaN|%|0,0|rondas de revisión de media/)
    await shots(page, 'sin-graves')
  })
})

test.describe('log without the new columns', () => {
  serve(5140, (home) => {
    session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
    put(home, `${NOTES}/Defectos.md`, `| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n| ${day(2)} | taller | https://github.com/ejemplo/taller/pull/1 | 0/2/0 | — | anotada |\n`)
  })

  test('3: no data at all is said, never shown as zeros', async ({ page }) => {
    await page.goto(`${server.url}/calidad`)
    await expect(finders(page)).toContainText('Todavía no hay datos')
    await expect(finders(page)).not.toContainText(/\d/)
    await shots(page, 'sin-datos')
  })
})

test.describe('a hint and nothing to decide', () => {
  serve(5160, (home) => {
    n = 0
    session(home, { id: 'a', project: 'taller', days: 1, agents: { coder: 1 } })
    put(home, `${NOTES}/Defectos.md`, [LOG, ...ten(30, 1), ...ten(15, 2), ''].join('\n'))
    put(home, `${NOTES}/coder.md`, [LESSONS, lesson('Única', 20), ''].join('\n'))
  })

  test('4d: the hint does not count as pending, and late defects are not taken as nothing', async ({ page }) => {
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/api/defects**', async (route) => { await held; await route.continue() })
    await page.goto(`${server.url}/calidad`)
    await expect(learn(page)).toContainText('Única')
    await expect(pending(page)).not.toContainText(/Nada pendiente|pasaron de/)
    release()
    await expect(pending(page)).toContainText('Nada pendiente')
    await expect(pending(page)).toContainText(/pasaron de 1,0 a 2,0/)
  })
})
