<script setup lang="ts">
import type { ResponseContext } from '@harness-dashboard/shared'
import { formatPercent, formatUsd, plural } from '../lib/format'
import SkippedNote from './SkippedNote.vue'

defineProps<{ context: ResponseContext }>()
</script>

<template>
  <p v-if="context.tests.sessions > 0" class="hidden-note">
    <template v-if="context.tests.included">
      Incluidas {{ plural(context.tests.sessions, 'sesión de prueba', 'sesiones de prueba') }},
      {{ formatUsd(context.tests.costUsd) }}<template v-if="context.filters.project"> en todos los proyectos</template>.
    </template>
    <template v-else>
      Ocultas {{ plural(context.tests.sessions, 'sesión de prueba', 'sesiones de prueba')
      }}<template v-if="context.filters.project"> (de todos los proyectos)</template>:
      {{ formatUsd(context.tests.costUsd) }} de coste equivalente, el
      {{ formatPercent(context.tests.sharePercentage) }} del total con ellas.
    </template>
  </p>
  <SkippedNote :skipped="context.skipped" />
</template>
