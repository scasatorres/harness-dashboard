<script setup lang="ts">
import { computed } from 'vue'
import { familyOf, modelName } from '../lib/models'

const props = defineProps<{ model: string; unpriced?: boolean; silent?: boolean }>()
const kind = computed(() => (props.unpriced ? 'none' : familyOf(props.model)))
</script>

<template>
  <span class="model" :class="`m-${kind}`" :title="model">
    <i aria-hidden="true"></i>{{ modelName(model) }}<span v-if="unpriced && !silent" class="vh"> (sin precio)</span>
  </span>
</template>
