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
