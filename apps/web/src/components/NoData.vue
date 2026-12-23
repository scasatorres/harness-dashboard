<script setup lang="ts">
import { ref } from 'vue'
import { useMeta } from '../composables/meta'
import { isCloud } from '../composables/session'

// Only the deployed copy needs to know whether anything has arrived.
const meta = isCloud.value ? useMeta() : null
const command = `HARNESS_DASHBOARD_SYNC_URL=${window.location.origin} npm run sync`
const copied = ref('')

async function copy() {
  try {
    await navigator.clipboard.writeText(command)
    copied.value = 'Orden copiada.'
  } catch {
    copied.value = 'No se ha podido copiar: selecciona la orden.'
  }
}
const reload = () => window.location.reload()
</script>

<template>
  <div v-if="!meta" class="empty">
    <h2>Todavía no hay sesiones</h2>
    <p>
      El panel lee los registros de Claude Code de este equipo. Usa Claude Code y las cifras aparecerán en la
      siguiente recogida, como mucho un minuto después.
    </p>
  </div>
  <div v-else-if="meta.data.value?.syncedAt === null" class="empty">
    <h2>Todavía no ha llegado ningún dato</h2>
    <p>Esta copia muestra lo que envía tu Mac. Para hacer el primer envío:</p>
    <ol class="steps">
      <li>Guarda en el Mac el token de envío, como explica «Copia en la nube» en el <code>README.md</code>.</li>
      <li>
        En la carpeta del proyecto, ejecuta:
        <pre tabindex="0" aria-label="Orden para enviar los datos"><code>{{ command }}</code></pre>
        <button type="button" class="btn plainbtn" @click="copy">Copiar orden</button>
        {{ ' ' }}<span role="status" class="note">{{ copied }}</span>
      </li>
    </ol>
    <p>Cuando termine el envío, pulsa «Comprobar ahora».</p>
    <button type="button" class="btn" @click="reload">Comprobar ahora</button>
  </div>
  <div v-else class="empty">
    <h2>Todavía no hay sesiones</h2>
    <p>
      Tu Mac ya ha enviado datos, pero ninguna sesión. Usa Claude Code en él y ejecuta <code>npm run sync</code>.
    </p>
  </div>
</template>
