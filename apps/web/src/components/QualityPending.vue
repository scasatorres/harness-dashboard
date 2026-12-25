<script setup lang="ts">
import { gotWorse, isFailing, isLoaded, type DefectsResponse, type LearningsResponse } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import { openAt, useKeepFocus } from '../composables/focus'
import type { ResourceHandle } from '../composables/useResource'
import { formatAverage, unloggedLabel } from '../lib/defects'
import { formatDate } from '../lib/format'
import { batchId, notesOf, times } from '../lib/learnings'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ defects: ResourceHandle<DefectsResponse>; learnings: ResourceHandle<LearningsResponse> }>()
const data = props.defects.data
const error = props.defects.error
const notes = props.learnings.data
const notesError = props.learnings.error
/** Items of a group in sight; the rest are folded. */
const SHOWN = 3

const section = ref<HTMLElement>()
useKeepFocus(section, [data, error, notes, notesError])

const loading = computed(() => (!data.value && !error.value) || (!notes.value && !notesError.value))
/** What could not be read at all. */
const missing = computed(() =>
  [
    !notes.value && notesError.value ? 'las lecciones y las rutas' : null,
    !data.value && error.value ? 'los pull requests sin anotar' : null,
  ].filter(Boolean),
)
const incomplete = computed(() => !!notes.value && notesOf(notes.value).some((n) => n.unreadable || n.skippedRows))

const AGENTS = ['coder', 'qa'] as const
const lessons = computed(() =>
  AGENTS.flatMap((agent) => (notes.value?.agents[agent].lessons ?? []).map((lesson) => ({ agent, lesson }))),
)
const failing = computed(() => lessons.value.filter((item) => isFailing(item.lesson)))
const candidates = computed(() => lessons.value.filter((item) => item.lesson.prunePrs !== null))
/** Batches that got worse, the newest first; only those the lesson list shows, so the link leads somewhere. */
const hints = computed(() =>
  AGENTS.flatMap((agent) =>
    (notes.value?.agents[agent].batches ?? [])
      .filter((b) => gotWorse(b))
      .filter((b) => lessons.value.some((i) => i.agent === agent && isLoaded(i.lesson) && i.lesson.added === b.added))
      .sort((a, b) => b.added.localeCompare(a.added))
      .map(({ added, before, after }) => ({
        agent,
        added,
        before: formatAverage(before.serious / before.prs),
        after: formatAverage(after.serious / after.prs),
      })),
  ),
)
const confirmed = computed(() => (notes.value?.routes.rows ?? []).filter((r) => r.state === 'confirmado'))
const unlogged = computed(() => data.value?.unlogged ?? [])
const items = computed(
  () => failing.value.length + confirmed.value.length + unlogged.value.length + candidates.value.length,
)
/** Without a log there is nothing to compare the pull requests with. */
const noLog = computed(() => !!data.value && !data.value.logged)

const others = (n: number) => `Ver ${n - SHOWN === 1 ? 'la otra' : `las otras ${n - SHOWN}`}`

function retry() {
  if (error.value) void props.defects.reload()
  if (notesError.value) void props.learnings.reload()
}
</script>

<template>
  <section ref="section" class="pending" aria-labelledby="pending-title" tabindex="-1">
    <div class="sh"><h2 id="pending-title">Pendiente de ti</h2></div>
    <div v-if="loading" class="loading" role="status">
      <p class="muted">Cargando lo pendiente…</p>
      <div class="skel short"></div>
      <div class="skel"></div>
    </div>
    <template v-else>
      <div v-if="missing.length" class="notice" role="alert">
        <p><strong>Puede faltar algo en esta lista:</strong> no se han podido leer {{ missing.join(' ni ') }}.</p>
        <button type="button" class="link" @click="retry">Reintentar</button>
      </div>
      <p v-if="incomplete" class="notice">
        <strong>Puede faltar algo en esta lista:</strong> hay notas o filas de aprendizajes que no se pueden leer.
        <a href="#learn-title" @click.prevent="openAt('learn-title')">Ver aprendizajes</a>
      </p>

      <details v-if="failing.length" class="pend" open>
        <summary>
          <span>Lecciones que no funcionan</span>
          <span class="num">{{ failing.length }}</span>
          <AppIcon name="chevron" />
        </summary>
        <ul class="plist">
          <li v-for="item in failing.slice(0, SHOWN)" :key="item.lesson.id">
            <a :href="`#lesson-${item.lesson.id}`" @click.prevent="openAt(`lesson-${item.lesson.id}`)">
              <span class="clamp">{{ item.lesson.text }}</span>
              <span class="why">
                {{ item.agent }}. <strong>No funciona: cámbiala o refuérzala.</strong> Se repitió el
                {{ formatDate(item.lesson.repeated!) }}.
              </span>
            </a>
          </li>
        </ul>
        <details v-if="failing.length > SHOWN" class="rest">
          <summary>{{ others(failing.length) }}</summary>
          <ul class="plist">
            <li v-for="item in failing.slice(SHOWN)" :key="item.lesson.id">
              <a :href="`#lesson-${item.lesson.id}`" @click.prevent="openAt(`lesson-${item.lesson.id}`)">
                <span class="clamp">{{ item.lesson.text }}</span>
                <span class="why">
                  {{ item.agent }}. <strong>No funciona: cámbiala o refuérzala.</strong> Se repitió el
                  {{ formatDate(item.lesson.repeated!) }}.
                </span>
              </a>
            </li>
          </ul>
        </details>
      </details>

      <details v-if="unlogged.length" class="pend" open>
        <summary>
          <span>{{ unlogged.length === 1 ? 'Pull request sin anotar' : 'Pull requests sin anotar' }}</span>
          <span class="num">{{ unlogged.length }}</span>
          <AppIcon name="chevron" />
        </summary>
        <div class="unlogged">
          <p>No {{ unlogged.length === 1 ? 'cuenta' : 'cuentan' }} en los gráficos ni en las medias.</p>
          <ul>
            <li v-for="pr in unlogged.slice(0, SHOWN)" :key="pr.url">
              <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
            </li>
          </ul>
          <details v-if="unlogged.length > SHOWN">
            <summary>Ver los otros {{ unlogged.length - SHOWN }}</summary>
            <ul>
              <li v-for="pr in unlogged.slice(SHOWN)" :key="pr.url">
                <a :href="pr.url" target="_blank" rel="noopener noreferrer">{{ unloggedLabel(pr) }}</a>
              </li>
            </ul>
          </details>
        </div>
      </details>

      <details v-if="confirmed.length" class="pend">
        <summary>
          <span>Rutas confirmadas por decidir</span>
          <span class="num">{{ confirmed.length }}</span>
          <AppIcon name="chevron" />
        </summary>
        <p class="note">¿Las conviertes en norma?</p>
        <ul class="plist">
          <li v-for="route in confirmed.slice(0, SHOWN)" :key="route.id">
            <a href="#routes-confirmado" @click.prevent="openAt('routes-confirmado')">
              <span>{{ route.situation }}</span>
              <span class="why">{{ route.route }}. {{ times(route.times) }}.</span>
            </a>
          </li>
        </ul>
        <details v-if="confirmed.length > SHOWN" class="rest">
          <summary>{{ others(confirmed.length) }}</summary>
          <ul class="plist">
            <li v-for="route in confirmed.slice(SHOWN)" :key="route.id">
              <a href="#routes-confirmado" @click.prevent="openAt('routes-confirmado')">
                <span>{{ route.situation }}</span>
                <span class="why">{{ route.route }}. {{ times(route.times) }}.</span>
              </a>
            </li>
          </ul>
        </details>
      </details>

      <details v-if="candidates.length" class="pend">
        <summary>
          <span>Lecciones para retirar o fusionar</span>
          <span class="num">{{ candidates.length }}</span>
          <AppIcon name="chevron" />
        </summary>
        <ul class="plist">
          <li v-for="item in candidates.slice(0, SHOWN)" :key="item.lesson.id">
            <a :href="`#lesson-${item.lesson.id}`" @click.prevent="openAt(`lesson-${item.lesson.id}`)">
              <span class="clamp">{{ item.lesson.text }}</span>
              <span class="why">{{ item.agent }}. {{ item.lesson.prunePrs }} pull requests sin repetirse.</span>
            </a>
          </li>
        </ul>
        <details v-if="candidates.length > SHOWN" class="rest">
          <summary>{{ others(candidates.length) }}</summary>
          <ul class="plist">
            <li v-for="item in candidates.slice(SHOWN)" :key="item.lesson.id">
              <a :href="`#lesson-${item.lesson.id}`" @click.prevent="openAt(`lesson-${item.lesson.id}`)">
                <span class="clamp">{{ item.lesson.text }}</span>
                <span class="why">{{ item.agent }}. {{ item.lesson.prunePrs }} pull requests sin repetirse.</span>
              </a>
            </li>
          </ul>
        </details>
      </details>

      <div v-if="noLog" class="empty small nolog">
        <p>
          {{ data!.skippedRows ? 'El registro de defectos no se puede leer:' : 'Sin registro de defectos' }} no se sabe qué
          pull requests faltan por anotar.
        </p>
      </div>

      <div v-if="!items && !missing.length && !incomplete && !noLog" class="empty small">
        <p><strong>Nada pendiente.</strong></p>
        <p class="muted">No hay lecciones que fallen, rutas por decidir ni pull requests sin anotar.</p>
      </div>
      <template v-for="hint in hints" :key="batchId(hint.agent, hint.added)">
        <p class="hint">
          <strong>Pista, sin decisión pendiente.</strong> Tras añadir las lecciones de {{ hint.agent }} del
          {{ formatDate(hint.added) }}, los graves por pull request pasaron de {{ hint.before }} a {{ hint.after }}. No
          señala a ninguna en concreto.
        </p>
        <p class="hint-go">
          <a :href="`#${batchId(hint.agent, hint.added)}`" @click.prevent="openAt(batchId(hint.agent, hint.added))">
            Ver la tanda de {{ hint.agent }} del {{ formatDate(hint.added) }}
          </a>
        </p>
      </template>
      <p v-if="items" class="note">El panel solo informa: estas decisiones se toman con Claude.</p>
    </template>
  </section>
</template>
