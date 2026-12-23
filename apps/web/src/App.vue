<script setup lang="ts">
import type { MetaResponse } from '@harness-dashboard/shared'
import { nextTick, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SyncNote from './components/SyncNote.vue'
import { META } from './composables/meta'
import { THEME_LABEL, cycleTheme, theme } from './composables/theme'
import { useResource } from './composables/useResource'
import { SECTIONS } from './router'

const meta = useResource<MetaResponse>('/api/meta')
provide(META, meta)
const metaData = meta.data

const route = useRoute()
const main = ref<HTMLElement>()

watch(
  () => route.meta.section,
  async (section, previous) => {
    const title = SECTIONS.find((s) => s.path === section)?.title
    document.title = title ? `${title} · harness-dashboard` : 'harness-dashboard'
    // Not on first load: focus stays at the top of the document.
    if (previous === undefined) return
    await nextTick()
    main.value?.focus({ preventScroll: true })
  },
  { immediate: true },
)
</script>

<template>
  <a class="skip" href="#main" @click.prevent="main?.focus()">Saltar al contenido</a>
  <header class="top">
    <div class="wrap">
      <RouterLink class="brand" to="/">harness-dashboard</RouterLink>
      <nav aria-label="Secciones">
        <RouterLink
          v-for="section in SECTIONS"
          :key="section.path"
          v-slot="{ href, navigate }"
          :to="section.path"
          custom
        >
          <a :href="href" :aria-current="route.meta.section === section.path ? 'page' : undefined" @click="navigate">
            {{ section.title }}
          </a>
        </RouterLink>
      </nav>
      <button type="button" class="theme" @click="cycleTheme">Tema: {{ THEME_LABEL[theme] }}</button>
    </div>
  </header>
  <main id="main" ref="main" class="wrap" tabindex="-1">
    <SyncNote :synced-at="metaData?.syncedAt" />
    <RouterView />
  </main>
</template>
