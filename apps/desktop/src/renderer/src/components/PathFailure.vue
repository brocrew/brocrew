<!-- What went wrong when a path in a message was pressed, said under the words it is in. -->
<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

const props = defineProps<{ why: string | null | undefined }>()

// Under a long message the line would be out of sight, and the press seem to do nothing.
const line = useTemplateRef<HTMLElement>('line')
watch(
  () => props.why,
  () => line.value?.scrollIntoView({ block: 'nearest' }),
  { flush: 'post' },
)
</script>

<template>
  <p
    v-if="why"
    ref="line"
    class="message-path-failure"
    role="status"
    data-cy="message-path-failure"
  >
    {{ why }}
  </p>
</template>
