<script setup lang="ts">
import { computed } from 'vue'
import { LOOK, stopKey, usePersonsQueue } from '../lib/persons-queue'
import type { StoppedWorkRow } from '../lib/persons-queue-beside'
import { TAKE_BACK } from '../lib/take-back'
import { drawnFrom } from '../lib/waiting-order'
import TodoCard from './TodoCard.vue'
import CloseWorkButton from './CloseWorkButton.vue'

/**
 * One of the three lists Waiting on you draws of work that waits on a person, needs a look, or is
 * being picked back up: the to-dos an agent asked of a person, answered here; the pieces no agent is
 * driving; and each recovery. One component, so the page and the corner draw each the same way. It
 * draws the list and its hole, never a heading: the page names it.
 */
const props = withDefaults(
  defineProps<{
    part: 'todos' | 'incidents' | 'recoveries' | 'stopped'
    /** Whether this is the corner copy. */
    floating?: boolean
    /** The one card this copy draws, by key, where the page draws its cards one at a time. */
    only?: string
  }>(),
  { floating: false, only: undefined },
)
const emit = defineEmits<{ leave: [] }>()

const queue = usePersonsQueue()
const waits = computed(() => queue.workWaits.value)
const cy = computed(() => (props.floating ? 'persons-queue' : 'waiting'))

/** A stopped piece drawn with this row; it stays out of the counted incidents. */
function stoppedEntry(row: StoppedWorkRow) {
  const { label, sessionId, says, who, what } = row
  return { key: row.key, label, sessionId, says, who, what, mayTakeBack: true, kind: 'stopped' }
}
/** The cards this copy draws: the work list's pieces, or the queue's stopped pieces. */
const cards = computed(() => {
  if (props.part === 'todos') return []
  if (props.part === 'stopped')
    return drawnFrom(
      queue.stoppedCards.value.map((card) => ({ ...card, entry: stoppedEntry(card.row) })),
      props.only,
      ({ row }) => stopKey(row),
    )
  return drawnFrom(queue.workCards.value[props.part], props.only, ({ entry }) => entry.key).map(
    (card) => ({ ...card, row: null }),
  )
})
const todoCards = computed(() =>
  drawnFrom(queue.todoCards.value, props.only, (card) => card.row.key),
)
const workPart = computed(() => (props.part === 'recoveries' ? 'recoveries' : 'incidents'))

const unreadSays: Record<Exclude<typeof props.part, 'stopped'>, string> = {
  todos:
    'The last look for what agents asked you to do did not answer, so some may not be shown here.',
  incidents:
    'The last look for work that needs you did not answer, so some, or work being picked back up, may not be shown here.',
  recoveries: '',
}

/** A look that did not answer, said by the corner; the page says it for the whole list. */
const unread = computed(
  () => props.floating && props.part !== 'stopped' && waits.value[props.part].unread,
)
const short = computed(() =>
  props.floating && props.part !== 'stopped' ? waits.value[props.part].short : null,
)

function open(row: Parameters<typeof queue.openWork>[0]): void {
  if (props.floating) emit('leave')
  queue.openWork(row)
}
</script>

<template>
  <p
    v-if="unread"
    class="waits-unread bb-queue-note"
    :class="{ floating }"
    :data-cy="`${cy}-${part}-unread`"
  >
    {{ part === 'stopped' ? '' : unreadSays[part] }}
  </p>
  <p
    v-if="short"
    class="waits-unread bb-queue-note"
    :class="{ floating }"
    :data-cy="`${cy}-${part}-short`"
  >
    {{ short }}
  </p>
  <ol
    v-if="part === 'todos' && todoCards.length > 0"
    class="waits bb-queue-list"
    :class="{ floating }"
    :data-cy="`${cy}-todos`"
  >
    <li
      v-for="card in todoCards"
      :key="card.row.key"
      class="wait bb-request"
      :class="{ settled: card.taken }"
    >
      <TodoCard :card="card" :cy="cy" open-conversation @open="open(card.row)" />
    </li>
  </ol>
  <ol
    v-if="cards.length > 0"
    class="waits bb-queue-list"
    :class="{ floating }"
    :data-cy="`${cy}-${part}`"
  >
    <li
      v-for="{ entry: one, listed, pending, said, row } in cards"
      :key="row ? stopKey(row) : one.key"
      class="wait bb-request"
      :class="{ settled: !listed }"
      :data-kind="one.kind"
      :data-cy="`${cy}-${part}-${one.key}`"
    >
      <p v-if="'who' in one" class="wait-who" :data-cy="`${cy}-${part}-who-${one.key}`">
        {{ one.who }}
      </p>
      <p v-if="'what' in one" class="wait-what bb-queue-clamp" :title="one.what">{{ one.what }}</p>
      <p v-if="listed || !row" class="wait-says" :data-cy="`${cy}-${part}-says-${one.key}`">
        {{ one.says }}
      </p>
      <div v-if="listed || pending" class="wait-controls">
        <button
          v-if="one.mayTakeBack"
          type="button"
          :disabled="pending"
          :data-cy="`${cy}-${part}-take-back-${one.key}`"
          @click="row ? queue.handBack(row) : queue.takeBackEntry(workPart, one)"
        >
          {{ TAKE_BACK }}
        </button>
        <CloseWorkButton
          v-if="part !== 'recoveries' && one.kind === 'stopped'"
          :piece="row ? row.key : one.key"
          :disabled="pending"
          :cy="`${cy}-${part}-close-${one.key}`"
        />
        <button
          v-if="listed"
          type="button"
          class="wait-door"
          :data-cy="`${cy}-${part}-look-${one.key}`"
          @click="open(one)"
        >
          {{ LOOK }}
          <svg class="icon"><use href="#i-arrow" /></svg>
        </button>
      </div>
      <p
        v-if="said !== null"
        class="wait-said"
        role="status"
        :data-cy="`${cy}-${part}-said-${one.key}`"
      >
        {{ said }}
      </p>
      <div v-if="!listed && !pending" class="wait-controls">
        <button
          type="button"
          :data-cy="`${cy}-${part}-dismiss-${one.key}`"
          @click="row ? queue.dismissHandBack(row) : queue.dismissEntry(workPart, one)"
        >
          Dismiss
        </button>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.wait.settled {
  color: var(--muted);
}

.wait-text,
.wait-what,
.wait-says,
.wait-said {
  margin: 0;
  font-size: var(--type-caption);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* The piece and its holder, in the row's own ink. */
.wait-who {
  margin: 0;
  color: var(--text);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
  line-height: var(--leading-tight);
}

.wait-controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

/* In the corner, Close is the size of the buttons beside it. */
.floating .wait-controls :deep(.close-work > button) {
  padding: var(--space-3) var(--space-6);
  font-size: inherit;
}

.wait-controls .icon {
  width: 10px;
  height: 10px;
}
</style>
