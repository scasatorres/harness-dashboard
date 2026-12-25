<script setup lang="ts">
import type { LearningsResponse } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import { filters } from '../composables/filters'
import { useKeepFocus } from '../composables/focus'
import { useMeta } from '../composables/meta'
import { isCloud } from '../composables/session'
import type { ResourceHandle } from '../composables/useResource'
import { formatInt, plural } from '../lib/format'
import { ROUTE_GROUPS, notesOf } from '../lib/learnings'
import AppIcon from './AppIcon.vue'
import LessonColumn from './LessonColumn.vue'

/** Owned by the screen, which also takes the pending items from it. */
const props = defineProps<{ learnings: ResourceHandle<LearningsResponse> }>()
const meta = useMeta()
const data = props.learnings.data
const error = props.learnings.error
const AGENTS = ['coder', 'qa'] as const

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error])

const notes = computed(() => (data.value ? notesOf(data.value) : []))
/** Those that show what was read before; one never read is announced where its rows would be. */
const unreadable = computed(() => notes.value.filter((n) => n.unreadable && n.read))
const skipped = computed(() => notes.value.filter((n) => n.skippedRows))
const skippedCount = computed(() => skipped.value.reduce((sum, n) => sum + n.skippedRows, 0))
const none = computed(() => notes.value.every((n) => n.read && !n.unreadable && !n.known && !n.skippedRows))
const groups = computed(() =>
  ROUTE_GROUPS.map(([state, title]) => ({
    state,
    title,
    rows: (data.value?.routes.rows ?? []).filter((r) => r.state === state).sort((a, b) => b.times - a.times),
  })).filter((g) => g.rows.length),
)
const folder = computed(() =>
  meta.data.value?.vaultAvailable ? 'la carpeta Aprendizajes de tu vault' : '~/.config/claude-harness/',
)
</script>

<template>
  <section ref="section" class="learnings" aria-labelledby="learn-title" tabindex="-1">
    <div class="sh"><h2 id="learn-title" tabindex="-1">Aprendizajes en curso</h2></div>

    <div v-if="!data && error" class="notice" role="alert">
      <p><strong>No se han podido leer las lecciones ni las rutas.</strong> El resto de Calidad no cambia.</p>
      <button type="button" class="link" @click="learnings.reload()">Reintentar</button>
    </div>
    <div v-else-if="!data" class="loading" role="status">
      <p class="muted">Cargando los aprendizajes…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <template v-else>
      <div v-if="error" class="notice" role="alert">
        <strong>No se han podido actualizar los aprendizajes.</strong> Se muestran los últimos leídos.
        <button type="button" class="link" @click="learnings.reload()">Reintentar</button>
      </div>
      <div v-if="none" class="empty">
        <p><strong>Todavía no hay notas de aprendizajes.</strong></p>
        <p>
          Claude apunta una lección cuando coder o qa fallan en algo que pueden repetir, y una ruta cuando ve qué camino
          funciona ante una situación. Se guardan en la carpeta <code>Aprendizajes</code> de tu vault o, sin vault, en
          <code>~/.config/claude-harness/</code>.
        </p>
        <p v-if="isCloud">Llega a esta copia con el siguiente envío desde tu Mac.</p>
      </div>
      <template v-else>
        <p class="note">
          Es el estado de ahora: el periodo no se aplica. El filtro de proyecto muestra lo visto en ese proyecto; el
          recuento sobre 20 es siempre el total, y las sugerencias y sus cifras de antes y después se calculan con todos los proyectos.
        </p>
        <p v-for="note in unreadable" :key="note.file" class="notice">
          <strong>La nota <code>{{ note.file }}</code> no se puede leer</strong>: se muestra lo último leído.
        </p>
        <p v-if="skippedCount" class="notice">
          <strong>
            {{ plural(skippedCount, 'fila de las notas de aprendizajes no se puede leer', 'filas de las notas de aprendizajes no se pueden leer') }}
          </strong>
          y no {{ skippedCount === 1 ? 'cuenta' : 'cuentan' }}. Revisa
          <template v-for="(note, i) in skipped" :key="note.file">
            <template v-if="i">, </template><code>{{ note.file }}</code> ({{ formatInt(note.skippedRows) }})
          </template>
          <!-- The cloud copy does not know where the notes are on the Mac. -->
          {{ isCloud ? 'en tu Mac' : `en ${folder}` }}.
        </p>

        <div class="sh"><h3>Lecciones</h3></div>
        <div class="cols">
          <LessonColumn v-for="agent in AGENTS" :key="agent" :agent="agent" :notes="data.agents[agent]" />
        </div>

        <div class="sh"><h3 id="routes-title" tabindex="-1">Rutas del router</h3></div>
        <p v-if="!data.routes.read || (!data.routes.known && data.routes.skippedRows)" class="notice">
          La nota <code>Enrutado.md</code> no se puede leer.
        </p>
        <div v-else-if="!data.routes.rows.length" class="empty small">
          <template v-if="data.routes.known">
            <p><strong>Ninguna ruta se ha visto en este proyecto.</strong></p>
            <button type="button" class="link" @click="filters.project = null">Ver todos los proyectos</button>
          </template>
          <template v-else>
            <p><strong>Todavía no hay rutas anotadas.</strong></p>
            <p>Aparecen cuando Claude apunta qué camino tomó ante una situación y cómo salió.</p>
            <p v-if="isCloud">Llega a esta copia con el siguiente envío desde tu Mac.</p>
          </template>
        </div>
        <template v-else>
          <p class="what">
            Qué camino tomó Claude ante cada situación y cómo salió.
            {{ plural(data.routes.rows.length, 'ruta', 'rutas') }}.
          </p>
          <details
            v-for="group in groups"
            :id="`routes-${group.state}`"
            :key="group.state"
            class="routes"
            :open="group.state === 'confirmado'"
          >
            <summary>
              <span>{{ group.title }}</span>
              <span class="num">{{ group.rows.length }}</span>
              <AppIcon name="chevron" />
            </summary>
            <table class="data">
              <caption class="vh">{{ group.title }}</caption>
              <thead>
                <tr>
                  <th scope="col">Situación</th>
                  <th scope="col">Ruta</th>
                  <th scope="col">Resultado</th>
                  <th scope="col" class="n">Veces</th>
                  <th scope="col">Proyectos</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in group.rows" :key="row.id">
                  <th scope="row">{{ row.situation }}</th>
                  <td data-l="Ruta">{{ row.route }}</td>
                  <td data-l="Resultado">{{ row.result || 'sin anotar' }}</td>
                  <td data-l="Veces" class="n">{{ formatInt(row.times) }}</td>
                  <td data-l="Proyectos">{{ row.projects.join(', ') || 'sin anotar' }}</td>
                </tr>
              </tbody>
            </table>
          </details>
        </template>
      </template>
    </template>
  </section>
</template>
