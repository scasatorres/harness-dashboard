<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { session, signIn } from '../composables/session'
import { renderGoogleButton } from '../lib/google'

const button = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const google = ref<'loading' | 'ready' | 'blocked'>('loading')
const entering = ref(false)
const problem = ref<'account' | 'failed' | 'offline' | null>(null)
const rejected = ref('')

const title = computed(() => {
  if (problem.value === 'account') return 'Esta cuenta no tiene acceso'
  return session.reason === 'expired' ? 'La sesión ha caducado' : 'Entra para ver tu panel'
})

async function enter(credential: string) {
  entering.value = true
  problem.value = null
  const answer = await signIn(credential)
  entering.value = false
  if (answer.status === 'ok') return
  if (answer.status === 'account') rejected.value = answer.email
  problem.value = answer.status
}

async function draw() {
  google.value = 'loading'
  try {
    await renderGoogleButton(button.value!, session.clientId, enter)
    google.value = 'ready'
  } catch {
    google.value = 'blocked'
  }
}

// A new heading is read out.
watch(title, async () => {
  await nextTick()
  heading.value?.focus({ preventScroll: true })
})

onMounted(async () => {
  // Arriving from the panel (expired or closed), its focused control is gone; on first load there is no reason.
  if (session.reason) heading.value?.focus({ preventScroll: true })
  await draw()
})
</script>

<template>
  <div class="access">
    <h1 ref="heading" tabindex="-1">{{ title }}</h1>
    <template v-if="problem === 'account'">
      <p role="alert">
        Has entrado con <strong class="mail">{{ rejected }}</strong>. Este panel solo admite la cuenta autorizada.
      </p>
      <p>Pulsa el botón y elige la otra cuenta en la ventana de Google.</p>
    </template>
    <p v-else-if="session.reason === 'expired'" class="lead">
      Vuelve a entrar con tu cuenta de Google para seguir donde estabas.
    </p>
    <p v-else class="lead">Solo puede entrar la cuenta de Google autorizada en este panel.</p>

    <p v-if="session.reason === 'closed' && !problem" role="status" class="done">Has cerrado la sesión.</p>
    <div v-if="problem === 'failed'" role="alert" class="notice">
      <strong>No se ha podido iniciar la sesión.</strong> Pulsa el botón para probar otra vez. Si se repite, revisa los
      registros del servidor.
    </div>
    <div v-if="problem === 'offline'" role="alert" class="notice">
      <strong>No se puede conectar con el panel.</strong> Comprueba tu conexión a internet y pulsa el botón otra vez.
    </div>

    <div class="slot">
      <!-- Google draws here: it must stay in the page while hidden. -->
      <div v-show="google === 'ready' && !entering" ref="button" class="gsi"></div>
      <div v-if="entering" role="status" class="wait"><span class="spin" aria-hidden="true"></span>Comprobando tu cuenta…</div>
      <div v-else-if="google === 'loading'" role="status" class="wait ghost">Cargando el botón de Google…</div>
      <div v-else-if="google === 'blocked'" role="alert" class="blocked">
        <p class="notice">
          <strong>No se ha podido cargar el acceso de Google.</strong> Comprueba tu conexión. Si usas un bloqueador de
          contenido, permite <code>accounts.google.com</code>.
        </p>
        <button type="button" class="btn" @click="draw">Reintentar</button>
      </div>
    </div>
  </div>
</template>
