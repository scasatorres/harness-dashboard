<script setup lang="ts">
import type { DefectsResponse } from '@harness-dashboard/shared'
import DefectsSection from '../components/DefectsSection.vue'
import FilterBar from '../components/FilterBar.vue'
import QualityPending from '../components/QualityPending.vue'
import QualityStatus from '../components/QualityStatus.vue'
import SpendSection from '../components/SpendSection.vue'
import { filters } from '../composables/filters'
import { goTo } from '../composables/focus'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'

/** Feeds the status, the pending items and the defects. */
const defects = useResource<DefectsResponse>(() => withFilters('/api/defects', filters))
</script>

<template>
  <h1>Calidad</h1>
  <p class="intro">Cómo van coder, que escribe el código, y qa, que escribe las pruebas.</p>
  <FilterBar />
  <p class="hidden-note">«Incluir pruebas» solo cambia el gasto.</p>
  <nav class="toc" aria-label="En esta pantalla">
    <a href="#defects-title" @click.prevent="goTo('defects-title')">Defectos</a>
    <a href="#cost-title" @click.prevent="goTo('cost-title')">Gasto</a>
  </nav>
  <!-- The status and the pending items keep showing what was last read. -->
  <div v-if="defects.data.value && defects.error.value" class="notice" role="alert">
    <strong>El estado y los pendientes pueden estar atrasados:</strong> falló la última lectura.
    <button type="button" class="link" @click="defects.reload()">Volver a leer</button>
  </div>
  <div class="attention">
    <QualityStatus :defects="defects" />
    <QualityPending :defects="defects" />
  </div>
  <DefectsSection :defects="defects" />
  <SpendSection />
</template>
