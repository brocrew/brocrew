<script setup lang="ts">
import BrandMark from './BrandMark.vue'

/** The crew mark and the app's name beside it; the rail says what the window is under the name. */
const props = defineProps<{ subtitle?: string }>()
</script>

<template>
  <BrandMark />
  <div class="brand-copy" :title="props.subtitle ? `BroCrew · ${props.subtitle}` : undefined">
    <strong class="brand-name">BroCrew</strong>
    <span v-if="props.subtitle" class="brand-subtitle">{{ props.subtitle }}</span>
  </div>
</template>
