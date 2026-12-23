<script setup lang="ts">
import type { SessionDetailResponse } from '@harness-dashboard/shared'
import { computed, nextTick, ref, watch } from 'vue'
import { withCurrentFilters } from '../composables/filters'
import { useResource } from '../composables/useResource'
import { agentName } from '../lib/agents'
import { ApiError } from '../lib/api'
import { NO_PRICE, formatDateTime, formatDuration, formatPercent, formatTokens, formatUsd, plural } from '../lib/format'
import { renderMarkdown, safeUrl } from '../lib/markdown'
import { titleOf } from '../lib/sessions'
import CostNote from './CostNote.vue'
import ModelTag from './ModelTag.vue'
import ScreenState from './ScreenState.vue'
import UnattributedNote from './UnattributedNote.vue'

/** `focus` moves to the detail when the user opened it. */
const props = defineProps<{ id: string; focus: boolean }>()

const session = useResource<SessionDetailResponse>(() => `/api/sessions/${encodeURIComponent(props.id)}`, {
  keep: false,
})
const data = session.data
const missing = computed(() => session.error.value instanceof ApiError && session.error.value.status === 404)
const unpriced = computed(() => new Set(data.value?.unpricedModels.map((m) => m.model)))

const article = ref<HTMLElement>()
// Focus moves only when asked: at once if the session is on screen, else when its first load arrives.
let pending = false
watch(
  [data, () => props.focus],
  async ([value, focus], [, was]) => {
    if (focus !== was) pending = focus && !session.error.value
    if (!pending || !value) return
    pending = false
    await nextTick()
    article.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)
// A failed load drops the request, so a later refresh never steals the focus.
watch(session.error, (error) => {
  if (error) pending = false
})
</script>

<template>
  <article ref="article" class="detail" tabindex="-1" :aria-busy="!data && !session.error.value">
    <RouterLink class="back" :to="withCurrentFilters('/sesiones')">Volver a la lista</RouterLink>
    <div v-if="missing" class="empty small" role="alert">
      Esa sesión no está entre los resúmenes. Vuelve a la lista y elige otra.
    </div>
    <ScreenState v-else :loaded="!!data" :error="session.error.value" @retry="session.reload()" />
    <template v-if="data && !missing">
      <h2>{{ titleOf(data) }}</h2>
      <p class="muted">
        {{ data.project }}, {{ formatDateTime(data.startedAt) }}
        <span v-if="data.isTest" class="badge neutral">Prueba</span>
      </p>
      <dl class="stats">
        <div>
          <dt>Duración</dt>
          <dd>{{ formatDuration(data.durationSeconds) }}</dd>
        </div>
        <div>
          <dt>Tokens</dt>
          <dd>{{ formatTokens(data.totalTokens) }}</dd>
        </div>
        <div>
          <dt>Coste equivalente</dt>
          <dd>{{ formatUsd(data.costUsd) }}</dd>
        </div>
        <div>
          <dt>Pull requests</dt>
          <dd v-if="data.prs.length === 0">ninguno</dd>
          <dd v-else>
            <template v-for="pr in data.prs" :key="pr.url">
              <a
                class="pr"
                :href="safeUrl(pr.url)"
                :title="`${pr.repository} #${pr.number}`"
                target="_blank"
                rel="noopener noreferrer"
                >#{{ pr.number }}</a
              >{{ ' ' }}
            </template>
          </dd>
        </div>
      </dl>
      <p class="note">Cifras de la sesión entera, sea cual sea el periodo elegido.</p>
      <UnattributedNote :usd="data.unattributedUsd" />
      <p v-if="data.unpricedModels.length" class="notice">
        El coste no incluye
        {{ formatTokens(data.unpricedModels.reduce((n, m) => n + m.tokens, 0)) }} de tokens de modelos sin precio.
      </p>
      <p v-if="data.skippedLines > 0" class="notice">
        {{ plural(data.skippedLines, 'línea ilegible omitida', 'líneas ilegibles omitidas') }} en esta sesión: las cifras
        pueden quedarse cortas.
      </p>

      <h3>Por agente y modelo</h3>
      <p v-if="data.agents.length === 0" class="muted">Ningún coste asignado a un agente.</p>
      <table v-else class="data mini">
        <caption class="vh">Consumo por agente en esta sesión</caption>
        <thead>
          <tr>
            <th scope="col">Agente</th>
            <th scope="col">Modelo</th>
            <th scope="col" class="n">Tokens</th>
            <th scope="col" class="n">Coste eq.</th>
            <th scope="col" class="n">Parte</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in data.agents" :key="`${row.agent}-${row.skill}-${row.model}`">
            <th scope="row">{{ agentName(row) }}<small v-if="row.skill" class="sub">{{ row.skill }}</small></th>
            <td data-l="Modelo">
              <ModelTag :model="row.model" :unpriced="unpriced.has(row.model)" />
            </td>
            <td data-l="Tokens" class="n">{{ formatTokens(row.totalTokens) }}</td>
            <td data-l="Coste equivalente" class="n strong">{{ formatUsd(row.costUsd) }}</td>
            <td data-l="Parte" class="n">
              {{ row.sharePercentage === null ? NO_PRICE : formatPercent(row.sharePercentage) }}
            </td>
          </tr>
        </tbody>
      </table>
      <CostNote />

      <h3>Skills usadas</h3>
      <ul v-if="data.skills.length" class="chips">
        <li v-for="skill in data.skills" :key="skill.name">
          {{ skill.name }} <span v-if="skill.uses > 1" class="muted">{{ skill.uses }} usos</span>
          <span v-if="skill.mandatory" class="muted"> obligatoria</span>
        </li>
      </ul>
      <p v-else class="muted">Ningún uso de skills registrado.</p>

      <h3>Informe de la sesión</h3>
      <template v-if="data.reports.length">
        <div v-for="report in data.reports" :key="report.file" class="report">
          <p class="note">Nota del vault: <code>{{ report.file }}</code></p>
          <!-- Safe: renderMarkdown escapes embedded HTML and drops unsafe links. -->
          <div v-html="renderMarkdown(report.markdown)"></div>
        </div>
      </template>
      <p v-else-if="data.syncedAt !== undefined" class="empty small">
        Los informes no salen de tu equipo: solo se ven en el panel local.
      </p>
      <p v-else-if="!data.vaultAvailable" class="empty small">
        No hay ningún vault configurado. Configúralo en el harness para ver aquí los informes.
      </p>
      <p v-else class="empty small">
        Esta sesión no tiene informe en el vault. Las cifras de arriba salen de sus registros.
      </p>
    </template>
  </article>
</template>
