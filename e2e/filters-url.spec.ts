import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

// Acceptance tests: filters kept in the URL (?periodo=30d|todo&proyecto=x&pruebas=1, defaults not written).

type Filters = { periodo?: '30d' | 'todo'; proyecto?: string; pruebas?: '1' }

const PERIOD = { '7d': '7 días', '30d': '30 días', todo: 'Todo' }
const SCREENS = ['/', '/agentes', '/skills', '/sesiones', '/sesiones/alfa']
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const project = (page: Page) => page.getByRole('combobox', { name: 'Proyecto' })
const tests = (page: Page) => page.getByRole('switch', { name: 'Incluir pruebas' })
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name })
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })
const count = (page: Page, text: string) => expect(page.getByRole('main').getByText(text, { exact: true })).toBeVisible()

const query = (filters: Filters) => new URLSearchParams(filters as Record<string, string>).toString()
const urlOf = (page: Page) => {
  const url = new URL(page.url())
  return { path: url.pathname, ...Object.fromEntries(url.searchParams) }
}
const expectUrl = (page: Page, path: string, filters: Filters = {}) =>
  expect.poll(() => urlOf(page)).toEqual({ path, ...filters })

async function expectControls(page: Page, filters: Filters = {}) {
  await expect(radio(page, PERIOD[filters.periodo ?? '7d'])).toBeChecked()
  await expect(project(page).locator('option:checked')).toHaveText(filters.proyecto ?? 'Todos los proyectos')
  await expect(tests(page)).toBeChecked({ checked: filters.pruebas === '1' })
}

async function ready(page: Page) {
  await expect(page.getByRole('main').getByText(/US\$|Candidata/).filter({ visible: true }).first()).toBeVisible()
}
async function open(page: Page, path: string) {
  await page.goto(path)
  await ready(page)
}
/** The figures on screen, without the account quota, whose clock moves on its own. */
const figures = async (page: Page) => {
  await ready(page)
  return page.getByRole('main').evaluate((main) => {
    const copy = main.cloneNode(true) as HTMLElement
    copy.querySelectorAll('[aria-labelledby], section').forEach((s) => s.textContent?.includes('Cuota de la cuenta') && s.remove())
    return copy.textContent!.replace(/\s+/g, ' ')
  })
}

for (const path of SCREENS) {
  test(`a link and a reload keep the filters on ${path}`, async ({ page }) => {
    const filters: Filters = { periodo: '30d', proyecto: 'demo', pruebas: '1' }
    await open(page, `${path}?${query(filters)}`)
    await expectControls(page, filters)
    await expectUrl(page, path, filters)
    await page.reload()
    await ready(page)
    await expectControls(page, filters)
    await expectUrl(page, path, filters)
  })
}

for (const path of SCREENS.slice(0, 4)) {
  test(`figures of a filtered link match the ones chosen by hand and survive a reload on ${path}`, async ({ page }) => {
    await open(page, path)
    const byDefault = await figures(page)
    await radio(page, 'Todo').check()
    await project(page).selectOption({ label: 'otro' })
    const filters: Filters = { periodo: 'todo', proyecto: 'otro' }
    await expectControls(page, filters)
    await expectUrl(page, path, filters)
    await expect.poll(() => figures(page)).not.toBe(byDefault)
    const chosen = await figures(page)
    await open(page, `${path}?${query(filters)}`)
    await expect.poll(() => figures(page)).toBe(chosen)
    await page.reload()
    await expect.poll(() => figures(page)).toBe(chosen)
  })
}

test('each filter is written when chosen and removed when back to its default', async ({ page }) => {
  await open(page, '/sesiones')
  await expectUrl(page, '/sesiones')
  await radio(page, '30 días').check()
  await expectUrl(page, '/sesiones', { periodo: '30d' })
  await tests(page).click()
  await expectUrl(page, '/sesiones', { periodo: '30d', pruebas: '1' })
  await project(page).selectOption({ label: 'otro' })
  await expectUrl(page, '/sesiones', { periodo: '30d', proyecto: 'otro', pruebas: '1' })
  await count(page, '1 sesión')
  await radio(page, 'Todo').check()
  await expectUrl(page, '/sesiones', { periodo: 'todo', proyecto: 'otro', pruebas: '1' })
  await count(page, '2 sesiones')
  await radio(page, '7 días').check()
  await tests(page).click()
  await project(page).selectOption({ label: 'Todos los proyectos' })
  await expectUrl(page, '/sesiones')
  expect(new URL(page.url()).search).toBe('')
  await count(page, '2 sesiones')
})

test('filters stay while moving through the sections and into a session, and after reloading there', async ({ page }) => {
  const filters: Filters = { periodo: '30d', proyecto: 'demo', pruebas: '1' }
  await open(page, `/?${query(filters)}`)
  for (const [name, path] of [['Agentes', '/agentes'], ['Skills', '/skills'], ['Sesiones', '/sesiones'], ['Resumen', '/'], ['Sesiones', '/sesiones']] as const) {
    await nav(page, name).click()
    await expect(heading(page, name)).toBeVisible()
    await expectUrl(page, path, filters)
    await expectControls(page, filters)
  }
  await page.getByRole('link', { name: /Sesión alfa inventada/ }).click()
  await expectUrl(page, '/sesiones/alfa', filters)
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: 'Sesión alfa inventada' })).toBeVisible()
  await expectControls(page, filters)
  await page.getByRole('banner').getByRole('link', { name: /harness/i }).click()
  await expect(heading(page, 'Resumen')).toBeVisible()
  await expectUrl(page, '/', filters)
  await expectControls(page, filters)
})

test('the skip link and the refresh button keep the filters', async ({ page }) => {
  const filters: Filters = { periodo: 'todo', proyecto: 'otro' }
  await open(page, `/sesiones?${query(filters)}`)
  await page.getByRole('link', { name: 'Saltar al contenido' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('banner').getByRole('button', { name: /^Actualizar/ }).click()
  await expectControls(page, filters)
  await count(page, '2 sesiones')
  await expect.poll(() => urlOf(page)).toEqual({ path: '/sesiones', ...filters })
})

test('Back changes the screen and keeps the filter; filter changes add no history', async ({ page }) => {
  await open(page, '/')
  await nav(page, 'Agentes').click()
  await expect(heading(page, 'Agentes')).toBeVisible()
  const length = await page.evaluate(() => history.length)
  await radio(page, '30 días').check()
  await project(page).selectOption({ label: 'otro' })
  await tests(page).click()
  const filters: Filters = { periodo: '30d', proyecto: 'otro', pruebas: '1' }
  await expectUrl(page, '/agentes', filters)
  expect(await page.evaluate(() => history.length)).toBe(length)
  await page.goBack()
  await expect(heading(page, 'Resumen')).toBeVisible()
  await expectUrl(page, '/', filters)
  await expectControls(page, filters)
  await page.goForward()
  await expect(heading(page, 'Agentes')).toBeVisible()
  await expectUrl(page, '/agentes', filters)
  await expectControls(page, filters)
})

test('Back from a session keeps the filter changed while reading it', async ({ page }) => {
  await open(page, '/sesiones')
  await page.getByRole('link', { name: /Sesión alfa inventada/ }).click()
  await expectUrl(page, '/sesiones/alfa')
  await radio(page, '30 días').check()
  await expectUrl(page, '/sesiones/alfa', { periodo: '30d' })
  await page.goBack()
  await expectUrl(page, '/sesiones', { periodo: '30d' })
  await expectControls(page, { periodo: '30d' })
})

test('after a reload, Back to an older entry changes the screen and keeps the filter', async ({ page }) => {
  await open(page, '/')
  await nav(page, 'Agentes').click()
  await expect(heading(page, 'Agentes')).toBeVisible()
  await nav(page, 'Skills').click()
  await expect(heading(page, 'Skills')).toBeVisible()
  await radio(page, 'Todo').check()
  await project(page).selectOption({ label: 'otro' })
  const filters: Filters = { periodo: 'todo', proyecto: 'otro' }
  await expectUrl(page, '/skills', filters)
  await page.reload()
  await ready(page)
  await expectControls(page, filters)

  for (const [name, path] of [['Agentes', '/agentes'], ['Resumen', '/']] as const) {
    await page.goBack()
    await expect(heading(page, name)).toBeVisible()
    await ready(page)
    await page.screenshot({ path: `e2e/.screens/back-after-reload-${name}.png` })
    await expectUrl(page, path, filters)
    await expectControls(page, filters)
  }
})

const BAD: [string, string][] = [
  ['unknown period', 'periodo=90d'],
  ['default period written', 'periodo=7d'],
  ['upper case period', 'periodo=30D'],
  ['empty values', 'periodo=&proyecto=&pruebas='],
  ['tests flag as word', 'pruebas=true'],
  ['tests flag zero', 'pruebas=0'],
  ['unknown parameter', 'otra=cosa'],
  ['broken encoding', 'periodo=%E0%A4%A&proyecto=%ZZ'],
  ['array syntax', 'periodo[]=30d&proyecto[a]=demo&pruebas[]=1'],
  ['markup as project', 'proyecto=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E'],
  ['missing project', 'proyecto=noexiste'],
  ['project in other case', 'proyecto=DEMO'],
  ['folder of a test session as project', 'proyecto=scratch'],
  ['prototype name as project', 'proyecto=__proto__'],
]
for (const [what, search] of BAD) {
  test(`${what} (?${search}) falls back to defaults`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', (d) => { errors.push('dialog'); void d.dismiss() })
    await open(page, `/sesiones?${search}`)
    await expectControls(page)
    await count(page, '2 sesiones')
    if (search.includes('proyecto=')) await expect.poll(() => new URL(page.url()).searchParams.get('proyecto')).toBeNull()
    console.log(`URL after ?${search}: ${new URL(page.url()).search || '(empty)'}`)
    expect(errors).toEqual([])
  })
}

test('a missing project is dropped and the valid filters beside it stay', async ({ page }) => {
  await open(page, '/sesiones?periodo=todo&proyecto=noexiste&pruebas=1')
  await expectUrl(page, '/sesiones', { periodo: 'todo', pruebas: '1' })
  await expectControls(page, { periodo: 'todo', pruebas: '1' })
  await count(page, '5 sesiones')
})

test('a project with nothing in the period is not dropped', async ({ page }) => {
  await page.goto('/sesiones?proyecto=otro')
  await expect(project(page).locator('option:checked')).toHaveText('otro')
  await expect(page.getByRole('heading', { name: 'No hay sesiones con estos filtros' })).toBeVisible()
  await expectUrl(page, '/sesiones', { proyecto: 'otro' })
})

test('slow data does not drop the project of a link before the list arrives', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((done) => (release = done))
  // The session check goes through: without it no screen is drawn at all.
  await page.route('**/api/**', async (route) => {
    if (!route.request().url().endsWith('/api/session')) await gate
    await route.continue()
  })
  await page.goto('/sesiones?periodo=todo&proyecto=otro')
  await expect(heading(page, 'Sesiones')).toBeVisible()
  await expectUrl(page, '/sesiones', { periodo: 'todo', proyecto: 'otro' })
  release()
  await expectControls(page, { periodo: 'todo', proyecto: 'otro' })
  await count(page, '2 sesiones')
})

test('filters chosen by keyboard reach the URL and keep the focus', async ({ page }) => {
  await open(page, '/agentes')
  await radio(page, '7 días').focus()
  await page.keyboard.press('ArrowRight')
  await expectUrl(page, '/agentes', { periodo: '30d' })
  await expect(radio(page, '30 días')).toBeFocused()
  await project(page).focus()
  await project(page).selectOption({ label: 'otro' })
  await expectUrl(page, '/agentes', { periodo: '30d', proyecto: 'otro' })
  await expect(project(page)).toBeFocused()
  await tests(page).focus()
  await page.keyboard.press('Space')
  await expectUrl(page, '/agentes', { periodo: '30d', proyecto: 'otro', pruebas: '1' })
  await expect(tests(page)).toBeFocused()
})
