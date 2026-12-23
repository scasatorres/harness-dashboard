<script setup lang="ts">
import type { ResponseContext } from '@harness-dashboard/shared'
import { isCloud } from '../composables/session'
import { formatPercent, formatUsd, plural } from '../lib/format'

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
  <div v-if="context.skipped.lines > 0" class="notice" role="status">
    <strong>
      {{ context.skipped.lines === 1 ? 'Se ha omitido' : 'Se han omitido' }}
      {{ plural(context.skipped.lines, 'línea ilegible', 'líneas ilegibles') }} en
      {{ plural(context.skipped.sessions, 'sesión', 'sesiones') }}.
    </strong>
    Las cifras pueden quedarse cortas. Para ver cuáles, ejecuta <code>npm run collect -- --verbose</code
    ><template v-if="isCloud"> en tu Mac</template>.
  </div>
</template>
