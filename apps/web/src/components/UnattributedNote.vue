<script setup lang="ts">
import { formatUsd } from '../lib/format'

/** `list`: under the session list, where no total is on screen. */
defineProps<{ usd: number; list?: boolean }>()
</script>

<template>
  <p v-if="usd > 0" class="note">
    {{ list ? 'Del coste del periodo' : 'De este total' }}, {{ formatUsd(usd) }} no los asigna Claude Code a ningún
    agente.<slot />
  </p>
</template>
