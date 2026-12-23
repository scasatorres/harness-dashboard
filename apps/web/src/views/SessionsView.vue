<script setup lang="ts">
import type { SessionsResponse } from '@harness-dashboard/shared'
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ContextNotes from '../components/ContextNotes.vue'
import CostNote from '../components/CostNote.vue'
import EmptyFiltered from '../components/EmptyFiltered.vue'
import FilterBar from '../components/FilterBar.vue'
import NoData from '../components/NoData.vue'
import ScreenState from '../components/ScreenState.vue'
import SessionDetail from '../components/SessionDetail.vue'
import UnattributedNote from '../components/UnattributedNote.vue'
import { filters, withCurrentFilters } from '../composables/filters'
import { useMedia } from '../composables/media'
import { useMeta } from '../composables/meta'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'
import { formatDateTime, formatDay, formatDuration, formatTokens, formatUsd, plural } from '../lib/format'
import { searchSessions, startedBeforePeriod, titleOf } from '../lib/sessions'

const FIRST = 7

const meta = useMeta()
const route = useRoute()
const list = useResource<SessionsResponse>(() => withFilters('/api/sessions', filters))
const data = list.data

const query = ref('')
const all = ref(false)
watch(filters, () => (all.value = false))

const matches = computed(() => searchSessions(data.value?.sessions ?? [], query.value))
const shown = computed(() => (all.value || query.value.trim() ? matches.value : matches.value.slice(0, FIRST)))
const older = computed(() => matches.value.length - shown.value.length)

const count = computed(() => {
  const total = data.value?.sessions.length ?? 0
  if (query.value.trim()) return plural(matches.value.length, 'coincidencia', 'coincidencias')
  if (shown.value.length < total) return `Las ${shown.value.length} más recientes de ${total}`
  return plural(total, 'sesión', 'sesiones')
})

// On wide screens the list and a detail sit side by side.
const wide = useMedia('(min-width: 1000px)')
const chosen = computed(() => String(route.params.id ?? ''))
const detail = computed(() => chosen.value || (wide.value ? (data.value?.sessions[0]?.id ?? '') : ''))
</script>

<template>
  <h1>Sesiones</h1>
  <ScreenState :loaded="!!data" :error="list.error.value" @retry="list.reload()" />
  <NoData v-if="data && meta.data.value?.sessionCount === 0 && !chosen" />
  <template v-else>
    <template v-if="data">
      <FilterBar />
      <ContextNotes :context="data" />
      <EmptyFiltered v-if="data.sessions.length === 0" :context="data" />
    </template>
    <div v-if="chosen || data?.sessions.length" class="md" :class="{ 'has-detail': chosen }">
      <div v-if="data?.sessions.length" class="list">
        <label class="search">
          <span class="vh">Buscar por título o proyecto</span>
          <input v-model="query" type="search" placeholder="Buscar por título o proyecto" />
        </label>
        <p class="note" aria-live="polite">{{ count }}</p>
        <UnattributedNote :usd="data.unattributedUsd" list />
        <ul class="sessions">
          <li v-for="row in shown" :key="row.id">
            <RouterLink
              :to="withCurrentFilters(`/sesiones/${encodeURIComponent(row.id)}`)"
              :aria-current="row.id === detail ? 'true' : undefined"
            >
              <span class="st">{{ titleOf(row) }}</span>
              <span class="sm">
                <span>{{ row.project }}</span>
                <span>{{ formatDateTime(row.startedAt) }}</span>
                <span v-if="row.isTest" class="badge neutral">Prueba</span>
              </span>
              <span class="sn">
                <span>{{ formatDuration(row.durationSeconds) }}</span>
                <span>{{ formatTokens(row.totalTokens) }} tokens</span>
                <span>{{ row.prs.length ? row.prs.map((pr) => `PR #${pr.number}`).join(', ') : 'sin PR' }}</span>
                <span v-if="startedBeforePeriod(row) || row.periodCostUsd !== row.costUsd">
                  en el periodo (desde {{ formatDay(row.periodFirstDay) }}); sesión entera: {{ formatUsd(row.costUsd) }}
                </span>
                <strong><span class="vh">Coste equivalente en el periodo: </span>{{ formatUsd(row.periodCostUsd) }}</strong>
              </span>
            </RouterLink>
          </li>
        </ul>
        <button v-if="older > 0" type="button" class="btn more" @click="all = true">
          Ver {{ plural(older, 'sesión anterior', 'sesiones anteriores') }}
        </button>
        <p v-if="matches.length === 0" class="empty small">
          Ninguna sesión coincide con la búsqueda. Prueba con menos palabras.
        </p>
        <CostNote />
      </div>
      <SessionDetail v-if="detail" :key="detail" :id="detail" :focus="!!chosen" />
    </div>
  </template>
</template>
