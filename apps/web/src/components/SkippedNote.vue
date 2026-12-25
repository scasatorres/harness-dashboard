<script setup lang="ts">
import type { ResponseContext } from '@harness-dashboard/shared'
import { isCloud } from '../composables/session'
import { plural } from '../lib/format'

defineProps<{ skipped: ResponseContext['skipped'] }>()
</script>

<template>
  <div v-if="skipped.lines > 0" class="notice" role="status">
    <strong>
      {{ skipped.lines === 1 ? 'Se ha omitido' : 'Se han omitido' }}
      {{ plural(skipped.lines, 'línea ilegible', 'líneas ilegibles') }} en
      {{ plural(skipped.sessions, 'sesión', 'sesiones') }}.
    </strong>
    Las cifras pueden quedarse cortas. Para ver cuáles, ejecuta <code>npm run collect -- --verbose</code
    ><template v-if="isCloud"> en tu Mac</template>.
  </div>
</template>
