<script setup lang="ts">
import type { DefectsResponse } from '@harness-dashboard/shared'
import { ref } from 'vue'
import { useKeepFocus } from '../composables/focus'
import type { ResourceHandle } from '../composables/useResource'
import { unloggedLabel } from '../lib/defects'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ defects: ResourceHandle<DefectsResponse> }>()
const data = props.defects.data
const error = props.defects.error
/** Unlogged pull requests in sight; the rest are folded. */
const SHOWN = 3

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error])
</script>

<template>
  <section ref="section" class="pending" aria-labelledby="pending-title" tabindex="-1">
    <div class="sh"><h2 id="pending-title">Pendiente de ti</h2></div>
    <div v-if="!data && error" class="notice" role="alert">
      <p><strong>Puede faltar algo en esta lista:</strong> no se han podido leer los pull requests sin anotar.</p>
      <button type="button" class="link" @click="defects.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data" class="loading" role="status">
      <p class="muted">Cargando lo pendiente…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <!-- Without a log there is nothing to compare the pull requests with. -->
    <div v-else-if="!data.logged" class="empty small">
      <p>
        {{ data.skippedRows ? 'El registro de defectos no se puede leer:' : 'Sin registro de defectos' }} no se sabe qué
        pull requests faltan por anotar.
      </p>
    </div>
    <div v-else-if="data.unlogged.length === 0" class="empty small">
      <p><strong>Nada pendiente.</strong></p>
      <p class="muted">No hay pull requests sin anotar.</p>
    </div>
    <template v-else>
      <details class="pend" open>
        <summary>
          <span>{{ data.unlogged.length === 1 ? 'Pull request sin anotar' : 'Pull requests sin anotar' }}</span>
          <span class="num">{{ data.unlogged.length }}</span>
          <AppIcon name="chevron" />
        </summary>
        <div class="unlogged">
          <p>No {{ data.unlogged.length === 1 ? 'cuenta' : 'cuentan' }} en los gráficos ni en las medias.</p>
          <ul>
            <li v-for="pr in data.unlogged.slice(0, SHOWN)" :key="pr.url">
              <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
            </li>
          </ul>
          <details v-if="data.unlogged.length > SHOWN">
            <summary>Ver los otros {{ data.unlogged.length - SHOWN }}</summary>
            <ul>
              <li v-for="pr in data.unlogged.slice(SHOWN)" :key="pr.url">
                <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
              </li>
            </ul>
          </details>
        </div>
      </details>
      <p class="note">El panel solo informa: estas decisiones se toman con Claude.</p>
    </template>
  </section>
</template>
