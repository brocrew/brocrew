<script setup lang="ts">
import crewMark from '../assets/brocrew-mark.svg'
</script>

<!-- The crew mark: three circles, or the theme's logo when it gives one. -->
<template>
  <div class="brand-mark">
    <img class="crew-mark" :src="crewMark" alt="" data-cy="brand-crew-mark" />
  </div>
</template>

<style scoped>
.brand-mark {
  display: grid;
  width: var(--avatar-small);
  height: var(--avatar-small);
  border: var(--border-width) solid var(--brand-mark-edge, var(--brand-mark-border));
  border-radius: var(--radius);
  background-color: var(--brand-mark-color, transparent);
  background-image: var(--brand-mark-image, none);
  background-position: var(--brand-mark-position, center);
  background-repeat: var(--brand-mark-repeat, no-repeat);
  background-size: var(--brand-mark-size, contain);
  image-rendering: var(--brand-mark-rendering, auto);
  box-shadow: var(--sheen);
  color: var(--brand-mark-fg);
  place-items: center;
  flex: none;
}

.brand-mark .crew-mark {
  width: 28px;
  height: 28px;
  grid-area: 1 / 1;
  visibility: var(--brand-mark-figure, visible);
}

/* The same mark, drawn in a theme's logo ink. Clear unless the theme gives one. */
.brand-mark::after {
  width: 28px;
  height: 28px;
  background-color: var(--brand-mark-ink, transparent);
  content: '';
  grid-area: 1 / 1;
  mask: url('../assets/brocrew-mark.svg') center / contain no-repeat;
}
</style>
