<script setup lang="ts">
import type { DefectStatus } from '@harness-dashboard/shared'
import { STATUS } from '../lib/defects'
import AppIcon from './AppIcon.vue'

defineProps<{ kind: DefectStatus['kind'] }>()
</script>

<template>
  <span class="status" :class="{ few: kind === 'few' }"><AppIcon :name="STATUS[kind].icon" />{{ STATUS[kind].word }}</span>
</template>
