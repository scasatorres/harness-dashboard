<script setup lang="ts">
import type { SkillsResponse } from '@harness-dashboard/shared'
import { computed, ref } from 'vue'
import AppIcon from '../components/AppIcon.vue'
import ContextNotes from '../components/ContextNotes.vue'
import EmptyFiltered from '../components/EmptyFiltered.vue'
import FilterBar from '../components/FilterBar.vue'
import NoData from '../components/NoData.vue'
import ScreenState from '../components/ScreenState.vue'
import { filters } from '../composables/filters'
import { useMeta } from '../composables/meta'
import { useResource } from '../composables/useResource'
import { withFilters } from '../lib/api'
import { formatDay, formatInt, plural } from '../lib/format'
import { STATUS, skillNote, sortSkills, type SkillSort } from '../lib/skills'

const meta = useMeta()
const skills = useResource<SkillsResponse>(() => withFilters('/api/skills', filters))
const data = skills.data
const sort = ref<SkillSort>('most')

const chosen = computed(() => sortSkills(data.value?.chosen ?? [], sort.value))
const candidates = computed(() => (data.value?.chosen ?? []).filter((s) => s.status === 'candidate'))
const enoughData = computed(() => !!data.value && data.value.daysOfData >= data.value.reviewWindowDays)
const lastUsed = (day: string | null) => (day ? formatDay(day) : 'nunca')
</script>

<template>
  <h1>Skills</h1>
  <ScreenState :loaded="!!data" :error="skills.error.value" @retry="skills.reload()" />
  <NoData v-if="data && meta.data.value?.sessionCount === 0" />
  <template v-else-if="data">
    <FilterBar />
    <ContextNotes :context="data" />
    <EmptyFiltered v-if="data.totalSessions === 0" :context="data" />
    <template v-else>
      <p v-if="!enoughData" class="notice">
        Todavía no se puede recomendar ninguna retirada: hay {{ plural(data.daysOfData, 'día registrado', 'días registrados') }}
        y hacen falta {{ data.reviewWindowDays }}.
      </p>
      <section v-else aria-labelledby="review-title">
        <h2 id="review-title">Para revisar</h2>
        <p v-if="candidates.length === 0" class="lead">Ninguna skill lleva {{ data.reviewWindowDays }} días sin usarse.</p>
        <template v-else>
          <p class="lead">
            {{ plural(candidates.length, 'skill lleva', 'skills llevan') }} {{ data.reviewWindowDays }} días o más sin
            usarse.
          </p>
          <ul class="chips">
            <li v-for="skill in candidates" :key="skill.name">
              {{ skill.name }}
              <span class="muted">{{ skill.lastUsed ? `último uso el ${formatDay(skill.lastUsed)}` : 'nunca usada' }}</span>
            </li>
          </ul>
        </template>
      </section>

      <section aria-labelledby="chosen-title">
        <div class="sh">
          <h2 id="chosen-title">Skills que se eligen</h2>
          <label class="field">
            <span>Ordenar por</span>
            <span class="select">
              <select v-model="sort">
                <option value="most">Más usadas</option>
                <option value="least">Menos usadas</option>
                <option value="name">Nombre</option>
              </select>
              <AppIcon name="chevron" />
            </span>
          </label>
        </div>
        <p v-if="chosen.length === 0" class="empty small">No hay skills instaladas ni usadas, aparte de las obligatorias.</p>
        <table v-else class="data skills">
          <caption class="vh">Uso de las skills que se eligen</caption>
          <thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col" class="n">Usos</th>
              <th scope="col" class="n">Sesiones</th>
              <th scope="col">Último uso</th>
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="skill in chosen" :key="skill.name">
              <th scope="row">
                {{ skill.name }}<small v-if="skillNote(skill)">{{ skillNote(skill) }}</small>
              </th>
              <td data-l="Usos" class="n strong">{{ formatInt(skill.uses) }}</td>
              <td data-l="Sesiones distintas" class="n">{{ formatInt(skill.sessions) }}</td>
              <td data-l="Último uso">{{ lastUsed(skill.lastUsed) }}</td>
              <td data-l="Estado">
                <span class="badge" :class="STATUS[skill.status].tone">{{ STATUS[skill.status].label }}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="note">
          Usos y sesiones siguen el periodo elegido. El estado mira siempre los últimos {{ data.reviewWindowDays }} días
          en todos los proyectos. Una skill que un agente precarga no deja rastro, así que sus ceros no prueban nada.
        </p>
      </section>

      <section aria-labelledby="mandatory-title" class="mand">
        <h2 id="mandatory-title">Obligatorias</h2>
        <p class="note">Se cargan por norma, así que no compiten en el ranking ni se proponen para retirar.</p>
        <table class="data skills">
          <caption class="vh">Uso de las skills obligatorias</caption>
          <thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col" class="n">Usos</th>
              <th scope="col" class="n">Sesiones</th>
              <th scope="col">Último uso</th>
              <th scope="col">Presencia</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="skill in data.mandatory" :key="skill.name">
              <th scope="row">{{ skill.name }}</th>
              <td data-l="Usos" class="n strong">{{ formatInt(skill.uses) }}</td>
              <td data-l="Sesiones distintas" class="n">{{ formatInt(skill.sessions) }}</td>
              <td data-l="Último uso">{{ lastUsed(skill.lastUsed) }}</td>
              <td data-l="Presencia">{{ skill.sessions }} de {{ plural(data.totalSessions, 'sesión', 'sesiones') }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>
  </template>
</template>
