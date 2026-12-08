<script setup lang="ts">
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'

/** The rest of something a connection shows in part, over the page's right side. */
const props = defineProps<{ glyph: string; title: string; subtitle: string }>()
const emit = defineEmits<{ close: [] }>()
defineOptions({ inheritAttrs: false })
</script>

<template>
  <OverlayHost :label="`${props.title} · ${props.subtitle}`" @close="emit('close')">
    <SheetShell v-bind="$attrs" :glyph="props.glyph" class="drawer" @close="emit('close')">
      <template #header
        ><strong>{{ props.title }}</strong
        ><small>{{ props.subtitle }}</small></template
      >
      <template #body><slot /></template>
    </SheetShell>
  </OverlayHost>
</template>

<style scoped>
.sheet-shell.drawer {
  --sheet-width: 36rem;
  --sheet-max-height: 100%;

  height: 100%;
  margin-left: auto;
  border-radius: 0;
}
</style>
