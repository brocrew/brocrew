<!-- How full a conversation's context is, among its run's figures. -->
<script setup lang="ts">
defineProps<{ figure: string | null; limit: boolean }>()
</script>

<template>
  <span class="run-figure context" :class="{ missing: figure === null, limit }"
    ><svg class="icon" aria-hidden="true"><use href="#i-layers" /></svg
    ><span class="run-figure-value">{{ figure ?? 'not recorded' }}</span></span
  >
</template>

<style scoped src="../styles/run-figure.css"></style>
