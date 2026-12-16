<script setup lang="ts">
import BrandMark from './BrandMark.vue'

/** The crew mark and the app's name beside it; the rail says what the window is under the name. */
const props = defineProps<{ subtitle?: string }>()
</script>

<template>
  <BrandMark />
  <div class="brand-copy" :title="props.subtitle ? `BroCrew · ${props.subtitle}` : undefined">
    <strong>BroCrew</strong><span v-if="props.subtitle">{{ props.subtitle }}</span>
  </div>
</template>
