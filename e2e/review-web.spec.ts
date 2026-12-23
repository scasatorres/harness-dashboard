import { expect, test } from './fixtures'

test.use({ viewport: { width: 1280, height: 800 } })

test('clicking the session already shown beside the list moves focus to it', async ({ page }) => {
  await page.goto('/sesiones')
  const detail = page.getByRole('article')
  await expect(detail.getByRole('heading', { level: 2 })).toBeVisible()
  await expect(detail).not.toBeFocused()
  await page.locator('.sessions a[aria-current]').click()
  await expect(detail).toBeFocused()
})

test('arrows move to the neighbour day after the period grows', async ({ page }) => {
  await page.goto('/')
  const days = page.getByRole('list', { name: /Coste por día/ }).getByRole('button')
  await expect(days).toHaveCount(7)
  await page.getByRole('radio', { name: '30 días' }).check()
  await expect(days).toHaveCount(30)
  await days.last().focus()
  await page.keyboard.press('ArrowLeft')
  await expect(days.nth(28)).toBeFocused()
})

test('a day with only unpriced usage says "sin precio", not zero', async ({ page }) => {
  await page.goto('/')
  const region = page.getByRole('region', { name: 'Coste equivalente por día' })
  await region.getByText('Ver como tabla').click()
  // Two days ago only the unpriced session was active.
  await expect(region.getByRole('table').locator('tbody tr').nth(4).locator('td').last()).toHaveText('sin precio')
  await expect(region.getByRole('list', { name: /Coste por día/ }).getByRole('button').nth(4)).toHaveAccessibleName(
    /: sin precio$/,
  )
})

test('the detail takes the full width when the filtered list is empty', async ({ page }) => {
  // Every invented session of "otro" is older than a week.
  await page.goto('/sesiones/alfa')
  await page.getByRole('combobox', { name: 'Proyecto' }).selectOption('otro')
  await expect(page.getByRole('heading', { name: 'No hay sesiones con estos filtros' })).toBeVisible()
  await expect(page.locator('.sessions')).toHaveCount(0)
  const widths = await page.locator('.md').evaluate((md) => [md.clientWidth, md.querySelector('.detail')!.clientWidth])
  expect(widths[1]).toBe(widths[0])
})
