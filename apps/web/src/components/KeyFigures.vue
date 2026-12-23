<script setup lang="ts">
import type { Change, NoCostChange, OverviewResponse } from '@harness-dashboard/shared'
import { localDay } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { PERIOD_PHRASE } from '../composables/filters'
import {
  NB,
  formatInt,
  formatPercent,
  formatDay,
  formatRange,
  formatUsd,
  formatUsdBare,
  plural,
} from '../lib/format'
import AppIcon from './AppIcon.vue'
import CostNote from './CostNote.vue'

const props = defineProps<{ overview: OverviewResponse }>()

/** `detail` is missing when there is no comparison: `text` then says why. */
interface Verdict {
  text: string
  detail?: string
  icon?: 'up' | 'down' | 'check'
}

const none = (why: string): Verdict => ({ text: `Sin comparación. ${why}` })

function verdict(change: Change, days: number, same: boolean, both: string, fromTo: string): Verdict {
  const than = `que los ${days} días anteriores`
  if (same) return { text: `Igual ${than}`, detail: `${both} en ambos`, icon: 'check' }
  const up = change.changePercentage > 0
  return {
    text: `${up ? '+' : '−'}${formatPercent(Math.abs(change.changePercentage))} ${than}`,
    detail: fromTo,
    icon: up ? 'up' : 'down',
  }
}

const WHY_NO_COST: Record<NoCostChange, (days: number) => string> = {
  'previous-free': (days) => `Los ${days} días anteriores no tuvieron coste.`,
  'previous-unpriced': (days) => `El coste de los ${days} días anteriores no tiene precio.`,
  'previous-partly-unpriced': (days) => `Hay tokens sin precio en los ${days} días anteriores.`,
  'current-unpriced': (days) => `Hay tokens sin precio en los ${days} días hasta ayer.`,
}

const comparisons = computed(() => {
  const comparison = props.overview.comparison
  if (comparison.status === 'all') {
    const why = none('«Todo» no tiene periodo anterior.')
    return { cost: why, sessions: why }
  }
  if (comparison.status === 'short') {
    const { neededDays, availableDays } = comparison
    const why = none(`Hacen falta ${neededDays} días cerrados de datos y hay ${availableDays} (hoy no cuenta).`)
    return { cost: why, sessions: why }
  }
  const { days, cost, sessions } = comparison

  let costVerdict: Verdict
  if ('reason' in cost) costVerdict = none(WHY_NO_COST[cost.reason](days))
  else {
    const current = formatUsd(cost.current)
    const previous = formatUsd(cost.previous)
    // Below a cent `formatUsd` says so, which the figure without unit would write as zero.
    const from = cost.previous < 0.005 ? previous : formatUsdBare(cost.previous)
    costVerdict = verdict(cost, days, current === previous, current, `De ${from} a ${current}`)
  }

  const sessionsVerdict =
    'reason' in sessions
      ? none(`Los ${days} días anteriores no tuvieron sesiones.`)
      : verdict(
          sessions,
          days,
          sessions.current === sessions.previous,
          plural(sessions.current, 'sesión', 'sesiones'),
          `De ${formatInt(sessions.previous)} a ${plural(sessions.current, 'sesión', 'sesiones')}`,
        )

  return { cost: costVerdict, sessions: sessionsVerdict }
})

/** The days compared, only if something is. */
const dates = computed(() => {
  const comparison = props.overview.comparison
  if (comparison.status !== 'ready') return null
  const { cost, sessions, current, previous } = comparison
  if ('reason' in cost && 'reason' in sessions) return null
  return { current: formatRange(current.from, current.to), previous: formatRange(previous.from, previous.to) }
})

/**
 * The deployed copy only receives what changed: a compared day after the last delivery is either a day without use or
 * one not sent yet, and it cannot tell which.
 */
const quietSince = computed(() => {
  const { syncedAt, comparison } = props.overview
  if (!syncedAt || comparison.status !== 'ready' || !dates.value) return null
  const day = localDay(new Date(syncedAt))
  return day < comparison.current.to ? formatDay(day) : null
})

const phrase = computed(() => PERIOD_PHRASE[props.overview.filters.period])
const perSession = computed(() => props.overview.figures.costPerSessionUsd)
const cacheUse = computed(() => props.overview.figures.cacheUsePercentage)
</script>

<template>
  <section class="keys" aria-labelledby="keys-title">
    <h2 id="keys-title" class="vh">Cifras clave {{ phrase }}</h2>
    <dl>
      <div class="wide first">
        <dt>Coste equivalente {{ phrase }}</dt>
        <dd class="v">{{ formatUsd(overview.total.costUsd) }}</dd>
        <dd v-if="comparisons.cost.icon" class="delta">
          <AppIcon :name="comparisons.cost.icon" />
          <span>{{ comparisons.cost.text }}<span>{{ comparisons.cost.detail }}</span></span>
        </dd>
        <dd v-else class="why">{{ comparisons.cost.text }}</dd>
      </div>
      <div class="wide">
        <dt>Sesiones con actividad</dt>
        <dd class="v">{{ formatInt(overview.figures.sessions) }}</dd>
        <dd v-if="comparisons.sessions.icon" class="delta">
          <AppIcon :name="comparisons.sessions.icon" />
          <span>{{ comparisons.sessions.text }}<span>{{ comparisons.sessions.detail }}</span></span>
        </dd>
        <dd v-else class="why">{{ comparisons.sessions.text }}</dd>
      </div>
      <div>
        <dt>Coste medio por sesión</dt>
        <!-- Below a cent `formatUsd` says so, which the split figure cannot. -->
        <dd v-if="perSession !== null && (perSession === 0 || perSession >= 0.005)" class="v">
          {{ formatUsdBare(perSession) }}{{ NB }}<span>US$</span>
        </dd>
        <dd v-else class="v">{{ perSession === null ? 'sin datos' : formatUsd(perSession) }}</dd>
        <dd v-if="perSession !== null" class="sub2">
          {{ formatUsd(overview.total.costUsd) }} entre
          {{ plural(overview.figures.sessions, 'sesión', 'sesiones') }}
        </dd>
        <dd v-else class="sub2">no se puede calcular: hay tokens sin precio</dd>
      </div>
      <div>
        <dt>Uso de caché</dt>
        <dd class="v">{{ cacheUse === null ? 'sin datos' : formatPercent(cacheUse) }}</dd>
        <dd class="sub2">
          {{ cacheUse === null ? 'no hubo tokens de entrada' : 'de la entrada se leyó de caché' }}
        </dd>
      </div>
    </dl>
    <slot />
    <p v-if="dates" class="keys-note">
      Se comparan solo días cerrados: {{ dates.current }} frente a {{ dates.previous }}. Las cifras grandes incluyen
      hoy.
    </p>
    <p v-if="quietSince" class="keys-note">
      Sin envíos desde el {{ quietSince }}. Si usaste Claude después, esos días faltan en la comparación.
    </p>
    <CostNote class="keys-note" />
  </section>
</template>
