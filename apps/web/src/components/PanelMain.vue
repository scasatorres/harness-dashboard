<script setup lang="ts">
import type { MetaResponse } from '@harness-dashboard/shared'
import { provide, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { filters } from '../composables/filters'
import { META } from '../composables/meta'
import { isCloud, signOut } from '../composables/session'
import { useResource } from '../composables/useResource'
import RefreshButton from './RefreshButton.vue'
import UserMenu from './UserMenu.vue'

/** The screens, their data and the header tools: removed as soon as there is no session. */
const meta = useResource<MetaResponse>('/api/meta')
provide(META, meta)
const metaData = meta.data

// A project from the address that does not exist is dropped. Only on the first answer, once the address is read.
const route = useRoute()
watch(
  () => (route.matched.length ? metaData.value?.projects : undefined),
  (projects) => {
    if (projects && filters.project && !projects.includes(filters.project)) filters.project = null
  },
  { once: true },
)

const menu = useTemplateRef('menu')
const leaving = ref(false)
const failed = ref(false)

async function leave(fromMenu: boolean) {
  if (leaving.value) return
  leaving.value = true
  // The notice stays during a retry: it holds the button being pressed.
  try {
    await signOut()
  } catch {
    failed.value = true
    // A retry keeps the focus on its own button.
    if (fromMenu) menu.value?.closeAndFocus()
  } finally {
    leaving.value = false
  }
}
</script>

<template>
  <Teleport defer to="#header-tools">
    <RefreshButton :meta="metaData" :failed="!!meta.error.value" />
    <UserMenu ref="menu" :sign-out="isCloud" :leaving="leaving" @leave="leave(true)" />
  </Teleport>
  <div v-if="failed" role="alert" class="notice signout-failed">
    <p><strong>No se ha podido cerrar la sesión.</strong> Sigue abierta en este navegador. Comprueba tu conexión.</p>
    <button type="button" class="link" :aria-disabled="leaving" @click="leave(false)">
      {{ leaving ? 'Cerrando sesión…' : 'Volver a intentarlo' }}
    </button>
  </div>
  <RouterView />
</template>
