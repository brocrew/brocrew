<!-- A sheet footer's way into its history, and back out of it. -->
<script setup lang="ts">
import BackButton from './BackButton.vue'

defineProps<{ back?: boolean }>()
</script>

<template>
  <BackButton v-if="back" class="start" />
  <button v-else type="button" class="start">History</button>
</template>
