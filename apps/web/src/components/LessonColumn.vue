<script setup lang="ts">
import { LESSON_CAP, type AgentLessons, type LearningAgent } from '@harness-dashboard/shared'
import { computed } from 'vue'
import { filters } from '../composables/filters'
import { formatDate } from '../lib/format'
import { lessonBatches } from '../lib/learnings'
import LessonItem from './LessonItem.vue'

const props = defineProps<{ agent: LearningAgent; notes: AgentLessons }>()
const parts = computed(() => lessonBatches(props.notes.lessons))
const title = (added: string | null) => (added ? `Añadidas el ${formatDate(added)}` : 'Sin fecha de alta')
</script>

<template>
  <div role="group" :aria-labelledby="`lessons-${agent}`">
    <h4 :id="`lessons-${agent}`">{{ agent }}</h4>
    <!-- A note never read, or with no readable row, has no count: it is not 0. -->
    <p v-if="!notes.read || (!notes.known && notes.skippedRows)" class="notice">
      La nota <code>{{ agent }}.md</code> no se puede leer.
    </p>
    <template v-else>
      <div class="slots" aria-hidden="true">
        <i
          v-for="place in LESSON_CAP"
          :key="place"
          :class="{ bad: place <= notes.failing, on: place > notes.failing && place <= notes.loaded }"
        ></i>
      </div>
      <p class="slotnote">
        <strong>{{ notes.loaded }} activas de {{ LESSON_CAP }}</strong
        ><template v-if="notes.loaded > LESSON_CAP">, por encima del tope</template
        ><template v-if="notes.failing"
          >, {{ notes.failing }} {{ notes.failing === 1 ? 'no funciona (rayada)' : 'no funcionan (rayadas)' }}</template
        >.
      </p>
      <div v-if="!notes.lessons.length" class="empty small">
        <template v-if="notes.known">
          <p>Ninguna lección de {{ agent }} se ha visto en este proyecto.</p>
          <button type="button" class="link" @click="filters.project = null">Ver todos los proyectos</button>
        </template>
        <p v-else>{{ agent }} no tiene lecciones todavía.</p>
      </div>
      <template v-for="batch in parts.first" :key="batch.added ?? ''">
        <h5 class="batch">{{ title(batch.added) }} <span class="muted">({{ batch.count }})</span></h5>
        <ul class="items">
          <LessonItem v-for="lesson in batch.lessons" :key="lesson.id" :lesson="lesson" />
        </ul>
      </template>
      <details v-if="parts.folded" class="rest">
        <summary>Ver {{ parts.folded === 1 ? 'la otra' : `las otras ${parts.folded}` }} de {{ agent }}</summary>
        <template v-for="batch in parts.rest" :key="batch.added ?? ''">
          <h5 v-if="batch.titled" class="batch">{{ title(batch.added) }} <span class="muted">({{ batch.count }})</span></h5>
          <ul class="items">
            <LessonItem v-for="lesson in batch.lessons" :key="lesson.id" :lesson="lesson" />
          </ul>
        </template>
      </details>
      <details v-if="parts.retired.length" class="rest">
        <summary>Retiradas de {{ agent }} ({{ parts.retired.length }})</summary>
        <ul class="items">
          <LessonItem v-for="lesson in parts.retired" :key="lesson.id" :lesson="lesson" />
        </ul>
      </details>
    </template>
  </div>
</template>
