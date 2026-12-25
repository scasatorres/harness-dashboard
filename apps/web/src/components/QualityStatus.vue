<script setup lang="ts">
import type { DefectsResponse } from '@harness-dashboard/shared'
import { ref } from 'vue'
import { goTo, useKeepFocus } from '../composables/focus'
import type { ResourceHandle } from '../composables/useResource'
import { formatAverage } from '../lib/defects'
import { plural } from '../lib/format'
import StatusTag from './StatusTag.vue'

const props = defineProps<{ defects: ResourceHandle<DefectsResponse> }>()
const data = props.defects.data
const error = props.defects.error
const AGENTS = ['coder', 'qa'] as const

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error])
</script>

<template>
  <section ref="section" aria-labelledby="state-title" tabindex="-1">
    <h2 id="state-title" class="vh">Estado de coder y qa</h2>
    <div v-if="!data && error" class="notice" role="alert">
      <p><strong>No se ha podido calcular el estado.</strong> Falta leer el registro de defectos.</p>
      <button type="button" class="link" @click="defects.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data" class="loading" role="status">
      <p class="muted">Cargando el estado…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <div v-else class="states">
      <div v-for="agent in AGENTS" :key="agent">
        <h3>{{ agent }}</h3>
        <p><StatusTag :kind="data.agents[agent].status.kind" /></p>
        <p v-if="!data.logged" class="nums">
          {{ data.skippedRows ? 'El registro de defectos no se puede leer.' : 'Sin registro de defectos todavía.' }}
        </p>
        <p v-else-if="data.agents[agent].status.kind === 'few'" class="nums">
          {{ plural(data.agents[agent].status.count, 'pull request', 'pull requests') }} de
          {{ data.agents[agent].status.needed }} para comparar.
        </p>
        <p v-else class="nums">
          <strong>{{ formatAverage(data.agents[agent].status.last / data.agents[agent].status.window) }}</strong> graves
          por PR ahora,
          <strong>{{ formatAverage(data.agents[agent].status.previous / data.agents[agent].status.window) }}</strong>
          antes.
        </p>
        <a
          v-if="data.logged"
          class="go"
          :href="`#defects-${agent}`"
          :aria-label="`Ver gráfico de ${agent}`"
          @click.prevent="goTo(`defects-${agent}`)"
        >
          Ver gráfico
        </a>
      </div>
    </div>
  </section>
</template>
