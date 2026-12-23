<script setup lang="ts">
defineProps<{ loaded: boolean; error: Error | null }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="!loaded && error" role="alert" class="empty">
    <h2>No se han podido leer los datos</h2>
    <p>El panel no responde en este equipo. Comprueba que sigue arrancado y vuelve a intentarlo.</p>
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
    <button type="button" class="link" @click="$emit('retry')">Reintentar</button>
  </div>
</template>
