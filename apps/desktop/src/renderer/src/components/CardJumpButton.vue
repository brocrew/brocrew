<script setup lang="ts">
import { computed } from 'vue'
import type { TranscriptTarget } from '../../../shared/transcript-target'
import { cardLoadingWords, useCardJump } from '../composables/useCardJump'

const props = defineProps<{ target?: TranscriptTarget; sessionId?: string; label: string }>()
const emit = defineEmits<{ activate: [] }>()
const navigation = useCardJump()
const loading = computed(
  () =>
    props.sessionId !== undefined &&
    props.target !== undefined &&
    navigation?.loading(props.sessionId, props.target) === true,
)
</script>

<template>
  <button type="button" :disabled="loading" :aria-busy="loading" @click="emit('activate')">
    {{ loading && target ? cardLoadingWords[target.kind] : label }}
    <slot v-if="!loading" />
  </button>
</template>
