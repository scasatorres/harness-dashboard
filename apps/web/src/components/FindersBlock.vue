<script setup lang="ts">
import type { DefectFinders, FinderSummary, Period } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { PERIOD_PHRASE, filters } from '../composables/filters'
import { isCloud } from '../composables/session'
import { formatAverage } from '../lib/defects'
import { formatInt, formatPercent, plural } from '../lib/format'

const props = defineProps<{ finders: FinderSummary; period: Period }>()

const ORIGINS: [keyof DefectFinders, string][] = [
  ['qa', 'qa'],
  ['review', 'Revisión'],
  ['designer', 'designer'],
  ['ci', 'CI'],
  ['user', 'Usuario'],
]
const shares = computed(() => {
  const { sums } = props.finders
  const total = ORIGINS.reduce((sum, [key]) => sum + sums[key], 0)
  const top = Math.max(...ORIGINS.map(([key]) => sums[key]))
  if (!total) return []
  return ORIGINS.map(([key, name]) => ({
    name,
    count: sums[key],
    share: formatPercent((sums[key] / total) * 100, 0),
    width: (sums[key] / top) * 100,
  }))
})
/** Pull requests whose origins can be shared out. */
const usable = computed(() => props.finders.withFinders - props.finders.mismatched)
const coverage = computed(() => {
  const { withFinders, coderPrs } = props.finders
  const phrase = PERIOD_PHRASE[props.period]
  if (!withFinders) return `Ningún pull request de coder ${phrase} dice quién encontró sus defectos.`
  if (withFinders === coderPrs) {
    // «En total» reads badly about a single one.
    return coderPrs === 1
      ? `El único pull request de coder${props.period === 'all' ? '' : ` ${phrase}`} tiene este dato.`
      : `Los ${formatInt(coderPrs)} pull requests de coder ${phrase} tienen este dato.`
  }
  return `Solo ${formatInt(withFinders)} de los ${formatInt(coderPrs)} pull requests de coder ${phrase} ${withFinders === 1 ? 'tiene' : 'tienen'} este dato.`
})
</script>

<template>
  <div class="finders">
    <h3>Quién encuentra los defectos graves de coder</h3>
    <div v-if="!finders.known" class="empty small">
      <p><strong>Todavía no hay datos.</strong></p>
      <p>
        Claude apunta en cada pull request quién encontró cada defecto grave y cuántas rondas de revisión hubo. Los pull
        requests anteriores no lo tienen.<template v-if="isCloud"> Llega a esta copia con el siguiente envío desde tu Mac.</template>
      </p>
    </div>
    <div v-else-if="!finders.withData" class="empty small">
      <p>Ningún pull request {{ PERIOD_PHRASE[period] }} tiene este dato.</p>
      <button v-if="period !== 'all'" type="button" class="link" @click="filters.period = 'all'">Ver todo el periodo</button>
    </div>
    <template v-else>
      <p class="note">{{ coverage }}</p>
      <p v-if="finders.mismatched" class="notice">
        <strong>
          En {{ plural(finders.mismatched, 'pull request', 'pull requests') }}, las cifras por origen no suman sus
          defectos graves
        </strong>
        y se dejan fuera del reparto. Sus rondas sí cuentan.
      </p>
      <ol v-if="shares.length" class="rank">
        <li v-for="item in shares" :key="item.name">
          <span class="rn">{{ item.name }}</span>
          <span class="rv">{{ formatInt(item.count) }} <span class="muted">{{ item.share }}</span></span>
          <span class="rb" aria-hidden="true"><i class="s-ink" :style="{ width: `${item.width}%` }"></i></span>
        </li>
      </ol>
      <p v-else-if="usable" class="muted">
        Ningún defecto grave en {{ finders.mismatched ? 'los pull requests que entran en el reparto' : 'estos pull requests' }}.
      </p>
      <p v-if="finders.rounds.prs" class="rounds">
        <strong>{{ formatAverage(finders.rounds.sum / finders.rounds.prs) }}</strong> rondas de revisión de media, sobre
        {{ plural(finders.rounds.prs, 'pull request', 'pull requests') }}.
      </p>
      <p v-else class="muted">Rondas de revisión: sin dato en estos pull requests.</p>
    </template>
  </div>
</template>
