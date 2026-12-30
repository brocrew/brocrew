<script setup lang="ts">
/**
 * A web page an agent saved, drawn as a browser draws it, with the pictures and styles beside it.
 * Its buttons and forms work, within the policy it is served with. A link in it opens in the
 * person's browser.
 * Each page has a frame of its own: what loads in one that holds a page is taken for a link in it.
 */
defineProps<{ url: string; name: string }>()

/** The frame shows another page than its own: on a server a link leads there. */
const emit = defineEmits<{ left: [] }>()
let loads = 0
const loaded = (): void => {
  loads += 1
  if (loads > 1) emit('left')
}
</script>

<template>
  <iframe
    :key="url"
    class="saved-page"
    :src="url"
    :title="name"
    data-cy="saved-page"
    @load="loaded"
  />
</template>

<style scoped>
.saved-page {
  display: block;
  width: 100%;
  /* What the viewer leaves it, so that only the page scrolls. */
  height: calc(88vh - 180px);
  border: 0;
  /* White in every theme: what a browser puts behind a page that names no colours of its own. */
  background: canvas;
  color-scheme: light;
}
</style>
