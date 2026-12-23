<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AccessScreen from './components/AccessScreen.vue'
import AppIcon from './components/AppIcon.vue'
import PanelMain from './components/PanelMain.vue'
import UserMenu from './components/UserMenu.vue'
import { useFiltersInUrl, withCurrentFilters } from './composables/filters'
import { checkSession, session } from './composables/session'
import { SECTIONS } from './router'

useFiltersInUrl()
const route = useRoute()
const main = ref<HTMLElement>()

const signedIn = computed(() => session.status === 'local' || session.status === 'signed-in')
const section = computed(() => SECTIONS.find((s) => s.path === route.meta.section))
const retrying = ref(false)

async function retry() {
  retrying.value = true
  await checkSession()
  retrying.value = false
}

void checkSession()

watch(
  [() => section.value?.title, () => session.status],
  ([title, status], [previousTitle, previousStatus]) => {
    const name = status === 'signed-out' ? 'Entrar' : title
    document.title = name ? `${name} · harness-dashboard` : 'harness-dashboard'
    // Not on first load: focus stays at the top of the document.
    // Signing in replaces the screen that held the focus, though the section stays.
    const enteredPanel = previousStatus === 'signed-out' && status === 'signed-in'
    if (previousTitle === undefined || (title === previousTitle && !enteredPanel)) return
    void nextTick(() => main.value?.focus({ preventScroll: true }))
  },
  { immediate: true },
)
</script>

<template>
  <a class="skip" href="#main" @click.prevent="main?.focus()">Saltar al contenido</a>
  <header class="top">
    <div class="wrap">
      <RouterLink class="brand" :to="withCurrentFilters('/')">harness-dashboard</RouterLink>
      <nav v-if="signedIn || session.status === 'unreachable'" aria-label="Secciones">
        <RouterLink v-for="item in SECTIONS" :key="item.path" v-slot="{ href, navigate }" :to="withCurrentFilters(item.path)" custom>
          <a :href="href" :aria-current="route.meta.section === item.path ? 'page' : undefined" @click="navigate">
            <AppIcon :name="item.name" />
            <span>{{ item.title }}</span>
          </a>
        </RouterLink>
      </nav>
      <!-- Once in, PanelMain fills this: the data and the session are its own. -->
      <div id="header-tools" class="tools">
        <UserMenu v-if="!signedIn" />
      </div>
    </div>
  </header>
  <main id="main" ref="main" class="wrap" tabindex="-1">
    <PanelMain v-if="signedIn" />
    <AccessScreen v-else-if="session.status === 'signed-out'" />
    <template v-else-if="session.status === 'unreachable'">
      <h1>{{ section?.title }}</h1>
      <div role="alert" class="empty">
        <h2>No se puede conectar con el panel</h2>
        <p>
          Comprueba tu conexión a internet y vuelve a intentarlo. Si la conexión funciona, revisa que el servidor donde
          desplegaste el panel esté en marcha.
        </p>
        <button type="button" class="btn" :disabled="retrying" @click="retry">Reintentar</button>
      </div>
    </template>
    <div v-else role="status" class="wait first"><span class="spin" aria-hidden="true"></span>Comprobando tu sesión…</div>
  </main>
</template>
