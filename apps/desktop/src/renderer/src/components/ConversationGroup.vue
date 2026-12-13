<script setup lang="ts">
/**
 * One conversation group: a folding heading with its count, then the rows the owner draws. The
 * Mac's rail and the phone's list both use it, so a group looks and folds the same on both.
 */
defineProps<{
  /** The group's key, for the hooks tests and walks find it by. */
  name: string
  heading: string
  /** The count beside the heading; null draws none. */
  count: string | null
  /** The count is the badge of what waits on the person. */
  badge?: boolean
  badgeTitle?: string
  open: boolean
  /** The conversation on screen is in this group, folded or not. */
  holdsTheOneOnScreen: boolean
  rowsId: string
  /** A line above the heading, such as the rail's "Other conversations". */
  above?: string
  /** A touch screen: the heading is a bar of its own and the group runs on without a gap. */
  touch?: boolean
}>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <section
    class="rail-group"
    :data-touch="touch || undefined"
    :data-cy="`rail-section-${name}`"
  >
    <p v-if="above" class="section-label rail-other-heading" data-cy="rail-other-conversations">
      {{ above }}
    </p>
    <!-- A folded group still shows its count and marks the selected conversation. -->
    <button
      class="section-label section-toggle"
      :class="{ active: holdsTheOneOnScreen }"
      type="button"
      :data-cy="`rail-toggle-${name}`"
      :data-active="holdsTheOneOnScreen"
      :aria-expanded="open"
      :aria-controls="open ? rowsId : undefined"
      :title="holdsTheOneOnScreen ? 'The conversation on screen is in here' : undefined"
      @click="$emit('toggle')"
    >
      <svg class="icon chev" :class="{ down: open }" aria-hidden="true">
        <use href="#i-chevron" />
      </svg>
      <span class="section-name" :title="heading">{{ heading }}</span>
      <span v-if="badge" class="count badge" data-cy="rail-needs-you" :title="badgeTitle">{{
        count
      }}</span>
      <span v-else-if="count !== null" class="count" :data-cy="`rail-count-${name}`">{{
        count
      }}</span>
    </button>
    <div v-if="open" :id="rowsId" class="rail-group-rows" :data-cy="`rail-rows-${name}`">
      <slot />
    </div>
    <slot name="after" />
  </section>
</template>

<style scoped>
.section-label {
  display: flex;
  height: auto;
  align-items: center;
  justify-content: space-between;
  padding: 0 var(--space-4);
  margin-bottom: var(--space-4);
  color: var(--faint);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  letter-spacing: var(--tracking-normal);
  text-transform: none;
  min-height: var(--space-10);
}

.rail-group + .rail-group {
  margin-top: var(--space-6);
}

.section-toggle {
  position: relative;
  width: 100%;
  justify-content: flex-start;
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  gap: var(--space-2);
  text-align: left;
}

.section-toggle:hover {
  background: var(--wash-4);
  color: var(--text-soft);
}

.section-toggle .section-name {
  overflow: hidden;
  min-width: 0;
  margin-right: auto;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.section-toggle .chev {
  width: 9px;
  height: 9px;
  transition: transform var(--dur-fast) var(--ease-out);
}

.section-toggle .chev.down {
  transform: rotate(90deg);
}

.section-toggle.active {
  border-color: var(--accent-border-weak);
  background: var(--accent-fill);
  color: var(--text);
}

.section-toggle.active::before {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: -1px;
  width: 2px;
  border-radius: var(--radius-pill);
  background: var(--accent);
  content: '';
}

.rail-group[data-touch] + .rail-group[data-touch] {
  margin-top: 0;
}

.rail-group[data-touch] .section-toggle {
  margin-bottom: 0;
  border-radius: 0;
  background: var(--rail);
}
</style>
