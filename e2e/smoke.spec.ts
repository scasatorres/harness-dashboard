import { expect, test } from '@playwright/test'

test('the four screens open with empty states on a fresh machine', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Resumen' })).toBeVisible()
  await expect(page.getByText('Sin lectura todavía')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: 'Todavía no hay sesiones' })).toBeVisible()

  for (const name of ['Agentes', 'Skills', 'Sesiones']) {
    await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name }).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Todavía no hay sesiones' })).toBeVisible()
  }
})
