<script setup lang="ts">
import { watch } from 'vue'
import { usePathsIn, type PathsHere } from '../composables/useMessagePaths'
import { escaped } from '../lib/named-in-a-reply'
import PathsInText from './PathsInText.vue'

/**
 * What a command printed, exactly as printed, with its paths marked. The caller's class gives the
 * box its look. A path press that fails is handed to the caller, which says it outside the box.
 */
const props = defineProps<{
  text: string
  /** This conversation's paths. Absent: a path stays plain text. */
  paths?: PathsHere | null
}>()
const emit = defineEmits<{ failure: [why: string | null] }>()

const found = usePathsIn(
  () => props.paths,
  () => [escaped(props.text)],
)
watch(found.failure, (why) => emit('failure', why))
</script>

<template>
  <pre class="printed-text" @click="found.clicked"><PathsInText :text="text" :found="found" /></pre>
</template>

<style scoped>
/* No specificity of its own, so the caller's box class decides everything it sets. */
:where(.printed-text) {
  margin: 0;
  font-family: var(--font-mono);
  white-space: pre-wrap;
}
</style>
