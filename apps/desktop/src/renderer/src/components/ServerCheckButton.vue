<script setup lang="ts">
const props = withDefaults(defineProps<{ checking: boolean; disabled?: boolean }>(), {
  // Absent is not false: a Boolean prop would otherwise read as `false` and never turn off with the check.
  disabled: undefined,
})
defineEmits<{ check: [] }>()
</script>

<template>
  <button type="button" :disabled="props.disabled ?? props.checking" @click="$emit('check')">
    <slot name="icon" />
    {{ checking ? 'Checking…' : 'Check again' }}
  </button>
</template>
