<script setup lang="ts">
import { type OverviewResponse, type QuotaResponse } from '@harness-dashboard/shared'
import { computed } from 'vue'
import ContextNotes from '../components/ContextNotes.vue'
import CostNote from '../components/CostNote.vue'
import DailyChart from '../components/DailyChart.vue'
import EmptyFiltered from '../components/EmptyFiltered.vue'
import FilterBar from '../components/FilterBar.vue'
import ModelTag from '../components/ModelTag.vue'
import NoData from '../components/NoData.vue'
import QuotaPanel from '../components/QuotaPanel.vue'
import RankList from '../components/RankList.vue'
import ScreenState from '../components/ScreenState.vue'
import UnattributedNote from '../components/UnattributedNote.vue'
import { PERIOD_PHRASE, filters, withCurrentFilters } from '../composables/filters'
import { useMeta } from '../composables/meta'
import { useResource } from '../composables/useResource'
import { agentRank } from '../lib/agents'
import { withFilters } from '../lib/api'
import { formatTokens, formatUsd } from '../lib/format'
import { familyOf, modelName } from '../lib/models'

const meta = useMeta()
const quota = useResource<QuotaResponse>('/api/quota')
const overview = useResource<OverviewResponse>(() => withFilters('/api/overview', filters))

const data = overview.data
const noSessions = computed(() => meta.data.value?.sessionCount === 0)

function retry() {
  void overview.reload()
  void quota.reload()
  void meta.reload()
}

const models = computed(() =>
  (data.value?.models ?? []).flatMap((m) =>
    m.costUsd === null
      ? []
      : [{ name: modelName(m.model), costUsd: m.costUsd, share: m.sharePercentage, style: `s-${familyOf(m.model)}` }],
  ),
)
/** The whole period's cost is assigned to no agent: there are no bars or rows to draw. */
const nothingAssigned = computed(
  () => !!data.value && data.value.unattributedUsd > 0 && data.value.agents.length === 0,
)
const unpricedRows = computed(() => (data.value?.models ?? []).filter((m) => m.costUsd === null))
</script>

<template>
  <h1>Resumen</h1>
  <ScreenState :loaded="!!data" :error="overview.error.value ?? quota.error.value" @retry="retry" />

  <!-- A copy that has received nothing yet has no quota to speak of. -->
  <QuotaPanel v-if="quota.data.value && quota.data.value.syncedAt !== null" :quota="quota.data.value" />

  <NoData v-if="data && noSessions" />
  <template v-else-if="data">
    <FilterBar />
    <ContextNotes :context="data" />
    <EmptyFiltered v-if="data.agents.length === 0 && !nothingAssigned" :context="data" />
    <template v-else>
      <section aria-labelledby="daily-title">
        <div class="sh">
          <h2 id="daily-title">Coste equivalente por día</h2>
          <p class="total">
            <span class="big2">{{ formatUsd(data.total.costUsd) }}</span> {{ PERIOD_PHRASE[data.filters.period] }}
          </p>
        </div>
        <p v-if="data.unpricedModels.length" class="notice">
          El total no incluye
          <template v-for="(item, i) in data.unpricedModels" :key="item.model">
            <template v-if="i > 0">, </template>{{ formatTokens(item.tokens) }} de tokens de
            <ModelTag :model="item.model" unpriced silent />
          </template>
          sin precio.
        </p>
        <p v-if="data.daysOfData > 0 && data.daysOfData < 30" class="notice">
          Solo hay {{ data.daysOfData }} {{ data.daysOfData === 1 ? 'día' : 'días' }} de datos: «30 días» y «Todo»
          muestran lo mismo.
        </p>
        <UnattributedNote :usd="data.unattributedUsd"> El gráfico y su tabla muestran solo lo asignado.</UnattributedNote>
        <p v-if="nothingAssigned" class="empty small">Nada de este periodo está asignado: no hay barras que dibujar.</p>
        <DailyChart v-else :days="data.daily" />
        <CostNote />
      </section>

      <div class="two">
        <section aria-labelledby="agents-title">
          <div class="sh keep">
            <h2 id="agents-title">Agentes que más gastan</h2>
            <RouterLink :to="withCurrentFilters('/agentes')">Ver todos</RouterLink>
          </div>
          <p v-if="nothingAssigned" class="muted">Ningún coste asignado a un agente.</p>
          <RankList :items="agentRank(data.agents).slice(0, 5)" />
        </section>
        <section aria-labelledby="models-title">
          <div class="sh"><h2 id="models-title">Modelos</h2></div>
          <p v-if="nothingAssigned" class="muted">Ningún coste asignado a un modelo.</p>
          <RankList :items="models" />
          <p v-for="row in unpricedRows" :key="row.model" class="unpriced-row">
            <ModelTag :model="row.model" unpriced />
            <span>sin precio, {{ formatTokens(row.totalTokens) }} tokens</span>
          </p>
        </section>
      </div>
    </template>
  </template>
</template>
