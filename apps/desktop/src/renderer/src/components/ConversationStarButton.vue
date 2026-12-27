<script setup lang="ts">
import { computed } from 'vue'
import { useConversationStars, type StarTarget } from '../composables/useConversationStars'

/** `name` is the conversation's, so that one star is told from the next by ear. */
const props = defineProps<{ target: StarTarget; name?: string }>()
const stars = useConversationStars()
const starred = computed(() => stars?.isStarred(props.target))
</script>

<template>
  <button
    v-if="starred !== undefined"
    class="conversation-star"
    type="button"
    :aria-label="`Star ${props.name ?? 'conversation'}`"
    :aria-pressed="starred"
    :title="starred ? 'Unstar conversation' : 'Star conversation'"
    data-cy="conversation-star"
    @click.stop="stars?.set(props.target, !starred)"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <use href="#i-star" />
    </svg>
  </button>
</template>

<style scoped>
.conversation-star {
  display: inline-grid;
  flex: none;
  width: var(--space-10);
  height: var(--space-10);
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-soft);
}

.conversation-star:hover {
  background: var(--wash-4);
}

.conversation-star[aria-pressed='true'] {
  color: var(--accent-text);
}

.conversation-star svg {
  width: var(--icon-sm);
  height: var(--icon-sm);
  fill: none;
  stroke: currentColor;
  stroke-width: var(--icon-stroke);
  stroke-linejoin: round;
}

.conversation-star[aria-pressed='true'] svg {
  fill: currentColor;
}
</style>
