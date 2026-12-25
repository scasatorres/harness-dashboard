<script setup lang="ts">
import type { DefectsResponse } from '@harness-dashboard/shared'
import { nextTick, ref, watch } from 'vue'
import { filters } from '../composables/filters'
import { useMeta } from '../composables/meta'
import { isCloud } from '../composables/session'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'
import { breakdown, formatThreshold, originOf, prLabel, unloggedLabel } from '../lib/defects'
import { formatWeekdayDate, plural } from '../lib/format'
import DefectsChart from './DefectsChart.vue'

const meta = useMeta()
/** Loads and fails on its own: the rest of the screen does not depend on it. */
const defects = useResource<DefectsResponse>(() => withFilters('/api/defects', filters))
const data = defects.data
const AGENTS = ['coder', 'qa'] as const
/** Unlogged pull requests in sight; the rest are folded. */
const SHOWN = 3

const section = ref<HTMLElement>()
// An answer may remove the focused control, such as «Reintentar»: the focus stays in the section.
watch([data, defects.error], async () => {
  if (!section.value?.contains(document.activeElement)) return
  await nextTick()
  if (document.activeElement === document.body) section.value?.focus({ preventScroll: true })
})
</script>

<template>
  <section ref="section" class="defects" aria-labelledby="defects-title" tabindex="-1">
    <div class="sh"><h2 id="defects-title">Defectos por pull request</h2></div>

    <div v-if="!data && defects.error.value" class="notice" role="alert">
      <p><strong>No se han podido leer los defectos.</strong> El resto de Agentes no cambia.</p>
      <button type="button" class="link" @click="defects.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data" class="loading" role="status">
      <p class="muted">Cargando los defectos…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <template v-else>
      <div v-if="defects.error.value" class="notice" role="alert">
        <strong>No se han podido actualizar los defectos.</strong> Se muestran los últimos leídos.
        <button type="button" class="link" @click="defects.reload()">Reintentar</button>
      </div>
      <p v-if="data.logged" class="note">
        Graves son los bloqueantes y los importantes. Los menores no entran en los gráficos: están en cada punto y en la
        tabla.
      </p>
      <p v-if="data.skippedRows" class="notice">
        <strong>
          {{ data.skippedRows === 1 ? '1 fila del registro no se puede leer' : `${data.skippedRows} filas del registro no se pueden leer` }}
        </strong>
        y no {{ data.skippedRows === 1 ? 'cuenta' : 'cuentan' }}.
        <!-- The cloud copy does not know where the note is on the Mac. -->
        <template v-if="isCloud">Revisa la nota <code>Defectos.md</code> en tu Mac.</template>
        <template v-else>
          Revisa
          <code>{{ meta.data.value?.vaultAvailable ? 'Aprendizajes/Agentes/Defectos.md' : '~/.config/claude-harness/agentes/Defectos.md' }}</code>.
        </template>
      </p>
      <div v-if="data.logged && data.unlogged.length" class="notice unlogged">
        <p>
          <strong>{{ plural(data.unlogged.length, 'pull request sin anotar', 'pull requests sin anotar') }}.</strong>
          No {{ data.unlogged.length === 1 ? 'cuenta' : 'cuentan' }} en los gráficos ni en las medias.
        </p>
        <ul>
          <li v-for="pr in data.unlogged.slice(0, SHOWN)" :key="pr.url">
            <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
          </li>
        </ul>
        <details v-if="data.unlogged.length > SHOWN">
          <summary>Ver los otros {{ data.unlogged.length - SHOWN }}</summary>
          <ul>
            <li v-for="pr in data.unlogged.slice(SHOWN)" :key="pr.url">
              <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
            </li>
          </ul>
        </details>
      </div>

      <div v-if="!data.logged" class="empty">
        <p><strong>Todavía no hay registro de defectos.</strong></p>
        <p>
          Claude anota una fila por cada pull request en el que trabajan coder o qa, al acabar su revisión. Se guarda en
          <code>Aprendizajes/Agentes/Defectos.md</code> de tu vault o, sin vault, en
          <code>~/.config/claude-harness/agentes/</code>.
        </p>
        <p v-if="isCloud">Llega a esta copia con el siguiente envío desde tu Mac.</p>
      </div>
      <template v-else>
        <div class="legend">
          <span class="key">
            <svg width="14" height="12" aria-hidden="true"><circle class="pt" cx="7" cy="6" r="4" /></svg>PR anotado
          </span>
          <span class="key">
            <svg width="14" height="12" aria-hidden="true"><path class="pt rebuilt" d="M7 1L12 6L7 11L2 6Z" /></svg>PR
            reconstruido
          </span>
          <span class="key">
            <svg width="20" height="12" aria-hidden="true"><path class="avg" d="M0 6H20" /></svg>Media de los últimos 10
          </span>
          <span class="key">
            <svg width="20" height="12" aria-hidden="true">
              <rect class="band" width="20" height="12" />
              <path class="limit" d="M0 .5H20" />
            </svg>Estable: {{ formatThreshold(data.threshold) }} o menos
          </span>
        </div>
        <div class="agents2">
          <DefectsChart
            v-for="agent in AGENTS"
            :key="agent"
            :agent="agent"
            :defects="data.agents[agent]"
            :max="data.scaleMax"
            :threshold="data.threshold"
            :period="data.filters.period"
            :project="data.filters.project"
          />
        </div>

        <details v-if="data.rows.length" class="astable">
          <summary>Ver como tabla</summary>
          <table class="data">
            <caption class="vh">Defectos por pull request, del más reciente al más antiguo</caption>
            <thead>
              <tr>
                <th scope="col">Pull request</th>
                <th scope="col">Fecha</th>
                <th v-for="agent in AGENTS" :key="agent" scope="col">{{ agent }}</th>
                <th scope="col">Origen</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in [...data.rows].reverse()" :key="i">
                <th scope="row">
                  <a :href="row.pr" target="_blank" rel="noopener noreferrer">{{ prLabel(row) }}</a>
                </th>
                <td data-l="Fecha">{{ formatWeekdayDate(row.date) }}</td>
                <td v-for="agent in AGENTS" :key="agent" :data-l="agent">
                  <template v-if="row[agent]">{{ breakdown(row[agent]) }}</template>
                  <span v-else class="muted">no trabajó</span>
                </td>
                <td data-l="Origen">{{ originOf(row) }}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </template>
    </template>
  </section>
</template>
