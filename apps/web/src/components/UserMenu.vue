<script setup lang="ts">
import { ref } from 'vue'
import { THEMES, setTheme, theme } from '../composables/theme'
import AppIcon from './AppIcon.vue'

/** `signOut` offers to close the session: only on the deployed copy, once in. */
defineProps<{ signOut?: boolean; leaving?: boolean }>()
defineEmits<{ leave: [] }>()

const button = ref<HTMLButtonElement>()
const menu = ref<HTMLElement>()
const open = ref(false)

defineExpose({
  closeAndFocus() {
    if (open.value) menu.value?.hidePopover()
    button.value?.focus()
  },
})
</script>

<template>
  <!-- A popover: Escape, the outside click and the return of the focus come from the browser. -->
  <button
    ref="button"
    type="button"
    class="user"
    popovertarget="user-menu"
    aria-label="Menú de usuario"
    title="Menú de usuario"
    :aria-expanded="open"
  >
    <AppIcon name="user" />
  </button>
  <div id="user-menu" ref="menu" class="menu" popover @toggle="open = ($event as ToggleEvent).newState === 'open'">
    <fieldset>
      <legend>Tema</legend>
      <label v-for="option in THEMES" :key="option.value" class="opt">
        <input
          type="radio"
          name="theme"
          :value="option.value"
          :checked="theme === option.value"
          @change="setTheme(option.value)"
        />
        <AppIcon :name="option.value" />
        <span>{{ option.label }}</span>
        <AppIcon name="check" class="tick" />
      </label>
    </fieldset>
    <button v-if="signOut" type="button" class="out" :aria-disabled="leaving" @click="$emit('leave')">
      <AppIcon name="out" />
      <span>{{ leaving ? 'Cerrando sesión…' : 'Cerrar sesión' }}</span>
    </button>
  </div>
</template>
