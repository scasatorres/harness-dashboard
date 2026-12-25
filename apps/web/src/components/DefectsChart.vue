<script setup lang="ts">
import { seriousDefects, type AgentDefects, type DefectAgent, type Period } from '@harness-dashboard/shared'
import { computed, nextTick, ref } from 'vue'
import { PERIOD_LABEL, filters } from '../composables/filters'
import { STATUS, breakdown, formatAverage, pointDescription, prLabel, seriousPhrase } from '../lib/defects'
import { formatDate, formatWeekdayDate, plural } from '../lib/format'
import AppIcon from './AppIcon.vue'

const WHAT: Record<DefectAgent, string> = {
  coder: 'Defectos en el código que escribió.',
  qa: 'Defectos que dejó pasar y sus tests defectuosos.',
}

const props = defineProps<{
  agent: DefectAgent
  defects: AgentDefects
  max: number
  threshold: number
  period: Period
  project: string | null
}>()

const points = computed(() => props.defects.points)
const status = computed(() => props.defects.status)

/** Null follows the latest pull request. */
const chosen = ref<string | null>(null)
/** A pull request logged twice is still two points. */
const keys = computed(() => {
  const seen = new Map<string, number>()
  return points.value.map((p) => {
    const key = `${p.date} ${p.pr}`
    const times = seen.get(key) ?? 0
    seen.set(key, times + 1)
    return `${key} ${times}`
  })
})
const selected = computed(() => {
  const found = chosen.value === null ? -1 : keys.value.indexOf(chosen.value)
  return found >= 0 ? found : points.value.length - 1
})
const point = computed(() => points.value[selected.value])

const group = ref<HTMLElement>()
/** The button goes away with the answer: the focus moves to its chart first. */
function showAll() {
  group.value?.focus({ preventScroll: true })
  filters.period = 'all'
}

const list = ref<HTMLOListElement>()
const clamp = (i: number) => Math.max(0, Math.min(points.value.length - 1, i))
const select = (i: number) => (chosen.value = keys.value[clamp(i)]!)

async function move(event: KeyboardEvent, index: number) {
  const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: points.value.length - 1 }[event.key]
  if (to === undefined) return
  event.preventDefault()
  select(to)
  await nextTick()
  list.value?.querySelector<HTMLElement>(`[data-i="${clamp(to)}"]`)?.focus()
}

// The plot is drawn in percentages, so it needs no measuring.
const x = (i: number) => ((i + 0.5) / points.value.length) * 100
const y = (value: number) => (1 - value / props.max) * 100
const radius = computed(() => (points.value.length > 30 ? 2.6 : 3.5))
const diamond = computed(() => {
  const r = radius.value * 1.35
  return `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`
})
const ticks = computed(() => Array.from({ length: props.max / 2 + 1 }, (_, i) => i * 2))
const averages = computed(() =>
  points.value.flatMap((p, i) => (p.average === null ? [] : [{ i, value: p.average }])),
)
const averageLine = computed(() => averages.value.map((a) => `${x(a.i)},${props.max - a.value}`).join(' '))
/** A single average has no line to draw: it gets a dot. */
const loneAverage = computed(() => (averages.value.length === 1 ? averages.value[0]! : null))
</script>

<template>
  <div ref="group" class="agent" role="group" :aria-labelledby="`defects-${agent}`" tabindex="-1">
    <h3 :id="`defects-${agent}`">
      {{ agent }}
      <span class="status" :class="{ few: status.kind === 'few' }">
        <AppIcon :name="STATUS[status.kind].icon" />{{ STATUS[status.kind].word }}
      </span>
    </h3>
    <p v-if="status.kind === 'few'" class="averages">
      Hay {{ plural(status.count, 'pull request', 'pull requests') }} y hacen falta {{ status.needed }} para comparar.
    </p>
    <p v-else class="averages">
      <strong>{{ formatAverage(status.last / status.window) }}</strong> graves por PR en los últimos {{ status.window }},
      <strong>{{ formatAverage(status.previous / status.window) }}</strong> en los {{ status.window }} anteriores.
    </p>
    <p class="what">{{ WHAT[agent] }}</p>

    <div v-if="defects.lastDate === null" class="void">
      <p>
        {{ agent }} no ha trabajado en ningún pull request anotado{{ project === null ? '' : ' de este proyecto' }}.
      </p>
    </div>
    <div v-else-if="!point" class="void">
      <p>
        Ningún pull request de {{ agent }} en los últimos {{ PERIOD_LABEL[period] }}. El último es del
        {{ formatDate(defects.lastDate) }}.
      </p>
      <button type="button" class="link" @click="showAll">Ver todo el periodo</button>
    </div>
    <template v-else>
      <div class="plot">
        <svg class="drawing" aria-hidden="true">
          <rect class="band" x="0" :y="`${y(threshold)}%`" width="100%" :height="`${100 - y(threshold)}%`" />
          <template v-for="tick in ticks" :key="tick">
            <line class="grid" x1="0" x2="100%" :y1="`${y(tick)}%`" :y2="`${y(tick)}%`" />
            <text x="-28" :y="`${y(tick)}%`" dy="4">{{ tick }}</text>
          </template>
          <line class="limit" x1="0" x2="100%" :y1="`${y(threshold)}%`" :y2="`${y(threshold)}%`" />
          <line class="guide" :x1="`${x(selected)}%`" :x2="`${x(selected)}%`" y1="0" y2="100%" />
          <template v-for="(p, i) in points" :key="i">
            <svg v-if="p.reconstructed" :x="`${x(i)}%`" :y="`${y(seriousDefects(p.counts))}%`" class="at">
              <path class="pt rebuilt" :d="diamond" />
            </svg>
            <circle v-else class="pt" :cx="`${x(i)}%`" :cy="`${y(seriousDefects(p.counts))}%`" :r="radius" />
          </template>
          <svg :viewBox="`0 0 100 ${max}`" preserveAspectRatio="none" width="100%" height="100%" class="at">
            <polyline class="avg" :points="averageLine" vector-effect="non-scaling-stroke" />
          </svg>
          <circle v-if="loneAverage" class="avg-dot" :cx="`${x(loneAverage.i)}%`" :cy="`${y(loneAverage.value)}%`" r="3" />
          <circle class="ring" :cx="`${x(selected)}%`" :cy="`${y(seriousDefects(point.counts))}%`" :r="radius + 4" />
        </svg>
        <ol
          ref="list"
          class="hits"
          :aria-label="`Defectos graves de ${agent} por pull request. Usa las flechas para cambiar de pull request.`"
        >
          <li v-for="(p, i) in points" :key="i">
            <button
              type="button"
              class="bar"
              :data-i="i"
              :tabindex="i === selected ? 0 : -1"
              :aria-label="pointDescription(p)"
              :aria-pressed="i === selected"
              @click="select(i)"
              @focus="select(i)"
              @keydown="move($event, i)"
            ></button>
          </li>
        </ol>
      </div>
      <div class="axis" :class="{ one: points.length === 1 }">
        <span>{{ formatDate(points[0]!.date) }}</span>
        <span v-if="points.length > 1">{{ formatDate(points.at(-1)!.date) }}</span>
      </div>
      <div class="point">
        <button
          type="button"
          class="step prev"
          :aria-label="`Pull request anterior de ${agent}`"
          :aria-disabled="selected === 0"
          @click="select(selected - 1)"
        >
          <AppIcon name="chevron" />
        </button>
        <div class="body" aria-live="polite">
          <p><a :href="point.pr" target="_blank" rel="noopener noreferrer">{{ prLabel(point) }}</a></p>
          <p class="count">{{ seriousPhrase(point.counts) }}</p>
          <p class="meta">{{ breakdown(point.counts) }}</p>
          <p class="meta">{{ formatWeekdayDate(point.date) }}{{ point.reconstructed ? ', reconstruida' : '' }}</p>
          <p v-if="point.average !== null" class="meta">Media de los 10 hasta aquí: {{ formatAverage(point.average) }}</p>
        </div>
        <button
          type="button"
          class="step next"
          :aria-label="`Pull request siguiente de ${agent}`"
          :aria-disabled="selected === points.length - 1"
          @click="select(selected + 1)"
        >
          <AppIcon name="chevron" />
        </button>
      </div>
      <p v-if="status.kind === 'few' && status.count < 10" class="note">
        La línea de la media empieza en el décimo pull request.
      </p>
    </template>
  </div>
</template>
