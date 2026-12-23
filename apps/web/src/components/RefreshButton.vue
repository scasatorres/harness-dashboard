<script setup lang="ts">
import type { MetaResponse } from '@harness-dashboard/shared'
import { computed, ref, watch } from 'vue'
import { isCloud } from '../composables/session'
import { pending, refreshNow } from '../composables/useResource'
import { formatDateTime } from '../lib/format'
import AppIcon from './AppIcon.vue'

/** `meta` is null until its first answer. */
const props = defineProps<{ meta: MetaResponse | null; failed: boolean }>()

const caption = computed(() => (isCloud.value ? 'Sincronización' : 'Recogida'))
const value = computed(() => {
  if (!props.meta) return props.failed ? 'sin datos' : 'leyendo…'
  const at = isCloud.value ? props.meta.syncedAt : props.meta.collectedAt
  return at ? formatDateTime(at) : 'todavía ninguna'
})

/** Spins only for a press, not for the periodic requests. */
const busy = ref(false)
watch(pending, (count) => {
  if (count === 0) busy.value = false
})

function refresh() {
  busy.value = true
  refreshNow()
}
</script>

<template>
  <button
    type="button"
    class="refresh"
    title="Actualizar"
    :aria-label="`Actualizar. Última ${caption.toLowerCase()}: ${value}`"
    :aria-busy="busy || undefined"
    @click="refresh"
  >
    <AppIcon name="refresh" />
    <span><small>{{ caption }}</small><b>{{ value }}</b></span>
  </button>
</template>
