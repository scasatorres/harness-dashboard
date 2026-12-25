<script setup lang="ts">
import type { DefectsResponse } from '@harness-dashboard/shared'
import { ref } from 'vue'
import { PERIOD_PHRASE, filters } from '../composables/filters'
import { useKeepFocus } from '../composables/focus'
import { useMeta } from '../composables/meta'
import { isCloud } from '../composables/session'
import type { ResourceHandle } from '../composables/useResource'
import { breakdown, formatThreshold, originOf, prLabel } from '../lib/defects'
import { formatInt, formatPercent, formatWeekdayDate } from '../lib/format'
import DefectsChart from './DefectsChart.vue'
import FindersBlock from './FindersBlock.vue'

/** Owned by the screen, which also takes the status and the pending items from it. */
const props = defineProps<{ defects: ResourceHandle<DefectsResponse> }>()
const meta = useMeta()
const data = props.defects.data
const error = props.defects.error
const AGENTS = ['coder', 'qa'] as const

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error])

const percent = (part: number, of: number) => formatPercent((part / of) * 100, 0)
</script>

<template>
  <section ref="section" class="defects" aria-labelledby="defects-title" tabindex="-1">
    <div class="sh"><h2 id="defects-title" tabindex="-1">Defectos por pull request</h2></div>

    <div v-if="!data && error" class="notice" role="alert">
      <p><strong>No se han podido leer los defectos.</strong> El resto de Calidad no cambia.</p>
      <button type="button" class="link" @click="defects.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data" class="loading" role="status">
      <p class="muted">Cargando los defectos…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <template v-else>
      <div v-if="error" class="notice" role="alert">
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
      <div v-if="!data.logged && data.skippedRows" class="empty">
        <p><strong>El registro de defectos no se puede leer.</strong></p>
        <p>Ninguna de sus filas es válida. Cuando se corrijan, aquí saldrán los gráficos.</p>
      </div>
      <div v-else-if="!data.logged" class="empty">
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

        <div v-if="data.total.prs" class="bproj">
          <div class="narrow">
            <h3>Por proyecto</h3>
            <p class="clean">
              <strong>{{ percent(data.total.clean, data.total.prs) }}</strong> de pull requests limpios:
              {{ formatInt(data.total.clean) }} de {{ formatInt(data.total.prs) }} {{ PERIOD_PHRASE[data.filters.period] }}.
            </p>
            <p class="what">Limpio: trabajaron coder o qa y ninguno tiene defectos bloqueantes ni importantes.</p>
            <table class="data projects">
              <caption class="vh">Defectos graves y pull requests limpios por proyecto</caption>
              <thead>
                <tr>
                  <th scope="col">Proyecto</th>
                  <th scope="col" class="n">Pull requests</th>
                  <th v-for="agent in AGENTS" :key="agent" scope="col" class="n">Graves de {{ agent }}</th>
                  <th scope="col" class="n">Limpios</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in data.projects" :key="item.project">
                  <th scope="row">{{ item.project }}</th>
                  <td data-l="Pull requests" class="n">{{ formatInt(item.prs) }}</td>
                  <td v-for="agent in AGENTS" :key="agent" :data-l="`Graves de ${agent}`" class="n">
                    <span v-if="item[agent] === null" class="muted">no trabajó</span>
                    <template v-else>{{ formatInt(item[agent]) }}</template>
                  </td>
                  <td data-l="Limpios" class="n">
                    <span>{{ formatInt(item.clean) }} <span class="muted">({{ percent(item.clean, item.prs) }})</span></span>
                  </td>
                </tr>
              </tbody>
              <tfoot v-if="data.projects.length > 1">
                <tr>
                  <th scope="row">Total</th>
                  <td data-l="Pull requests" class="n">{{ formatInt(data.total.prs) }}</td>
                  <td v-for="agent in AGENTS" :key="agent" :data-l="`Graves de ${agent}`" class="n">
                    <span v-if="data.total[agent] === null" class="muted">no trabajó</span>
                    <template v-else>{{ formatInt(data.total[agent]) }}</template>
                  </td>
                  <td data-l="Limpios" class="n">
                    <span>
                      {{ formatInt(data.total.clean) }}
                      <span class="muted">({{ percent(data.total.clean, data.total.prs) }})</span>
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <FindersBlock :finders="data.finders" :period="data.filters.period" />
        </div>
        <div v-else class="empty">
          <p>
            Ningún pull request de coder o qa {{ PERIOD_PHRASE[data.filters.period] }}: no hay cifras por proyecto ni de
            quién encuentra los defectos.
          </p>
          <!-- Without any pull request in the whole history, a longer period would show nothing either. -->
          <button
            v-if="data.filters.period !== 'all' && AGENTS.some((a) => data!.agents[a].lastDate !== null)"
            type="button"
            class="link"
            @click="filters.period = 'all'"
          >
            Ver todo el periodo
          </button>
        </div>
      </template>
    </template>
  </section>
</template>
