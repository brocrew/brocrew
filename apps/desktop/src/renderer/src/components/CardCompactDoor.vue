<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { CapabilityStatus } from '../../../shared/runtime-ipc'
import {
  COMPACT_IT,
  COMPACT_LINE,
  COMPACT_NOW,
  KEEP_EVERYTHING,
  type CompactionFacts,
} from '../lib/compaction-offer'
import { useCompactConfirm } from '../composables/useCompactConfirm'

/**
 * Place Compact now beside the context figure. Reuse the Context popup's `compactionOffer` gate, provider capability, conversation send facts, person-only action, confirmation and `compactNow` intent.
 */
const props = defineProps<{
  capability: CapabilityStatus | null
  conversation: CompactionFacts | null
  /** Said before the offer on the press's title, when the press shows a figure of its own. */
  hint?: string
  /** Full-width action and inline explanation in the scrolling Context popup. */
  inContext?: boolean
}>()

/** A press with its own content (a context figure) in place of the compact icon. */
const slots = defineSlots<{ default?: () => unknown }>()

const emit = defineEmits<{
  compactNow: [intent: 'now' | 'queue']
  /** The question opened or shut, so a list that draws only what is near view keeps it drawn. */
  confirming: [open: boolean]
}>()

const { offer, confirming, heading, compactIt } = useCompactConfirm(
  () => props.capability,
  () => props.conversation,
  (intent) => emit('compactNow', intent),
)
watch(confirming, (open) => emit('confirming', open))
const theDoor = ref<HTMLElement | null>(null)
const controlId = computed(() => (props.inContext ? 'context-compact-now' : 'card-run-compact'))
const doorId = computed(() => (props.inContext ? 'compact' : 'card-compact'))

function press(): void {
  if (!offer.value.offered) return
  confirming.value = props.inContext || !confirming.value
  if (props.inContext) void nextTick(() => theDoor.value?.scrollIntoView({ block: 'nearest' }))
}

const why = computed(() => {
  const offerSaid = !offer.value.offered
    ? `${offer.value.lead} ${offer.value.why}`
    : offer.value.heading
      ? offer.value.why
      : COMPACT_NOW
  return props.hint ? `${props.hint} · ${offerSaid}` : offerSaid
})
</script>

<template>
  <button
    type="button"
    class="compact-press"
    :class="{ figure: !!slots.default, context: inContext }"
    :disabled="!offer.offered"
    :aria-expanded="confirming"
    :title="inContext ? undefined : why"
    :aria-label="inContext ? undefined : why"
    :data-cy="controlId"
    @click="press"
  >
    <slot
      ><svg class="icon" :aria-hidden="inContext ? undefined : true"><use href="#i-compact" /></svg
    ></slot>
    <template v-if="inContext">{{ COMPACT_NOW }}</template>
  </button>
  <!-- ⚑ A sibling of the press, so in the card's wrapping row it takes a line of its own under it. -->
  <div
    v-if="confirming && offer.offered"
    ref="theDoor"
    class="compact-door"
    :class="{ context: inContext }"
    role="group"
    :aria-label="heading"
    :data-cy="`${doorId}-door`"
  >
    <p class="door-copy">
      <strong :data-cy="`${doorId}-heading`">{{ heading }}</strong>
      <small :data-cy="inContext ? 'compact-line' : undefined">{{ COMPACT_LINE }}</small>
    </p>
    <div class="door-acts">
      <button
        type="button"
        class="door-keep"
        :data-cy="`${doorId}-keep`"
        @click="confirming = false"
      >
        {{ KEEP_EVERYTHING }}
      </button>
      <button type="button" class="door-compact" :data-cy="`${doorId}-it`" @click="compactIt">
        {{ COMPACT_IT }}
      </button>
    </div>
  </div>
  <p v-if="inContext" class="why" data-cy="context-compact-why">
    <svg class="icon"><use href="#i-info" /></svg>
    <span
      ><b v-if="!offer.offered">{{ offer.lead }}</b> {{ offer.why }}</span
    >
  </p>
</template>

<style scoped>
.compact-press:where(:not(.context)) {
  display: inline-grid;
  width: 22px;
  height: 22px;
  padding: 0;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--accent);
  cursor: pointer;
  place-items: center;
}

.compact-press:where(:not(.context)):disabled {
  color: var(--faint);
  cursor: default;
}

.compact-press:where(:not(.context)):hover:not(:disabled),
.compact-press:where(:not(.context))[aria-expanded='true'] {
  border-color: var(--accent-border);
}

.compact-press.figure {
  display: inline-flex;
  width: auto;
  height: auto;
  align-items: center;
  padding: 0 var(--space-2);
  border-color: transparent;
  background: transparent;
  color: inherit;
  font: inherit;
  gap: var(--space-2);
}

.compact-press.figure:disabled {
  color: inherit;
}

.compact-press:where(:not(.context)) .icon {
  width: 12px;
  height: 12px;
}

.compact-door:not(.context) {
  display: grid;
  flex-basis: 100%;
  padding: var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  gap: var(--space-3);
}

.door-copy {
  margin: 0;
  gap: var(--space-1);
}

.compact-door:not(.context) .door-copy {
  display: grid;
}

.door-copy strong {
  color: var(--text);
}

.compact-door:not(.context) .door-copy strong {
  font-size: var(--type-small);
}

.door-copy small {
  color: var(--muted);
}

.compact-door:not(.context) .door-copy small {
  font-size: var(--type-caption);
}

.door-acts {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
}

.compact-door:not(.context) .door-acts button {
  padding: var(--space-2) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text-soft);
  cursor: pointer;
  font-size: var(--type-caption);
}

.compact-door:not(.context) .door-acts .door-compact {
  border-color: var(--accent-border);
  background: var(--accent-mix-10);
  color: var(--accent-text);
}

.compact-press.context {
  display: flex;
  width: 100%;
  height: 30px;
  align-items: center;
  justify-content: center;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--wash-2);
  color: var(--text-soft);
  cursor: pointer;
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
  gap: var(--space-3);
}

.compact-press.context:hover:not(:disabled) {
  border-color: var(--accent-border);
  background: var(--wash-5);
}

/* ⚑ **The look it had as a deferred control from 087 to 718** — dashed, faint, not-allowed — kept
   for the states in which it still cannot act (`compaction-offer.ts`). */
.compact-press.context:disabled {
  border-style: dashed;
  background: var(--wash-1);
  color: var(--faint);
  cursor: not-allowed;
}

/* 🔴 **718 · the confirm** — in this tab's neutral register rather than a danger one: red here is
   the redline's, and a confirm is not a reading. */
.compact-door.context {
  margin-top: var(--space-4);
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--wash-2);
}

.context .door-copy {
  display: flex;
  flex-direction: column;
}

.context .door-copy strong {
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
}

.context .door-copy small {
  font-size: var(--role-prose);
  line-height: var(--leading-relaxed);
}

.context .door-acts {
  margin-top: var(--space-4);
}

.context .door-acts button {
  height: 26px;
  padding: 0 var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--wash-1);
  color: var(--muted);
  cursor: pointer;
  font-size: var(--role-label);
  font-weight: var(--fw-semibold);
}

.context .door-acts .door-keep:hover {
  background: var(--wash-5);
  color: var(--text-soft);
}

/* ⛔ **The two answers must not look alike** — `SessionHeader`'s measured lesson (*a confirmation
   whose two answers look the same has stopped asking anything*). ⚑ The Send button's own fill,
   because the answer IS a send: the person's `/compact`, through the composer's door. */
.context .door-acts .door-compact {
  border-color: var(--accent);
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
}

.compact-press.context .icon {
  width: 13px;
  height: 13px;
}

.why {
  display: flex;
  margin: var(--space-4) 0 0;
  color: var(--faint);
  font-size: var(--role-prose);
  line-height: var(--leading-relaxed);
  gap: var(--space-3);
}

.why .icon {
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
  margin-top: 1px;
}

.why b {
  color: var(--muted);
  font-weight: var(--fw-semibold);
}
</style>
