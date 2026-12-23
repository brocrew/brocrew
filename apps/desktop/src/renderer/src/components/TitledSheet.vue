<script setup lang="ts">
import OverlayHost from './OverlayHost.vue'
import SheetShell from './SheetShell.vue'

/** A sheet over the page: its glyph, its title and the line under it, then what it holds. */
const props = defineProps<{
  glyph: string
  title: string
  subtitle: string
  /** What a screen reader calls it; its title and the line under it when left out. */
  label?: string
  /** Down the page's whole right side, for the rest of a list shown in part. */
  drawer?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
defineOptions({ inheritAttrs: false })
</script>

<template>
  <OverlayHost :label="props.label ?? `${props.title} · ${props.subtitle}`" @close="emit('close')">
    <SheetShell v-bind="$attrs" :glyph="props.glyph" :class="{ drawer }" @close="emit('close')">
      <template #header
        ><strong>{{ props.title }}</strong
        ><small>{{ props.subtitle }}</small></template
      >
      <template #body><slot /></template>
      <template v-if="$slots.actions" #actions><slot name="actions" /></template>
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
