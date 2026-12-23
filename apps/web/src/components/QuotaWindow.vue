<script setup lang="ts">
import type { QuotaWindowState } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { isCloud } from '../composables/session'
import { NB, formatDuration, formatPercent } from '../lib/format'
import { PACE_TEXT, paceOf, ticks, whenText, windowLabel, type WindowKey } from '../lib/quota'

const props = defineProps<{ window: WindowKey; state: QuotaWindowState; now: number }>()

const TITLE = { fiveHour: 'Ventana de 5 horas', sevenDay: 'Ventana semanal' }
const title = computed(() => TITLE[props.window])
const elapsed = computed(() =>
  props.state.status === 'current' ? Math.round(props.state.elapsedPercentage) : 0,
)
</script>

<template>
  <article class="window">
    <div class="wh">
      <h3>{{ title }}</h3>
      <p v-if="state.status === 'current'">
        Se reinicia en <strong>{{ formatDuration(state.resetsAt - now) }}</strong>
        {{ ' ' }}<span class="muted">({{ whenText(state.resetsAt, now) }})</span>
      </p>
    </div>

    <template v-if="state.status === 'current'">
      <p class="figures">
        <span class="big">{{ formatPercent(state.usedPercentage, 0) }}</span> usado
        <span class="free">{{ formatPercent(state.freePercentage, 0) }} libre</span>
      </p>
      <div class="ruler" role="img" :aria-label="windowLabel(title, state)">
        <div class="track">
          <div class="fill" :style="{ width: `${Math.min(100, state.usedPercentage)}%` }"></div>
        </div>
        <div class="now" :style="{ left: `${state.elapsedPercentage}%` }">
          <span :style="{ transform: `translateX(-${state.elapsedPercentage}%)` }">ahora</span>
        </div>
      </div>
      <div class="ticks" aria-hidden="true">
        <span v-for="(tick, i) in ticks(props.window, state.resetsAt, state.windowSeconds)" :key="i">{{ tick }}</span>
      </div>
      <p class="pace">
        Ha pasado el {{ elapsed }}{{ NB }}% de {{ props.window === 'fiveHour' ? 'la ventana' : 'la semana' }} y
        llevas el {{ formatPercent(state.usedPercentage, 0) }} usado:
        <strong>{{ PACE_TEXT[paceOf(state.usedPercentage, state.elapsedPercentage)] }}</strong>.
      </p>
    </template>

    <template v-else>
      <p class="figures">
        <span class="unknown">
          {{ state.status === 'none' ? 'Sin lectura todavía' : 'Sin lectura desde el reinicio' }}
        </span>
      </p>
      <div class="ruler" aria-hidden="true"><div class="track hatched"></div></div>
      <p v-if="state.status === 'reset'" class="pace">
        Se reinició {{ whenText(state.resetAt, now, 'hoy ') }}. La última lectura marcaba un
        {{ formatPercent(state.lastUsedPercentage, 0) }} {{ whenText(state.readAt, now) }}. Envía un mensaje en Claude
        Code para actualizarla.
      </p>
      <p v-else-if="isCloud" class="pace">
        La cuota llega desde la línea de estado de tu Mac. Instala allí la captura con <code>npm run setup</code>, envía
        un mensaje en Claude Code y ejecuta <code>npm run sync</code>.
      </p>
      <p v-else class="pace">
        La cuota llega a través de la línea de estado. Instala la captura con <code>npm run setup</code> y envía un
        mensaje en Claude Code.
      </p>
    </template>
  </article>
</template>
