<script setup lang="ts">
import { isFailing, type LearningAgent } from '@harness-dashboard/shared'
import { formatDate, formatInt } from '../lib/format'
import { times, type ShownLesson } from '../lib/learnings'
import AppIcon from './AppIcon.vue'

defineProps<{ lesson: ShownLesson; agent: LearningAgent }>()
</script>

<template>
  <li :class="{ bad: isFailing(lesson) }">
    <details :id="`lesson-${lesson.id}`" class="lesson">
      <summary>
        <span class="clamp">{{ lesson.text }}</span>
        <span class="facts">
          <span class="tag" :class="lesson.state">{{ lesson.state[0]!.toUpperCase() + lesson.state.slice(1) }}</span>
          <span v-if="lesson.scope">{{ lesson.scope }}</span>
          <span>{{ times(lesson.times) }}</span>
          <AppIcon name="chevron" />
        </span>
        <span v-if="isFailing(lesson)" class="sugg fix">No funciona: cámbiala o refuérzala</span>
        <span v-if="lesson.prunePrs !== null" class="sugg">Candidata a retirar o fusionar</span>
      </summary>
      <dl>
        <dt>Ámbito</dt>
        <dd>{{ lesson.scope || 'sin anotar' }}</dd>
        <dt>Veces</dt>
        <dd>{{ formatInt(lesson.times) }}</dd>
        <dt>Proyectos</dt>
        <dd>{{ lesson.projects.join(', ') || 'sin anotar' }}</dd>
        <dt>Añadida</dt>
        <dd>{{ lesson.added ? formatDate(lesson.added) : 'sin fecha' }}</dd>
        <dt>Última repetición</dt>
        <dd>{{ lesson.repeated ? formatDate(lesson.repeated) : 'no consta' }}</dd>
        <template v-if="lesson.prunePrs !== null">
          <dt>Sin repetirse</dt>
          <dd>{{ formatInt(lesson.prunePrs) }} pull requests de {{ agent }}</dd>
        </template>
      </dl>
    </details>
  </li>
</template>
