<script setup lang="ts">
import { workingWords } from '../lib/who-is-idle'

/** The Mac's working count; compact places keep just the figure, cards keep their zero wording. */
const props = defineProps<{
  count: number | null
  compact?: boolean
  noneWhenZero?: boolean
}>()
</script>

<template>
  <span data-working-count>
    {{
      props.count === null
        ? 'Agents not read yet'
        : props.compact
          ? props.count
          : props.noneWhenZero && props.count === 0
            ? 'None working'
            : workingWords(props.count)
    }}
  </span>
</template>
