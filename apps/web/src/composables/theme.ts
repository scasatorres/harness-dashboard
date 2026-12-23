import { ref } from 'vue'

export type Theme = 'system' | 'light' | 'dark'

const KEY = 'hd-theme'
const ORDER: Theme[] = ['system', 'light', 'dark']
export const THEME_LABEL: Record<Theme, string> = { system: 'sistema', light: 'claro', dark: 'oscuro' }

function stored(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    return ORDER.find((t) => t === value) ?? 'system'
  } catch {
    return 'system'
  }
}

export const theme = ref<Theme>(stored())

export function applyTheme(value: Theme): void {
  if (value === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = value
}

export function cycleTheme(): void {
  theme.value = ORDER[(ORDER.indexOf(theme.value) + 1) % ORDER.length]!
  applyTheme(theme.value)
  try {
    localStorage.setItem(KEY, theme.value)
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
}
