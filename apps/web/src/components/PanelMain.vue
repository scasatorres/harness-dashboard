<script setup lang="ts">
import type { MetaResponse } from '@harness-dashboard/shared'
import { provide, ref } from 'vue'
import { META } from '../composables/meta'
import { isCloud, signOut } from '../composables/session'
import { refreshNow, useResource } from '../composables/useResource'
import SyncNote from './SyncNote.vue'

/** The screens and their data: removed as soon as there is no session. */
const meta = useResource<MetaResponse>('/api/meta')
provide(META, meta)
const metaData = meta.data

const leaving = ref(false)
const failed = ref(false)

async function leave() {
  if (leaving.value) return
  leaving.value = true
  failed.value = false
  try {
    await signOut()
  } catch {
    failed.value = true
  } finally {
    leaving.value = false
  }
}
</script>

<template>
  <div :class="{ session: isCloud }">
    <SyncNote :synced-at="metaData?.syncedAt" />
    <span v-if="isCloud" class="actions">
      <button type="button" class="link" @click="refreshNow">Actualizar</button>
      <button type="button" class="link" :aria-disabled="leaving" @click="leave">
        {{ leaving ? 'Cerrando sesión…' : 'Cerrar sesión' }}
      </button>
    </span>
  </div>
  <div v-if="failed" role="alert" class="notice">
    <strong>No se ha podido cerrar la sesión.</strong> Sigue abierta en este navegador. Comprueba tu conexión y pulsa
    «Cerrar sesión» otra vez.
  </div>
  <RouterView />
</template>
