import { nextTick, watch, type Ref, type WatchSource } from 'vue'

/**
 * An answer may remove the focused control, such as «Reintentar»: the focus then stays in its section, which needs
 * `tabindex="-1"`.
 */
export function useKeepFocus(section: Readonly<Ref<HTMLElement | undefined>>, answers: WatchSource[]) {
  watch(answers, async () => {
    if (!section.value?.contains(document.activeElement)) return
    await nextTick()
    if (document.activeElement === document.body) section.value?.focus({ preventScroll: true })
  })
}

/** Scrolls to a heading of the screen and moves the focus to it. It needs `tabindex="-1"`. */
export function goTo(headingId: string) {
  const heading = document.getElementById(headingId)
  heading?.scrollIntoView({ block: 'start' })
  heading?.focus({ preventScroll: true })
}

/** Unfolds what hides an element, scrolls to it and focuses it, or its summary if it folds. */
export function openAt(id: string) {
  const element = document.getElementById(id)
  if (!element) return
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    if (at instanceof HTMLDetailsElement) at.open = true
  }
  const target = element instanceof HTMLDetailsElement ? element.querySelector('summary') : element
  element.scrollIntoView({ block: 'start' })
  target?.focus({ preventScroll: true })
}
