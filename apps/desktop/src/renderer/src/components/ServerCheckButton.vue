<script setup lang="ts">
defineProps<{ checking: boolean }>()
defineEmits<{ check: [] }>()
</script>

<template>
  <button type="button" data-cy="server-check" :disabled="checking" @click="$emit('check')">
    {{ checking ? 'Checking…' : 'Check again' }}
  </button>
</template>
