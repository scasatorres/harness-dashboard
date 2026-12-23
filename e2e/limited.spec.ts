import { test as plain } from '@playwright/test'
import { expect, startServer } from './fixtures'

plain('with little data and no vault: "datos insuficientes" and the missing vault is named', async ({ page }, info) => {
  const server = await startServer(4420 + info.parallelIndex, { days: 5, vault: false })
  try {
    await page.goto(`${server.url}/skills`)
    const idle = page.getByRole('row', { name: /idle-skill/ })
    await expect(idle).toContainText(/datos insuficientes/i)
    await expect(idle).not.toContainText('Candidata')
    await page.goto(`${server.url}/sesiones/alfa`)
    await expect(page.getByRole('article')).toContainText(/vault/i)
    await expect(page.getByRole('article').getByRole('heading', { name: 'Informe inventado' })).toHaveCount(0)
  } finally {
    await server.stop()
  }
})
