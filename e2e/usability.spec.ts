import type { Page } from '@playwright/test'
import { expect, setQuota, test } from './fixtures'

const SCREENS = [['resumen', '/'], ['agentes', '/agentes'], ['skills', '/skills'], ['sesiones', '/sesiones'], ['detalle', '/sesiones/alfa']] as const

async function ready(page: Page, path: string) {
  await page.goto(path)
  await expect(page.getByRole('main').getByText(/US\$|Candidata/).filter({ visible: true }).first()).toBeVisible()
}

/** Text whose colour does not reach AA against the first opaque background behind it. */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (c: string) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = c
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const lum = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      if (el.getBoundingClientRect().width <= 1 || el.closest('option')) continue
      let node: Element | null = el
      let bg = rgba(getComputedStyle(document.body).backgroundColor)
      const text = el.getBoundingClientRect()
      const x = text.left + text.width / 2
      const y = text.top + text.height / 2
      while (node) {
        // An ancestor only paints behind the text if its box reaches it.
        const box = node.getBoundingClientRect()
        const behind = node === el || (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
        const c = rgba(getComputedStyle(node).backgroundColor)
        if (behind && c[3]! > 200) {
          bg = c
          break
        }
        node = node.parentElement
      }
      const style = getComputedStyle(el)
      const [a, b] = [lum(rgba(style.color)), lum(bg)].sort((x, y) => y - x)
      const ratio = (a! + 0.05) / (b! + 0.05)
      const size = parseFloat(style.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) bad.push(`${el.textContent!.trim().slice(0, 30)} ${ratio.toFixed(2)}`)
    }
    return bad
  })

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [375, 1280]) {
    test(`${scheme} at ${width}px: no horizontal scroll, AA text contrast, screenshots`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      for (const [name, path] of SCREENS) {
        await ready(page, path)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        expect.soft(overflow, `${name} overflow`).toBeLessThanOrEqual(0)
        expect.soft(await lowContrast(page), `${name} contrast`).toEqual([])
        await page.screenshot({ path: `e2e/.screens/${name}-${scheme}-${width}.png`, fullPage: true })
      }
    })
  }
}

test('screenshots of the empty quota state', async ({ page, server }) => {
  setQuota(server.home)
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await ready(page, '/')
    await page.screenshot({ path: `e2e/.screens/resumen-sin-lectura-${width}.png`, fullPage: true })
  }
})

test('the theme follows the system and the manual choice persists', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const light = await background()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(background).not.toBe(light)
  const dark = await background()
  const menu = page.getByRole('button', { name: 'Menú de usuario' })
  await menu.click()
  await page.getByRole('radio', { name: 'Claro' }).check()
  await expect.poll(background).toBe(light)
  await page.reload()
  await menu.click()
  await expect(page.getByRole('radio', { name: 'Claro' })).toBeChecked()
  await expect.poll(background).toBe(light)
  await page.getByRole('radio', { name: 'Sistema' }).check()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  await expect.poll(background).toBe(light)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(background).toBe(dark)
})

for (const width of [375, 1280]) {
  test(`Tab reaches every control with visible focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    for (const [name, path] of SCREENS) {
      await ready(page, path)
      // On a phone the filters are folded: open them from the keyboard.
      if (width === 375 && (await page.getByRole('combobox', { name: 'Proyecto' }).isHidden())) {
        await page.locator('main summary').first().press('Enter')
        await expect(page.getByRole('combobox', { name: 'Proyecto' })).toBeVisible()
      }
      const expected = await page.evaluate(() => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        const groups = new Set<string>()
        let n = 0
        for (const el of document.querySelectorAll<HTMLInputElement>('a[href], button, input, select, summary, [tabindex]')) {
          if (el.disabled || el.tabIndex < 0 || !el.checkVisibility({ visibilityProperty: true })) continue
          // A radio group is a single Tab stop.
          if (el.type === 'radio') {
            if (groups.has(el.name)) continue
            groups.add(el.name)
          }
          el.dataset.tabId = String(n++)
        }
        return n
      })
      await page.mouse.click(0, 0)
      const seen = new Set<string>()
      const unmarked: string[] = []
      for (let i = 0; i < expected + 5 && seen.size < expected; i++) {
        await page.keyboard.press('Tab')
        const hit = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement
          const marked = [el, el.parentElement, el.nextElementSibling, el.closest('label')].some((x) => {
            const s = x && getComputedStyle(x)
            return !!s && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
          })
          return { id: el.dataset.tabId, marked, label: el.outerHTML.slice(0, 80) }
        })
        if (hit.id !== undefined) {
          seen.add(hit.id)
          if (!hit.marked) unmarked.push(hit.label)
        }
      }
      expect.soft(seen.size, `${name}: stops reached of ${expected}`).toBe(expected)
      expect.soft(unmarked, `${name}: no visible focus`).toEqual([])
    }
  })
}

test('the daily chart can be read without seeing it', async ({ page }) => {
  await page.goto('/')
  const region = page.getByRole('region', { name: 'Coste equivalente por día' })
  const days = region.getByRole('list', { name: /Coste por día/ }).getByRole('button')
  await expect(days).toHaveCount(7)
  await days.last().focus()
  await page.keyboard.press('ArrowLeft')
  await expect(days.nth(5)).toBeFocused()
  await region.getByText('Ver como tabla').press('Enter')
  await expect(region.getByRole('table')).toBeVisible()
})
