<script setup lang="ts">
import type { DayRow } from '@harness-dashboard/shared'
import { BarChart } from 'echarts/charts'
import { GridComponent } from 'echarts/components'
import { init, use, type EChartsType } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useMedia } from '../composables/media'
import { theme } from '../composables/theme'
import { dailySeries, dayCell, dayDescription, dayTotal, type DailySeries } from '../lib/daily'
import { formatAxis, formatBarValue, formatDay } from '../lib/format'

use([BarChart, GridComponent, CanvasRenderer])

/** Plot margins in pixels, shared with the buttons laid over it. */
const PLOT = { left: 36, right: 0, top: 22, bottom: 24 }
const MAX_LABELLED = 10

const props = defineProps<{ days: DayRow[] }>()

const series = computed(() => dailySeries(props.days))
const descriptions = computed(() => props.days.map((d, i) => dayDescription(d, i, series.value)))

const canvas = ref<HTMLElement>()
const list = ref<HTMLOListElement>()
const selected = ref<string | null>(null)
const selectedIndex = computed(() => props.days.findIndex((d) => d.day === selected.value))
/** The only day in the tab order; arrows move between days. */
const current = computed(() => (selectedIndex.value >= 0 ? selectedIndex.value : props.days.length - 1))

const dark = useMedia('(prefers-color-scheme: dark)')
const narrow = useMedia('(max-width: 759px)')
let chart: EChartsType | null = null
let observer: ResizeObserver | null = null

function decal(kind: DailySeries['kind'], color: string) {
  const base = { color, backgroundColor: 'transparent' }
  if (kind === 'sonnet') {
    return { ...base, symbol: 'rect', rotation: Math.PI / 4, dashArrayX: [1, 0], dashArrayY: [1, 5] }
  }
  if (kind === 'haiku') return { ...base, symbol: 'circle', symbolSize: 0.8, dashArrayX: [3, 3], dashArrayY: [3, 3] }
  if (kind === 'other') return { ...base, symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [1, 4] }
  if (kind === 'unattributed') {
    return { ...base, symbol: 'rect', rotation: -Math.PI / 4, dashArrayX: [1, 0], dashArrayY: [2, 3] }
  }
  return undefined
}

function render() {
  if (!chart) return
  const style = getComputedStyle(document.documentElement)
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim()
  const color = {
    opus: token('opus'),
    sonnet: token('sonnet'),
    haiku: token('haiku'),
    other: token('ink'),
    unattributed: token('none'),
  }
  const text = { color: token('muted'), fontSize: narrow.value ? 10.5 : 12, fontFamily: token('sans') }
  const labelled = props.days.length <= MAX_LABELLED
  // A week fits on a phone only with weekday and number on two lines.
  const stacked = narrow.value && props.days.length <= 7

  chart.setOption(
    {
      animation: false,
      grid: { ...PLOT, bottom: stacked ? 38 : PLOT.bottom, outerBoundsMode: 'none' },
      xAxis: {
        type: 'category',
        data: props.days.map((d) => (stacked ? formatDay(d.day).replace(' ', '\n') : formatDay(d.day))),
        axisLabel: stacked ? { ...text, interval: 0, lineHeight: 13 } : { ...text, hideOverlap: true },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: token('line') } },
      },
      yAxis: {
        type: 'value',
        splitNumber: 2,
        axisLabel: { ...text, formatter: formatAxis },
        splitLine: { lineStyle: { color: token('line') } },
      },
      series: [
        ...series.value.map((s) => ({
          type: 'bar',
          stack: 'cost',
          barMaxWidth: 72,
          // Null draws nothing: an empty bar would still paint its border over the axis.
          data: s.values.map((v) => v || null),
          itemStyle: {
            color: color[s.kind],
            decal: decal(s.kind, token('bg')),
            borderColor: token('bg'),
            borderWidth: props.days.length > 40 ? 0 : 1,
          },
        })),
        // An empty segment on top of the stack carries the day's total.
        {
          type: 'bar',
          stack: 'cost',
          data: props.days.map((d) => ({ value: 0, label: { show: labelled && (d.costUsd ?? 0) > 0 } })),
          label: {
            show: labelled,
            position: 'top',
            ...text,
            color: token('ink'),
            formatter: (p: { dataIndex: number }) => formatBarValue(props.days[p.dataIndex]!.costUsd!),
          },
        },
      ],
    },
    { notMerge: true },
  )
}

async function move(event: KeyboardEvent, index: number) {
  const last = props.days.length - 1
  const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[event.key]
  if (to === undefined) return
  event.preventDefault()
  const target = Math.min(last, Math.max(0, to))
  selected.value = props.days[target]!.day
  await nextTick()
  // By day: a v-for ref array does not keep the order of the list.
  list.value?.querySelector<HTMLElement>(`[data-day="${selected.value}"]`)?.focus()
}

onMounted(() => {
  chart = init(canvas.value!)
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(canvas.value!)
  render()
})
onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.dispose()
})
watch([() => props.days, theme, dark, narrow], () => void nextTick(render))
</script>

<template>
  <div class="legend">
    <template v-for="s in series" :key="s.key">
      <span class="model" :class="`m-${s.kind}`" :title="s.key === 'unattributed' ? undefined : s.key">
        <i aria-hidden="true"></i>{{ s.name }}
      </span>
    </template>
  </div>

  <div class="chart">
    <div ref="canvas" class="canvas" aria-hidden="true"></div>
    <ol
      ref="list"
      class="days"
      aria-label="Coste por día. Usa las flechas para cambiar de día."
      :style="{ left: `${PLOT.left}px`, right: `${PLOT.right}px` }"
    >
      <li v-for="(day, i) in days" :key="day.day">
        <button
          type="button"
          class="bar"
          :data-day="day.day"
          :tabindex="i === current ? 0 : -1"
          :aria-label="descriptions[i]"
          :aria-pressed="day.day === selected"
          @click="selected = day.day"
          @focus="selected = day.day"
          @mouseenter="selected = day.day"
          @keydown="move($event, i)"
        ></button>
      </li>
    </ol>
  </div>
  <p class="tip" aria-live="polite">
    {{ selectedIndex >= 0 ? descriptions[selectedIndex] : 'Cifras en US$. Pulsa o enfoca un día para ver su desglose.' }}
  </p>

  <details class="astable">
    <summary>Ver como tabla</summary>
    <div class="scroll" tabindex="0" role="region" aria-label="Tabla por día">
      <table class="plain">
        <caption class="vh">Coste equivalente por día y modelo</caption>
        <thead>
          <tr>
            <th scope="col">Día</th>
            <th v-for="s in series" :key="s.key" scope="col">{{ s.name }}</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(day, i) in days" :key="day.day">
            <th scope="row">{{ formatDay(day.day) }}</th>
            <td v-for="s in series" :key="s.key">{{ dayCell(day, s, i) }}</td>
            <td>{{ dayTotal(day) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>
