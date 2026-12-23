<script setup lang="ts">
import type { QuotaResponse } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { formatDateTime } from '../lib/format'
import { readingAge } from '../lib/quota'
import QuotaWindow from './QuotaWindow.vue'

const props = defineProps<{ quota: QuotaResponse }>()

const readAt = computed(() => {
  const times = [props.quota.fiveHour, props.quota.sevenDay].flatMap((w) => (w.status === 'current' ? [w.readAt] : []))
  return times.length ? Math.max(...times) : null
})
</script>

<template>
  <section aria-labelledby="quota-title" class="quota">
    <div class="sh">
      <h2 id="quota-title">Cuota de la cuenta</h2>
      <p v-if="readAt !== null" class="muted">
        Lectura {{ readingAge(readAt, quota.now) }} ({{ formatDateTime(new Date(readAt * 1000).toISOString()) }})
      </p>
    </div>
    <div class="windows">
      <QuotaWindow window="fiveHour" :state="quota.fiveHour" :now="quota.now" />
      <QuotaWindow window="sevenDay" :state="quota.sevenDay" :now="quota.now" />
    </div>
    <p class="note">La cuota es de toda la cuenta: los filtros de abajo no la cambian.</p>
  </section>
</template>
