<script setup lang="ts">
import type { DesktopAttentionTarget } from '../../../shared/desktop-attention'
import { desktopRequestIsCurrent } from '../../../shared/desktop-attention-queue'
import type { PersonsQueue } from '../../../shared/persons-published'
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { AgentIdentities } from '../../../shared/runtime-ipc'
import type { WaitingList } from '../lib/lists-behind'
import { COULD_NOT_READ_ALL } from '../lib/waiting-lines'
import {
  onlyPermissionsOwed,
  owedByList,
  owedSummary,
  waitingCards,
  type WaitingCardEntry,
} from '../lib/owed-here'
import { permissionsIntro, type HomeAttention } from '../lib/home-attention'
import { usePersonsQueue } from '../lib/persons-queue'
import { bandSays, usageTitle } from '../lib/usage-limit'
import { limitsDisplayLabel, limitsDisplayWords } from '../lib/limits-display'
import { moveHorizontalTab } from '../lib/tab-stops'
import { useFocusThatStays } from '../composables/useFocusThatStays'
import { usePersistentChoice } from '../composables/usePersistentToggle'
import type { AttentionDecision, AttentionRequest } from '../lib/attention'
import LoadingCards from './LoadingCards.vue'
import WaitingCard from './WaitingCard.vue'
import SinceYouWereLastHere from './SinceYouWereLastHere.vue'
import type { SinceView } from '../lib/recent-activity'

/**
 * Waiting on you: everything a person owes, however old, sorted into four lists. A big pill per
 * list carries its count, and one list shows at a time. While a list is open, what arrives in it
 * waits behind a "new" pill, so nothing moves under the person's eyes. Nothing here computes a
 * population: `persons-queue.ts` and `attention.ts` decide what each list holds.
 */
const props = withDefaults(
  defineProps<{
    /** The cards on this window's conversations that no host read lists, built by `RuntimeScreen`. */
    needsYou?: AttentionRequest[]
    nativeDestination?: readonly DesktopAttentionTarget[]
    nativeQueue?: PersonsQueue | null
    /** The queue summary shared with the rail when mounted in the runtime screen. */
    attention?: HomeAttention
    /** The clock the ages are measured against; it ticks only while something is waiting. */
    clock?: number
    /** The last roster read, for the agents no other agent can start until a person chooses. */
    agents?: AgentIdentities | null
    /** What finished or failed since the person was last here, or `null` to draw no chip. */
    sinceLastHere?: { view: SinceView; since: number } | null
    /** The number the main process counts, shown in this page's header; `null` until it has said. */
    waitingCount?: number | null
    /** Every list's cards in one stack, under a heading the caller draws: the phone's layout. */
    stack?: boolean
    /** Only the cards from these conversations, and no notices: a conversation's own tab. */
    within?: ReadonlySet<string>
  }>(),
  {
    needsYou: () => [],
    clock: () => Date.now(),
    agents: null,
    sinceLastHere: null,
    waitingCount: null,
    stack: false,
  },
)

const emit = defineEmits<{
  /** Answer a pending request without leaving this page. */
  decide: [request: AttentionRequest, decision: AttentionDecision]
  /** Go to the card itself. */
  openRequest: [request: AttentionRequest]
  /** Open an agent's sheet, where its provider is chosen. */
  openAgent: [profileSlug: string]
  seeRecentActivity: []
  nativeDestinationOpened: []
  nativeDestinationMissed: []
}>()

const persons = usePersonsQueue()

const view = computed(() => persons.view.value)
const todos = computed(() => persons.workWaits.value.todos)
const incidents = computed(() => persons.workWaits.value.incidents)

/** A provider's usage limit is nobody's to settle: drawn in the page head, outside every list. */
const walls = computed(() => persons.limits.value?.walls ?? [])
const wallsUnread = computed(() => persons.limits.value?.unread === true)
const limitsDisplay = computed(() => persons.limits.value?.display)

/** Every summary on this page, decided where the rail's is. */
const attention = computed(
  () => props.attention ?? owedSummary(persons, props.agents, props.needsYou, props.waitingCount),
)

/**
 * Whether everything waiting is a request for a permission, this window's cards and the rows below
 * alike, so the intro may call them that.
 */
const permissionsOnly = computed(
  () =>
    attention.value.total > 0 &&
    attention.value.live + attention.value.onlyYou > 0 &&
    !attention.value.unread &&
    onlyPermissionsOwed(persons, props.agents, props.needsYou),
)

type Pill = WaitingList

/** The four lists, always all four and always in this order, so the pills never move. */
const PILLS: readonly { readonly id: Pill; readonly label: string; readonly none: string }[] = [
  { id: 'questions', label: 'Questions', none: 'No questions for you.' },
  { id: 'todo', label: 'To do', none: 'Nothing to do.' },
  { id: 'approvals', label: 'Approvals', none: 'Nothing to approve.' },
  { id: 'work', label: 'Work that needs you', none: 'No work needs you.' },
]

const aged = computed(() => waitingCards(persons, props.agents, props.needsYou, props.within))

/** How many things in each list are the person's to settle: what its pill counts. */
const owed = computed(() => owedByList(persons, props.agents, props.needsYou))

/**
 * Before the screen's first reading, every list is drawn as grey cards, never as empty. The reads
 * behind the lists are supplied together, so the first one ends it for all four, answered or not.
 */
const loading = computed(() => !persons.looked.value)

const personsShort = computed(() => {
  const read = view.value
  if (read === null) return persons.looked.value
  return read.partial || read.stale || read.noLedger || read.rowsDropped
})
const workShort = computed(() =>
  [persons.stalled.value, persons.stopped.value].some(
    (band) => band !== null && (band.unread || !!band.short),
  ),
)

/** A list whose last read did not answer, or answered short: one line says some may be missing. */
const short = computed<Readonly<Record<Pill, boolean>>>(() => {
  const asks = persons.asks.value
  const requests = persons.serverRequests.value
  const found: Record<Pill, boolean> = {
    questions: personsShort.value,
    todo: todos.value.unread || !!todos.value.short,
    approvals:
      personsShort.value ||
      (asks !== null && (asks.partial || asks.stale)) ||
      (requests !== null && (requests.partial || requests.stale)),
    work: incidents.value.unread || !!incidents.value.short || workShort.value,
  }
  // Read whole while a write landed: nothing failed to be read, and the next look is owed.
  for (const list of persons.listsBehind.value) found[list] = false
  return found
})

/**
 * One short line beside the title: how much needs the person, or that nothing does. None before
 * the first read, and none when nothing waits but the queue may be short, as the rail's badge
 * reads it: the list's own line says so.
 */
const intro = computed(() => {
  if (loading.value) return ''
  const total = attention.value.total
  if (total === 0) return attention.value.quiet && !personsShort.value ? 'Nothing needs you.' : ''
  if (permissionsOnly.value) return permissionsIntro(total)
  return total === 1 ? '1 thing needs you.' : `${String(total)} things need you.`
})

/**
 * The list on screen. Until the person picks one, the first list with something in it, so the page
 * never switches lists by itself afterwards. While every list is empty nothing is chosen: what
 * comes first, or was not read yet, opens its own list.
 */
const picked = ref<Pill | null>(null)
const shown = computed<Pill>(() => picked.value ?? 'questions')
const anyShort = computed(() => PILLS.some((pill) => short.value[pill.id]))
watch(
  [owed, aged],
  () => {
    if (picked.value !== null) return
    const first =
      PILLS.find((pill) => owed.value[pill.id] > 0) ??
      PILLS.find((pill) => aged.value[pill.id].length > 0)
    if (first !== undefined) picked.value = first.id
  },
  { immediate: true },
)

/**
 * Keep the open list still while the person reads it. Opening a list or changing its order sorts
 * it whole. Arrivals wait behind the "new" pill. The chosen order is remembered.
 */
const sort = usePersistentChoice(
  'brobot2.waitingOnYou.order',
  'oldest' as 'oldest' | 'newest',
  (value): value is 'oldest' | 'newest' => value === 'oldest' || value === 'newest',
)
const inDateOrder = (
  cards: readonly WaitingCardEntry[],
  previous?: ReadonlyMap<string, number>,
): WaitingCardEntry[] => {
  const direction = sort.value === 'oldest' ? 1 : -1
  const rank = ({ at }: WaitingCardEntry) => (at === null ? Infinity : direction * at)
  const previousRank = ({ key }: WaitingCardEntry) => previous?.get(key) ?? Infinity
  return [...cards].sort((a, b) => rank(a) - rank(b) || previousRank(a) - previousRank(b) || 0)
}
const order = ref<ReadonlyMap<string, number> | null>(null)
function look(previous?: ReadonlyMap<string, number>): void {
  if (loading.value) {
    order.value = null
    return
  }
  const next = new Map<string, number>()
  for (const { key } of inDateOrder(aged.value[shown.value], previous))
    if (!next.has(key)) next.set(key, next.size)
  order.value = next
}
watch(shown, () => look())
watch(
  loading,
  (still) => {
    if (!still && order.value === null) look()
  },
  { immediate: true },
)
/**
 * Each list's cards in the order they are drawn, and so read and tabbed through: the open list as
 * the person found it, every other list in the selected order. Every list stays drawn, so nothing
 * typed in one is lost when another opens.
 */
const drawn = computed<Readonly<Record<Pill, readonly WaitingCardEntry[]>>>(() => {
  const found = order.value
  const lists = Object.fromEntries(PILLS.map((pill) => [pill.id, inDateOrder(aged.value[pill.id])]))
  if (found !== null && !props.stack)
    lists[shown.value] = aged.value[shown.value]
      .filter(({ key }) => found.has(key))
      .sort((a, b) => found.get(a.key)! - found.get(b.key)!)
  return lists as Record<Pill, WaitingCardEntry[]>
})
const held = computed(() => aged.value[shown.value].length - drawn.value[shown.value].length)

/** Over a list with nothing drawn, arrivals move nothing, so they are drawn at once. */
watch(held, (count) => {
  if (count > 0 && count === aged.value[shown.value].length) look()
})

const list = ref<HTMLElement | null>(null)
const id = useId()
watch(sort, () => {
  look()
  list.value?.scrollTo({ top: 0 })
})
function pick(pill: Pill): void {
  picked.value = pill
  look()
  list.value?.scrollTo({ top: 0 })
}
function matchesDestination(one: WaitingCardEntry, target: DesktopAttentionTarget): boolean {
  const key = `${target.conversation}:${target.id}`
  if (one.from === 'live') {
    return one.request.sessionId === target.conversation && one.request.requestId === target.id
  }
  if (one.from === 'server') {
    return (
      one.key === target.id &&
      persons.serverRequests.value?.rows.some(
        ({ requestId, sessionId }) => requestId === target.id && sessionId === target.conversation,
      ) === true
    )
  }
  if (one.from === 'todo') {
    return (
      (one.key === key || one.key === target.id) &&
      persons.todoCards.value.some(
        ({ row, listed, taken, ended }) =>
          row.key === one.key &&
          row.sessionId === target.conversation &&
          listed &&
          !taken &&
          !ended,
      )
    )
  }
  if (one.from === 'ask') return one.key === target.id
  return one.from === 'persons' && one.key === key && !persons.endedQuestions.value.has(key)
}
watch(
  [() => props.nativeDestination, () => props.nativeQueue, aged],
  async ([targets, queue, cards]) => {
    const requests = targets?.filter((target) => target.kind !== 'reminder') ?? []
    if (requests.length === 0) return
    if (queue === undefined) return
    const choice = requests
      .filter((target) => queue !== null && desktopRequestIsCurrent(queue, target))
      .flatMap((target) =>
        PILLS.filter(({ id }) => cards[id].some((one) => matchesDestination(one, target))).map(
          ({ id }) => ({ target, pill: id }),
        ),
      )[0]
    if (choice === undefined) {
      emit('nativeDestinationMissed')
      return
    }
    const { target, pill } = choice
    pick(pill)
    await nextTick()
    if (props.nativeDestination !== targets || props.nativeQueue !== queue) return
    const index = drawn.value[pill].findIndex((one) => matchesDestination(one, target))
    const drawnCard = list.value?.querySelector(`[data-cy="waiting-list-${pill}"]`)?.children[index]
    // The wrapper uses display: contents. Give focus to the visible request inside it.
    const card = drawnCard?.querySelector<HTMLElement>('li')
    if (card !== undefined && card !== null) {
      card.tabIndex = -1
      card.focus()
    }
    if (card && document.activeElement === card) {
      emit('nativeDestinationOpened')
    }
  },
  { immediate: true },
)

async function showNew(): Promise<void> {
  const pill = shown.value
  const previous = order.value ?? undefined
  look(previous)
  const firstNew = drawn.value[pill].findIndex(({ key }) => !previous?.has(key))
  await nextTick()
  list.value
    ?.querySelector(`[data-cy="waiting-list-${pill}"]`)
    ?.children[firstNew]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

/** Answered to-dos stay where they were, as one line, until the person clears them. */
const answered = computed(() =>
  persons.todoCards.value.filter((card) => card.taken && !card.listed && !card.pending),
)
function clearAnswered(): void {
  for (const card of answered.value) persons.dismissTodo(card.row)
}

/** A list read behind a newer write can't say whether that write added to it. */
const behind = (pill: Pill): boolean => persons.listsBehind.value.includes(pill)

/**
 * The lists known to hold nothing, held or drawn: found empty by a read that could be sure, and by
 * every read since. A read behind a newer write only keeps what was known.
 */
const knownEmpty = computed<Readonly<Record<Pill, boolean>>>((before) => {
  const found = {} as Record<Pill, boolean>
  for (const { id } of PILLS)
    found[id] =
      !loading.value &&
      !short.value[id] &&
      aged.value[id].length === 0 &&
      (!behind(id) || before?.[id] === true)
  return found
})

/**
 * More waits than the lists hold: the main process counts at once, and the lists are read a little
 * later. No list says it is empty until they agree.
 */
const moreToCome = computed(() => {
  const { total, live, onlyYou } = attention.value
  return total > live + onlyYou
})

/** Whether what a list holds is still to be read: before the first read, or never known empty. */
const stillReading = (pill: Pill): boolean =>
  loading.value || moreToCome.value || (behind(pill) && !knownEmpty.value[pill])

/** The lists on screen: the open one, or every one in the stack. */
const onScreen = computed(() => (props.stack ? PILLS.map((pill) => pill.id) : [shown.value]))
const nothingYet = computed(
  () =>
    onScreen.value.some(stillReading) &&
    onScreen.value.every((one) => aged.value[one].length === 0),
)
const none = computed(() => {
  if (moreToCome.value || !onScreen.value.every((one) => knownEmpty.value[one])) return null
  return props.stack ? 'Nothing needs you.' : PILLS.find((pill) => pill.id === shown.value)?.none
})
const noticed = computed(
  () =>
    !!(props.sinceLastHere || limitsDisplay.value || walls.value.length > 0 || wallsUnread.value),
)

const page = ref<HTMLElement | null>(null)
useFocusThatStays(() => page.value, '.one-card')
</script>

<template>
  <section
    ref="page"
    class="waiting-surface bb-conversation-ground"
    :class="{ 'in-a-tab': props.within }"
    data-wired="true"
    data-cy="waiting-on-you"
    data-chat-theme="light"
  >
    <header v-if="!props.within && (!props.stack || noticed)" class="page-head">
      <div class="head-row">
        <template v-if="!props.stack">
          <h1 class="bb-page-title">Waiting on you</h1>
          <p v-if="intro" class="intro" data-cy="waiting-intro">{{ intro }}</p>
          <span class="head-spacer"></span>
        </template>
        <div class="head-chips" role="group" aria-label="Notices" :tabindex="noticed ? 0 : -1">
          <SinceYouWereLastHere
            v-if="props.sinceLastHere"
            :view="props.sinceLastHere.view"
            :since="props.sinceLastHere.since"
            :clock="props.clock"
            @see-all="emit('seeRecentActivity')"
          />
          <span v-if="limitsDisplay" class="chip" data-cy="limits-display-reading">
            {{ limitsDisplayLabel(limitsDisplay) }}
            <template v-if="limitsDisplay.reading && limitsDisplay.status !== 'ready'">
              · {{ limitsDisplayWords.lastReading(limitsDisplay.reading.evaluatedAt) }}
            </template>
            <template v-if="limitsDisplay.status === 'unavailable'">
              · {{ limitsDisplayWords.failed }}</template
            >
          </span>
          <ul
            v-if="walls.length > 0 && limitsDisplay?.status !== 'unavailable'"
            class="walls"
            data-cy="persons-queue-walls"
          >
            <li
              v-for="wall in walls"
              :key="wall.key"
              class="chip usage-limit"
              :data-standing="wall.standing"
              :data-cy="`persons-queue-wall-${wall.provider}`"
            >
              <span
                :title="usageTitle(wall)"
                :data-cy="`persons-queue-wall-says-${wall.provider}`"
                >{{
                  limitsDisplay?.reading
                    ? limitsDisplayWords.condition(
                        bandSays(wall, limitsDisplay.reading.evaluatedAt),
                        wall.recordedAt,
                      )
                    : bandSays(wall, props.clock)
                }}</span
              >
            </li>
          </ul>
          <span
            v-if="wallsUnread && !limitsDisplay"
            class="chip"
            data-cy="persons-queue-walls-unread"
          >
            Usage limits couldn't be read.
          </span>
        </div>
      </div>
      <div v-if="!props.stack" class="pills" role="tablist" aria-label="What is waiting on you">
        <button
          v-for="(pill, index) in PILLS"
          :key="pill.id"
          :id="`${id}-tab-${pill.id}`"
          type="button"
          role="tab"
          class="pill"
          :class="{ zero: owed[pill.id] === 0 }"
          :aria-selected="pill.id === shown"
          :aria-controls="`${id}-panel`"
          :tabindex="pill.id === shown ? 0 : -1"
          :data-cy="`waiting-pill-${pill.id}`"
          @click="pick(pill.id)"
          @keydown="moveHorizontalTab($event, index)"
        >
          <span class="count" :data-cy="`waiting-pill-count-${pill.id}`">{{
            (short[pill.id] || stillReading(pill.id)) && owed[pill.id] === 0 ? '' : owed[pill.id]
          }}</span>
          {{ pill.label }}
        </button>
      </div>
    </header>

    <div
      ref="list"
      :id="`${id}-panel`"
      class="attention-list"
      :role="props.stack ? undefined : 'tabpanel'"
      :aria-labelledby="props.stack ? undefined : `${id}-tab-${shown}`"
      :data-list="props.stack ? 'all' : shown"
    >
      <div v-if="!props.stack || anyShort || answered.length > 0" class="list-bar">
        <p
          v-if="props.stack ? anyShort : short[shown]"
          class="short"
          role="status"
          data-cy="waiting-list-short"
        >
          {{ props.stack ? COULD_NOT_READ_ALL : "Couldn't read all of this list. Trying again…" }}
        </p>
        <span class="bar-spacer"></span>
        <select
          v-if="!props.stack"
          v-model="sort"
          class="bb-input waiting-sort"
          aria-label="Sort by date"
          data-cy="waiting-sort"
        >
          <option value="oldest">Oldest first</option>
          <option value="newest">Newest first</option>
        </select>
        <button
          v-if="(props.stack || shown === 'todo') && answered.length > 0"
          type="button"
          class="clear"
          data-cy="waiting-clear-answered"
          @click="clearAnswered"
        >
          Clear {{ answered.length }} answered
        </button>
        <button
          v-if="held > 0"
          type="button"
          class="new"
          data-cy="waiting-show-new"
          @click="showNew"
        >
          {{ held }} new
        </button>
      </div>

      <div class="list-body">
        <LoadingCards v-if="nothingYet" />
        <p v-else-if="none" class="none" data-cy="waiting-list-none">{{ none }}</p>

        <div
          v-for="pill in PILLS"
          v-show="props.stack || shown === pill.id"
          :key="pill.id"
          class="one-list"
          :data-cy="`waiting-list-${pill.id}`"
        >
          <div
            v-for="one in drawn[pill.id]"
            :key="`${one.from}:${one.key}`"
            class="one-card"
            tabindex="-1"
            :data-at="one.at ?? ''"
          >
            <WaitingCard
              :one="one"
              :list="pill.id"
              :clock="props.clock"
              :agents="props.agents"
              @decide="(request, decision) => emit('decide', request, decision)"
              @open-request="(request) => emit('openRequest', request)"
              @open-agent="(slug) => emit('openAgent', slug)"
            />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* The keyboard is left on the card itself when what it was on has gone. */
.one-card:focus-visible,
.one-card :deep(li[tabindex='-1']:focus-visible) {
  outline: var(--focus-ring-width) solid var(--focus-ring-color);
  outline-offset: var(--focus-ring-offset);
}

.page-head {
  flex: 0 0 auto;
  padding: var(--space-9) var(--space-12) var(--space-8);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--surface-header-bg);
}

.head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-4) var(--space-7);
}

.head-row h1 {
  margin: 0;
}

.intro {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-reading);
}

.head-spacer {
  flex: 1;
}

.head-chips {
  display: flex;
  overflow-x: auto;
  min-width: 0;
  height: calc(var(--control-h) + var(--space-4));
  flex: 0 0 100%;
  align-self: center;
  align-items: flex-start;
  gap: var(--space-4);
  scrollbar-width: thin;
}

.head-chips > * {
  flex: none;
  white-space: nowrap;
}

.chip {
  display: inline-flex;
  min-height: var(--control-h);
  align-items: center;
  padding: 0 var(--space-6);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--panel);
  color: var(--text-soft);
  font-size: var(--type-small);
  font-weight: var(--fw-medium);
}

.walls {
  display: flex;
  margin: 0;
  gap: var(--space-4);
  padding: 0;
  list-style: none;
}

.chip.usage-limit {
  border-color: var(--waiting-pill-border);
  background: var(--waiting-bg);
  color: var(--waiting-text-label);
}

.chip.usage-limit[data-standing='stopped'] {
  font-weight: var(--fw-semibold);
}

/* The four lists: big, and always in one place. */
.pills {
  display: flex;
  flex-wrap: wrap;
  margin-top: var(--space-8);
  gap: var(--space-5);
}

.pill {
  display: inline-flex;
  height: var(--space-28);
  align-items: center;
  padding: 0 var(--space-11) 0 var(--space-4);
  border: var(--border-accent-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--panel);
  color: var(--text);
  font-size: var(--type-reading);
  font-weight: var(--fw-semibold);
  cursor: pointer;
  gap: var(--space-6);
}

.pill:hover {
  border-color: var(--accent-border);
  background: var(--accent-fill-weak);
}

.pill .count {
  display: grid;
  min-width: var(--space-20);
  height: var(--space-20);
  place-items: center;
  padding: 0 var(--space-5);
  border-radius: var(--radius-pill);
  background: var(--panel-3);
  color: var(--text);
  font-size: var(--type-title);
  font-weight: var(--fw-heavy);
  font-variant-numeric: tabular-nums;
  line-height: var(--leading-tight);
}

.pill[aria-selected='true'] {
  border-color: var(--accent);
  background: var(--accent-fill);
  color: var(--accent-text);
}

.pill[aria-selected='true'] .count {
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
}

.pill.zero:not([aria-selected='true']) {
  color: var(--text-soft);
  font-weight: var(--fw-medium);
}

.pill.zero .count {
  border: var(--border-accent-width) solid var(--line-strong);
  background: transparent;
  color: var(--text-soft);
}

.attention-list {
  container: waiting-requests / inline-size;
  min-height: 0;
  flex: 1;
  padding: 0 var(--space-12) var(--assistant-room, 0px);
  scroll-padding-bottom: var(--assistant-room, 0px);
  background: var(--attention-bg);
  overflow: auto;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

/* The room under the last card. As padding it would hold what stays in view off the lower edge. */
.attention-list::after {
  display: block;
  height: var(--space-20);
  content: '';
}

.attention-list[data-list='all'] {
  padding-inline: var(--space-3);
}

/* In a conversation's tab it has the room the tabs beside it have. */
.in-a-tab > .attention-list {
  padding: var(--space-6) var(--space-11) 0;
}

.attention-list > * {
  max-width: 940px;
}

/* A reserved row: the "new" pill and the list's one note appear here, so no card moves. */
.list-bar {
  position: sticky;
  z-index: 1;
  top: 0;
  display: flex;
  min-height: var(--space-24);
  align-items: center;
  gap: var(--space-6);
}

.bar-spacer {
  flex: 1;
}

.waiting-sort {
  width: auto;
}

.short {
  margin: 0;
  color: var(--waiting-text-label);
  font-size: var(--type-small);
  font-weight: var(--fw-medium);
}

.clear {
  min-height: var(--control-h);
  padding: 0 var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-medium);
}

.new {
  display: inline-flex;
  min-height: var(--control-h);
  align-items: center;
  padding: 0 var(--space-7);
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--accent-2);
  color: var(--accent-ink);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  box-shadow: var(--shadow-card);
}

.none {
  margin: 0;
  padding: var(--space-20) var(--space-12);
  border: var(--border-width) dashed var(--line-strong);
  border-radius: var(--radius-card);
  background: var(--panel);
  color: var(--text-soft);
  font-size: var(--type-reading);
  text-align: center;
}

/* Every card on the page shares one shell, one column wide. */
.attention-list :deep(.pq-row),
.attention-list :deep(.pq-stall),
.attention-list :deep(.wait),
.attention-list :deep(.request),
.attention-list :deep(.asks > .ask),
.attention-list :deep(.attention-request) {
  min-width: 0;
  padding: var(--card-padding) var(--space-9);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  box-shadow: var(--shadow-card);
}

/* One column of cards, drawn in age order across every kind: whatever holds them steps aside. */
.list-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

/* The row itself takes focus when its answer controls disappear. */
.one-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.one-list,
.attention-list :deep(.persons-queue),
.attention-list :deep(.pq-body),
.attention-list :deep(.pq-rows),
.attention-list :deep(.pq-stalled),
.attention-list :deep(.waits),
.attention-list :deep(.requests),
.attention-list :deep(.asks),
.attention-list :deep(.attention-live),
.attention-list :deep(.attention-rows) {
  display: contents;
}

/* An answered card is one quiet line, where it was. */
.attention-list :deep(.wait.settled) {
  padding-block: var(--space-5);
  background: var(--panel-2);
  box-shadow: none;
}

.attention-list :deep(.pq-stall),
.attention-list :deep(.wait),
.attention-list :deep(.request),
.attention-list :deep(.asks > .ask) {
  gap: var(--space-4);
}

.attention-list :deep(.pq-stall > p),
.attention-list :deep(.wait > p) {
  margin: 0;
}

/* Readable type on every card: who and when at 13, the words at 15, nothing fainter than muted. */
.attention-list :deep(.pq-stall-says),
.attention-list :deep(.wait-what + .wait-says),
.attention-list :deep(.wait-who),
.attention-list :deep(.request-who),
.attention-list :deep(.ask-who),
.attention-list :deep(.question-head),
.attention-list :deep(.request-head) {
  color: var(--text-soft);
  font-size: var(--type-small);
  line-height: var(--leading-normal);
}

.attention-list :deep(.pq-stall-what),
.attention-list :deep(.wait-what),
.attention-list :deep(.wait-says),
.attention-list :deep(.request-line),
.attention-list :deep(.ask-why) {
  color: var(--text);
  font-size: var(--type-reading);
  font-weight: var(--fw-semibold);
  line-height: var(--leading-snug);
}

.attention-list :deep(.pq-stall-said),
.attention-list :deep(.pq-meta),
.attention-list :deep(.request-age),
.attention-list :deep(.request-means) {
  color: var(--muted);
  font-size: var(--type-small);
}

/* Every card's buttons on one line: the answers first, the way to the conversation last. */
.attention-list :deep(.pq-stop-actions),
.attention-list :deep(.wait-controls),
.attention-list :deep(.request-controls),
.attention-list :deep(.ask-controls),
.attention-list :deep(.pq-actions) {
  display: flex;
  flex-wrap: wrap;
  align-self: stretch;
  align-items: center;
  gap: var(--space-4);
}

.attention-list :deep(.pq-controls) {
  display: flex;
  margin-left: auto;
  gap: var(--space-4);
}

.attention-list :deep(.pq-stall > .pq-go),
.attention-list :deep(.pq-stall-actions .pq-go),
.attention-list :deep(.pq-door),
.attention-list :deep(.wait-door) {
  margin-left: auto;
}

.attention-list :deep(.pq-take-over),
.attention-list :deep(.request-decide),
.attention-list :deep(.ask-controls > button:not(.pq-go)),
.attention-list :deep(.wait-controls > button),
.attention-list :deep(.request-controls > button:not(.pq-go)),
.attention-list :deep(.close-work button) {
  display: inline-flex;
  min-height: var(--control-h);
  align-items: center;
  justify-content: center;
  padding: 0 var(--space-7);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  font-size: var(--type-body);
  font-weight: var(--fw-medium);
  gap: var(--control-gap);
}

/* The way to the conversation reads as a link, so the answers stay the buttons. */
.attention-list :deep(.pq-go),
.attention-list :deep(.request-open),
.attention-list :deep(.wait-controls > .wait-door) {
  display: inline-flex;
  min-height: var(--control-h);
  align-items: center;
  padding: 0 var(--space-2) 0 var(--space-5);
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--accent-2-text);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  gap: var(--control-gap);
}

.attention-list :deep(.request-decide:hover:not(:disabled)),
.attention-list :deep(.ask-controls > button:not(.pq-go):hover),
.attention-list :deep(.wait-controls > button:hover:not(:disabled)),
.attention-list :deep(.request-controls > button:not(.pq-go):hover:not(:disabled)) {
  border-color: var(--accent-border);
  background: var(--accent-fill);
}

.attention-list :deep(.pq-go:hover),
.attention-list :deep(.request-open:hover),
.attention-list :deep(.wait-controls > .wait-door:hover) {
  background: var(--accent-2-mix-7);
}

.attention-list :deep(.pq-go .icon),
.attention-list :deep(.wait-door .icon) {
  width: var(--icon-sm);
  height: var(--icon-sm);
}

/* The rules an agent asked for, in the request card's own code box: its panel, line and ink. */
.attention-list :deep(.ask-text) {
  border: var(--border-width) solid var(--line-strong);
  background: var(--code-bg);
  color: var(--code-text);
}

/* A row that draws the live card itself keeps the card's own spacing. */
.attention-list :deep(.pq-row.with-live-card) {
  gap: var(--space-1);
}
</style>
