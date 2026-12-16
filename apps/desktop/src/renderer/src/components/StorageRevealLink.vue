<script setup lang="ts">
defineProps<{ revealWord: string; label?: string }>()
defineEmits<{ reveal: [] }>()
</script>
<template>
  <a href="#" class="storage-open" :aria-label="label" @click.prevent="$emit('reveal')">{{
    revealWord
  }}</a>
</template>
