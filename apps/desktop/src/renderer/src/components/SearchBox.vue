<!-- A search field's frame: the magnifier, the focus ring and the input's look. The caller gives
     the input, and may set --search-font-size. -->
<template>
  <label class="search-box">
    <svg class="icon" aria-hidden="true"><use href="#i-search" /></svg>
    <slot />
  </label>
</template>

<style scoped>
.search-box {
  display: flex;
  align-items: center;
  padding: 0 var(--space-4);
  border: var(--border-width) solid var(--control-border);
  border-radius: var(--radius-md);
  color: var(--muted);
  gap: var(--space-3);
}

.search-box:focus-within {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}

.search-box .icon {
  width: 13px;
  height: 13px;
  flex: none;
}

.search-box :deep(input) {
  min-width: 0;
  flex: 1;
  padding: var(--space-3) 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: var(--search-font-size, var(--type-small));
  outline: none;
}
</style>
