<script setup lang="ts">
import type { AgentsResponse } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import { PERIOD_PHRASE, filters } from '../composables/filters'
import { useKeepFocus } from '../composables/focus'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'
import { NB, formatPercent, formatTokens, formatUsd, formatUsdBare } from '../lib/format'
import { modelName } from '../lib/models'
import { qualitySpend, type AgentSpend, type SpendSide } from '../lib/quality'
import SkippedNote from './SkippedNote.vue'

/** Loads and fails on its own: the rest of the screen does not depend on it. */
const agents = useResource<AgentsResponse>(() => withFilters('/api/agents', filters))
const data = agents.data
const error = agents.error
const spend = computed(() => (data.value ? qualitySpend(data.value) : null))
const sides = computed(() =>
  spend.value
    ? [
        { name: 'Construir', key: 's-ink', side: spend.value.build, percentage: spend.value.proportion?.buildPercentage },
        { name: 'Comprobar', key: 's-ink s-sonnet', side: spend.value.check, percentage: spend.value.proportion?.checkPercentage },
      ]
    : [],
)

const money = ({ ran, costUsd }: SpendSide | AgentSpend) => (ran ? formatUsd(costUsd) : 'sin gasto')
const percent = (value: number) => formatPercent(value, 0)

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error])
</script>

<template>
  <section ref="section" class="spend" aria-labelledby="cost-title" tabindex="-1">
    <div class="sh"><h2 id="cost-title" tabindex="-1">Gasto de calidad</h2></div>

    <div v-if="!data && error" class="notice" role="alert">
      <p><strong>No se han podido leer los datos de gasto.</strong> El resto de Calidad no cambia.</p>
      <button type="button" class="link" @click="agents.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data || !spend" class="loading" role="status">
      <p class="muted">Cargando el gasto…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <template v-else>
      <div v-if="error" class="notice" role="alert">
        <strong>No se ha podido actualizar el gasto.</strong> Se muestra el último leído.
        <button type="button" class="link" @click="agents.reload()">Reintentar</button>
      </div>

      <SkippedNote :skipped="data.skipped" />

      <div v-if="!spend.build.ran && !spend.check.ran" class="empty small">
        <p>coder, qa y pr-reviewer no tienen gasto {{ PERIOD_PHRASE[data.filters.period] }}.</p>
        <button v-if="data.filters.period !== 'all'" type="button" class="link" @click="filters.period = 'all'">
          Ver todo el periodo
        </button>
      </div>
      <template v-else>
        <p v-if="spend.costUsd === null" class="total">
          Nada de lo gastado {{ PERIOD_PHRASE[data.filters.period] }} tiene precio: no se puede calcular el total.
        </p>
        <p v-else class="total">
          <span class="big2">{{ formatUsd(spend.costUsd) }}</span> {{ PERIOD_PHRASE[data.filters.period]
          }}<template v-if="spend.unpriced.length">, sin contar lo que no tiene precio</template>
        </p>
        <div v-if="spend.unpriced.length" class="notice">
          <p v-for="item in spend.unpriced" :key="item.agent">
            <strong>{{ item.agent }} usó {{ item.models.map(modelName).join(', ') }}, sin precio:</strong>
            {{ formatTokens(item.tokens) }}{{ NB }}tokens quedan fuera.
          </p>
          <p>Sin ese precio no se calcula la proporción.</p>
        </div>
        <div
          v-if="spend.proportion"
          class="split"
          role="img"
          :aria-label="`Construir ${percent(spend.proportion.buildPercentage)}, comprobar ${percent(spend.proportion.checkPercentage)}`"
        >
          <i class="s-ink" :style="{ width: `${spend.proportion.buildPercentage}%` }"></i>
          <i class="s-ink s-sonnet" :style="{ width: `${spend.proportion.checkPercentage}%` }"></i>
        </div>
        <div class="sides">
          <div v-for="{ name, key, side, percentage } in sides" :key="name">
            <h3><i class="key-sq" :class="key" aria-hidden="true"></i>{{ name }}</h3>
            <p class="side-v">
              {{ money(side) }}
              <span v-if="percentage !== undefined" class="muted">{{ percent(percentage) }}</span>
              <span v-else-if="side.partial && side.costUsd !== null" class="muted">o más</span>
            </p>
            <dl>
              <div v-for="agent in side.agents" :key="agent.agent">
                <dt>{{ agent.agent }}</dt>
                <dd>{{ money(agent) }}<template v-if="agent.unpricedTokens && agent.costUsd !== null"> o más</template></dd>
              </div>
            </dl>
          </div>
        </div>
        <p v-if="spend.proportion">Por cada dólar construyendo, {{ formatUsdBare(spend.proportion.checkPerBuild) }} comprobando.</p>
        <p v-else-if="!spend.unpriced.length">No hay proporción: falta el gasto de una de las dos partes.</p>
      </template>
      <p class="note">
        No incluye designer, la sesión principal (tampoco las correcciones que haga ella) ni Codex, que no se mide. Es
        coste equivalente: el precio de lista de la API, no lo que pagas.
      </p>
    </template>
  </section>
</template>
