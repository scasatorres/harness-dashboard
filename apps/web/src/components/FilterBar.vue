<script setup lang="ts">
import type { Period } from '@harness-dashboard/shared'
import { computed, ref, watch } from 'vue'
import { PERIOD_LABEL, filters } from '../composables/filters'
import { useMedia } from '../composables/media'
import { useMeta } from '../composables/meta'
import AppIcon from './AppIcon.vue'

const meta = useMeta()
const periods = Object.keys(PERIOD_LABEL) as Period[]
const projects = computed(() => {
  const list = meta.data.value?.projects ?? []
  return filters.project && !list.includes(filters.project) ? [filters.project, ...list] : list
})

const mobile = useMedia('(max-width: 759px)')
const open = ref(!mobile.value)
watch(mobile, (value) => (open.value = !value))
</script>

<template>
  <details class="filters" :open="open" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>
      <span>Filtros</span>
      <span class="fsum">{{ PERIOD_LABEL[filters.period] }}, {{ filters.project ?? 'todos los proyectos' }}</span>
    </summary>
    <div class="frow">
      <fieldset class="seg">
        <legend class="vh">Periodo</legend>
        <label v-for="period in periods" :key="period">
          <input v-model="filters.period" type="radio" name="period" :value="period" />
          <span>{{ PERIOD_LABEL[period] }}</span>
        </label>
      </fieldset>
      <label class="field">
        <span class="vh">Proyecto</span>
        <span class="select">
          <select v-model="filters.project">
            <option :value="null">Todos los proyectos</option>
            <option v-for="project in projects" :key="project" :value="project">{{ project }}</option>
          </select>
          <AppIcon name="chevron" />
        </span>
      </label>
      <label class="switch">
        <input v-model="filters.includeTests" type="checkbox" role="switch" />
        <span class="track" aria-hidden="true"></span>
        <span>Incluir pruebas</span>
      </label>
    </div>
  </details>
</template>
