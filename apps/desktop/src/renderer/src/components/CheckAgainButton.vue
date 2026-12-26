<script setup lang="ts">
const props = withDefaults(defineProps<{ checking: boolean; disabled?: boolean }>(), {
  // Left out, it is off while it checks; Vue would read a missing boolean as false.
  disabled: undefined,
})
defineEmits<{ check: [] }>()
</script>

<template>
  <button type="button" :disabled="props.disabled ?? props.checking" @click="$emit('check')">
    <slot name="icon" />
    {{ props.checking ? 'Checking…' : 'Check again' }}
  </button>
</template>
