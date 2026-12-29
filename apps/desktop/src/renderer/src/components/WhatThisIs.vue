<script setup lang="ts">
/** A row's "what this is" in the Info drawer, and its note while open (card 1401). */
defineProps<{ row: string; label?: string; open: ReadonlySet<string> }>()
defineEmits<{ toggle: [row: string] }>()
</script>

<template>
  <button
    class="why"
    :class="{ compact: label }"
    :title="label"
    :aria-label="label"
    type="button"
    :aria-expanded="open.has(row)"
    :data-cy="`info-why-${row}`"
    @click="$emit('toggle', row)"
  >
    <svg class="icon bb-chevron" :class="{ open: open.has(row) }"><use href="#i-chevron" /></svg>
    <template v-if="!label">what this is</template>
  </button>
  <div v-if="open.has(row)" class="note" :data-cy="`info-note-${row}`"><slot /></div>
</template>

<style scoped>
/* The moved prose. Set in the sans face: it is a sentence rather than a path, and the monospace
   column is for things you copy.

   ⚑ **10 px since `527`, not 8** — `526` F9's other half. `tokens.css` §9 puts product text at
   9–12 px and reserves what this was for micro-labels; a paragraph explaining what a provider home
   is has never been one. */
.note {
  margin-top: var(--space-3);
  color: var(--muted);
  font-family: var(--font-sans);
  font-size: var(--type-small);
  line-height: 1.5;
}

/* ⚠️ **The global `button` skin has a border, a fill and an accent hover border** (`base.css`), so
   every button in this panel resets it. ⛔ The focus ring is NOT reset: `button:focus-visible`
   there is the only keyboard affordance these rows have. */
/* ⚠️ **`flex` rather than `inline-flex`, and `fit-content` beside it** — found in the shipped
   screenshot. Inline, the config row's disclosure and its `re-read` button flowed onto ONE line and
   read as a single control with two labels; block-level puts the disclosure on its own line while
   `fit-content` keeps the click target the size of its words rather than the whole column. */
.why {
  display: flex;
  width: fit-content;
  align-items: center;
  margin-top: var(--space-3);
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font-family: var(--font-sans);
  font-size: var(--type-caption);
  gap: var(--space-3);
  text-align: left;
}

.why.compact {
  margin: 0;
  padding: var(--space-3);
}

.why:hover {
  color: var(--text-soft);
}
</style>
