<script setup lang="ts">
import type { ResponseContext } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { filters } from '../composables/filters'

const props = defineProps<{ context: ResponseContext }>()

const WHEN = { '7d': 'en los últimos 7 días', '30d': 'en los últimos 30 días', all: 'en todo el histórico' }

const reason = computed(() => {
  const { project, period } = props.context.filters
  return `${project ? `En ${project} no hubo` : 'No hubo'} actividad ${WHEN[period]}.`
})

/** The one change most likely to bring something back. */
const way = computed(() => {
  const { project, period } = props.context.filters
  if (project) return { label: 'Quitar el filtro de proyecto', apply: () => (filters.project = null) }
  if (period !== 'all') return { label: 'Ver todo el histórico', apply: () => (filters.period = 'all') }
  if (!props.context.filters.includeTests && props.context.tests.sessions > 0) {
    return { label: 'Incluir pruebas', apply: () => (filters.includeTests = true) }
  }
  return null
})
</script>

<template>
  <div class="empty">
    <h2>No hay sesiones con estos filtros</h2>
    <p>{{ reason }}</p>
    <button v-if="way" type="button" class="btn" @click="way.apply()">{{ way.label }}</button>
  </div>
</template>
