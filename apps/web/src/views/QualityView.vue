<script setup lang="ts">
import type { DefectsResponse, LearningsResponse } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import DefectsSection from '../components/DefectsSection.vue'
import FilterBar from '../components/FilterBar.vue'
import LearningsSection from '../components/LearningsSection.vue'
import QualityPending from '../components/QualityPending.vue'
import QualityStatus from '../components/QualityStatus.vue'
import SpendSection from '../components/SpendSection.vue'
import { filters } from '../composables/filters'
import { goTo, useKeepFocus } from '../composables/focus'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'

/** Feeds the status, the pending items and the defects. */
const defects = useResource<DefectsResponse>(() => withFilters('/api/defects', filters))
/** Feeds the learnings and the pending items. */
const learnings = useResource<LearningsResponse>(() => withFilters('/api/learnings', filters))

const stale = computed(() => [defects, learnings].filter((r) => r.data.value && r.error.value))
const reread = () => stale.value.forEach((r) => void r.reload())

const summary = ref<HTMLElement>()
// A retry that works removes its own button.
useKeepFocus(summary, [defects.data, defects.error, learnings.data, learnings.error])
</script>

<template>
  <h1>Calidad</h1>
  <p class="intro">Cómo van coder, que escribe el código, y qa, que escribe las pruebas.</p>
  <FilterBar />
  <p class="hidden-note">«Incluir pruebas» solo cambia el gasto.</p>
  <nav class="toc" aria-label="En esta pantalla">
    <a href="#defects-title" @click.prevent="goTo('defects-title')">Defectos</a>
    <a href="#learn-title" @click.prevent="goTo('learn-title')">Aprendizajes</a>
    <a href="#cost-title" @click.prevent="goTo('cost-title')">Gasto</a>
  </nav>
  <div ref="summary" tabindex="-1">
    <!-- The status and the pending items keep showing what was last read. -->
    <div v-if="stale.length" class="notice" role="alert">
      <strong>El estado y los pendientes pueden estar atrasados:</strong> falló la última lectura.
      <button type="button" class="link" @click="reread">Volver a leer</button>
    </div>
    <div class="attention">
      <QualityStatus :defects="defects" />
      <QualityPending :defects="defects" :learnings="learnings" />
    </div>
  </div>
  <DefectsSection :defects="defects" />
  <LearningsSection :learnings="learnings" />
  <SpendSection />
</template>
