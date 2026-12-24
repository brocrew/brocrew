<script setup lang="ts">
/** Opens the note box and folds it away again; whoever holds the words keeps them while folded. */
const open = defineModel<boolean>('open', { required: true })
</script>

<template>
  <button type="button" :aria-expanded="open" @click="open = !open">Add a note</button>
</template>
