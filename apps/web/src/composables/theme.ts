import { ref } from 'vue'

export type Theme = 'system' | 'light' | 'dark'

const KEY = 'hd-theme'
export const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'Sistema' },
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
]

function stored(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    return THEMES.find((t) => t.value === value)?.value ?? 'system'
  } catch {
    return 'system'
  }
}

export const theme = ref<Theme>(stored())

export function applyTheme(value: Theme): void {
  if (value === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = value
}

export function setTheme(value: Theme): void {
  theme.value = value
  applyTheme(theme.value)
  try {
    localStorage.setItem(KEY, theme.value)
  } catch {
    // Storage blocked: the choice lasts until the page closes.
  }
}
