<script setup lang="ts">
import { isCloud } from '../composables/session'

defineProps<{ loaded: boolean; error: Error | null }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="!loaded && error" role="alert" class="empty">
    <template v-if="isCloud">
      <h2>No se puede conectar con el panel</h2>
      <p>
        Comprueba tu conexión a internet y vuelve a intentarlo. Si la conexión funciona, revisa que el servidor donde
        desplegaste el panel esté en marcha.
      </p>
    </template>
    <template v-else>
      <h2>No se han podido leer los datos</h2>
      <p>El panel no responde en este equipo. Comprueba que sigue arrancado y vuelve a intentarlo.</p>
    </template>
    <button type="button" class="btn" @click="$emit('retry')">Reintentar</button>
  </div>
  <div v-else-if="!loaded" role="status" class="loading">
    <p>Leyendo los resúmenes de sesión…</p>
    <div class="skel"></div>
    <div class="skel short"></div>
    <div class="skel"></div>
  </div>
  <div v-else-if="error" role="alert" class="notice">
    <strong>No se han podido actualizar los datos.</strong> Se muestran los últimos leídos.
    <template v-if="isCloud">Comprueba tu conexión.</template>
    <button type="button" class="link" @click="$emit('retry')">Reintentar</button>
  </div>
</template>
