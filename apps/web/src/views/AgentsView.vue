<script setup lang="ts">
import UnattributedNote from '../components/UnattributedNote.vue'
import type { AgentRow, AgentsResponse, SkillShare, TokenCounts } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import ContextNotes from '../components/ContextNotes.vue'
import CostNote from '../components/CostNote.vue'
import DefectsSection from '../components/DefectsSection.vue'
import EmptyFiltered from '../components/EmptyFiltered.vue'
import FilterBar from '../components/FilterBar.vue'
import ModelTag from '../components/ModelTag.vue'
import NoData from '../components/NoData.vue'
import RankList from '../components/RankList.vue'
import ScreenState from '../components/ScreenState.vue'
import { PERIOD_PHRASE, filters } from '../composables/filters'
import { useMeta } from '../composables/meta'
import { useResource } from '../composables/useResource'
import { agentName, agentRank, sortAgents, type AgentSort } from '../lib/agents'
import { withFilters } from '../lib/api'
import { NO_PRICE, formatInt, formatPercent, formatTokens, formatUsd } from '../lib/format'

const meta = useMeta()
const agents = useResource<AgentsResponse>(() => withFilters('/api/agents', filters))
const data = agents.data
const sort = ref<AgentSort>('cost')

const rows = computed(() => sortAgents(data.value?.agents ?? [], sort.value))
const rank = computed(() => agentRank(data.value?.agents ?? []))
const unpriced = computed(() => new Set(data.value?.unpricedModels.map((m) => m.model)))

const lead = computed(() => {
  const [first, second] = rank.value
  if (!first || !second || first.share === null || second.share === null) return null
  return `${first.name} y ${second.name} suman el ${formatPercent(first.share + second.share)}.`
})

const KINDS = [
  { label: 'Entrada', short: 'Entrada', of: (t: TokenCounts) => t.input },
  { label: 'Escritura de caché', short: 'Escr. caché', of: (t: TokenCounts) => t.cacheWrite5m + t.cacheWrite1h },
  { label: 'Lectura de caché', short: 'Lect. caché', of: (t: TokenCounts) => t.cacheRead },
  { label: 'Salida', short: 'Salida', of: (t: TokenCounts) => t.output },
]

function composition(tokens: TokenCounts) {
  const values = KINDS.map((k) => k.of(tokens))
  const sum = values.reduce((a, b) => a + b, 0)
  return values.map((v) => (sum === 0 ? 0 : (v / sum) * 100))
}

/** Cost assigned to agents, the base of every percentage. */
const assigned = computed(() => (data.value?.total.costUsd ?? 0) - (data.value?.unattributedUsd ?? 0))
const share = (row: AgentRow | SkillShare) =>
  row.sharePercentage === null ? NO_PRICE : formatPercent(row.sharePercentage)

/** Each agent followed by its skills, if it is broken down. */
const lines = computed(() =>
  rows.value.flatMap((row) => [
    { key: row.agent, name: agentName(row), isSkill: false, row },
    ...(row.bySkill ?? []).map((s) => ({ key: `${row.agent}\n${s.label}`, name: s.label, isSkill: true, row: s })),
  ]),
)
</script>

<template>
  <h1>Agentes</h1>
  <ScreenState :loaded="!!data" :error="agents.error.value" @retry="agents.reload()" />
  <NoData v-if="data && meta.data.value?.sessionCount === 0" />
  <template v-else-if="data">
    <FilterBar />
    <ContextNotes :context="data" />
    <EmptyFiltered v-if="data.agents.length === 0 && data.unattributedUsd === 0" :context="data" />
    <template v-else>
      <section aria-labelledby="rank-title">
        <div class="sh">
          <h2 id="rank-title">Quién se lleva el coste</h2>
          <p class="total">
            <span class="big2">{{ formatUsd(data.total.costUsd) }}</span> {{ PERIOD_PHRASE[data.filters.period] }}
          </p>
        </div>
        <UnattributedNote :usd="data.unattributedUsd" />
        <p v-if="data.agents.length === 0" class="muted">Ningún coste asignado a un agente.</p>
        <p v-if="lead" class="lead">{{ lead }}</p>
        <div class="narrow"><RankList :items="rank" /></div>
      </section>

      <section aria-labelledby="detail-title">
        <div class="sh">
          <h2 id="detail-title">Detalle de tokens</h2>
          <label class="field">
            <span>Ordenar por</span>
            <span class="select">
              <select v-model="sort">
                <option value="cost">Coste</option>
                <option value="launches">Lanzamientos</option>
                <option value="name">Nombre</option>
              </select>
              <AppIcon name="chevron" />
            </span>
          </label>
        </div>
        <p v-if="data.unpricedModels.length" class="note">
          Los tokens de modelos sin precio quedan fuera del total de coste y de los porcentajes.
        </p>
        <div class="legend">
          <span v-for="(kind, i) in KINDS" :key="kind.label" class="model">
            <i :class="`k${i}`" aria-hidden="true"></i>{{ kind.label }}
          </span>
        </div>
        <table class="data agents">
          <caption class="vh">Lanzamientos, modelos, tokens y coste por agente</caption>
          <thead>
            <tr>
              <th scope="col">Agente</th>
              <th scope="col" class="n"><abbr title="Lanzamientos">Lanz.</abbr></th>
              <th scope="col">Modelos</th>
              <th v-for="kind in KINDS" :key="kind.label" scope="col" class="n">{{ kind.short }}</th>
              <th scope="col" class="n">Coste eq.</th>
              <th scope="col" class="n">Parte</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ key, name, isSkill, row } in lines" :key="key" :class="{ 'skill-row': isSkill }">
              <th scope="row">
                <span v-if="isSkill" class="vh">Agente genérico, </span>{{ name }}
                <span class="comp" aria-hidden="true">
                  <i v-for="(width, i) in composition(row.tokens)" :key="i" :class="`k${i}`" :style="{ width: `${width}%` }"></i>
                </span>
              </th>
              <td data-l="Lanzamientos" class="n">
                <span v-if="row.launches === null" class="muted">no aplica</span>
                <template v-else>{{ formatInt(row.launches) }}</template>
              </td>
              <td data-l="Modelos" class="mods">
                <span v-if="row.models.length === 0" class="muted">no aplica</span>
                <ModelTag v-for="model in row.models" :key="model" :model="model" :unpriced="unpriced.has(model)" />
              </td>
              <td v-for="kind in KINDS" :key="kind.label" :data-l="kind.label" class="n">
                {{ formatTokens(kind.of(row.tokens)) }}
              </td>
              <td data-l="Coste equivalente" class="n strong">
                <span>
                  {{ formatUsd(row.costUsd) }}
                  <small v-if="row.costUsd !== null && row.unpricedTokens > 0" class="sub">
                    {{ formatTokens(row.unpricedTokens) }} sin precio
                  </small>
                </span>
              </td>
              <td data-l="Parte" class="n">{{ share(row) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{{ data.unattributedUsd > 0 ? 'Total, con lo no asignado' : 'Total' }}</th>
              <td data-l="Lanzamientos" class="n">{{ formatInt(data.total.launches) }}</td>
              <td class="empty-cell"></td>
              <td v-for="kind in KINDS" :key="kind.label" :data-l="kind.label" class="n">
                {{ formatTokens(kind.of(data.total.tokens)) }}
              </td>
              <td data-l="Coste equivalente" class="n strong">{{ formatUsd(data.total.costUsd) }}</td>
              <td data-l="Parte" class="n">{{ assigned > 0 ? formatPercent(100, 0) : '—' }}</td>
            </tr>
          </tfoot>
        </table>
        <CostNote />
      </section>
    </template>
  </template>
  <DefectsSection />
</template>
