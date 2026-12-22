<!-- What went wrong when a path in a message was pressed, said under the words it is in. -->
<script setup lang="ts">
defineProps<{ why: string | null | undefined }>()
</script>

<template>
  <p v-if="why" class="message-path-failure" role="status" data-cy="message-path-failure">
    {{ why }}
  </p>
</template>
