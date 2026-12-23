<script setup lang="ts">
import type { QuotaResponse } from '@harness-dashboard/shared'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { formatDateTime } from '../lib/format'
import { readingAge, windowAt } from '../lib/quota'
import QuotaWindow from './QuotaWindow.vue'

const props = defineProps<{ quota: QuotaResponse }>()

// The deployed copy asks seldom, so the countdowns move on their own.
const clock = ref(Date.now())
const received = ref(Date.now())
watch(
  () => props.quota,
  () => (clock.value = received.value = Date.now()),
)
const timer = setInterval(() => (clock.value = Date.now()), 30_000)
onScopeDispose(() => clearInterval(timer))

const now = computed(() => props.quota.now + Math.max(0, Math.floor((clock.value - received.value) / 1000)))
const fiveHour = computed(() => windowAt(props.quota.fiveHour, now.value))
const sevenDay = computed(() => windowAt(props.quota.sevenDay, now.value))

const readAt = computed(() => {
  const times = [fiveHour.value, sevenDay.value].flatMap((w) => (w.status === 'current' ? [w.readAt] : []))
  return times.length ? Math.max(...times) : null
})
</script>

<template>
  <section aria-labelledby="quota-title" class="quota">
    <div class="sh">
      <h2 id="quota-title">Cuota de la cuenta</h2>
      <p v-if="readAt !== null" class="muted">
        Lectura {{ readingAge(readAt, now) }} ({{ formatDateTime(new Date(readAt * 1000).toISOString()) }})
      </p>
    </div>
    <div class="windows">
      <QuotaWindow window="fiveHour" :state="fiveHour" :now="now" />
      <QuotaWindow window="sevenDay" :state="sevenDay" :now="now" />
    </div>
    <p class="note">La cuota es de toda la cuenta: los filtros de abajo no la cambian.</p>
  </section>
</template>
