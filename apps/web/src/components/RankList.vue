<script setup lang="ts">
import { computed } from 'vue'
import { formatPercent, formatUsd } from '../lib/format'

const props = defineProps<{ items: { name: string; costUsd: number; share: number | null; style?: string }[] }>()
const top = computed(() => Math.max(...props.items.map((i) => i.costUsd), 0))
const width = (cost: number) => (top.value === 0 ? 0 : (cost / top.value) * 100)
</script>

<template>
  <ol class="rank">
    <li v-for="item in items" :key="item.name">
      <span class="rn">{{ item.name }}</span>
      <span class="rv">
        {{ formatUsd(item.costUsd) }}
        <span class="muted">{{ item.share === null ? '' : formatPercent(item.share) }}</span>
      </span>
      <span class="rb" aria-hidden="true">
        <i :class="item.style ?? 's-ink'" :style="{ width: `${width(item.costUsd)}%` }"></i>
      </span>
    </li>
  </ol>
</template>
