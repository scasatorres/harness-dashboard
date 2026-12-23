<script setup lang="ts">
import { formatDateTime } from '../lib/format'

/** Undefined on the local panel; null before the first delivery. */
defineProps<{ syncedAt: string | null | undefined }>()
</script>

<template>
  <p v-if="syncedAt !== undefined" class="hidden-note">
    Última sincronización: {{ syncedAt === null ? 'todavía ninguna' : formatDateTime(syncedAt) }}.
  </p>
</template>
