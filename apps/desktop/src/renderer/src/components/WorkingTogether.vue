<script setup lang="ts">
import { vButtonKeys } from '../lib/button-keys'
import ContextFigure from './ContextFigure.vue'
import ConversationRow from './ConversationRow.vue'
import MarkdownWords from './MarkdownWords.vue'
import ModelPicker from './ModelPicker.vue'
import { computed, reactive, ref, shallowReactive, watch } from 'vue'
import type { Provider } from '@brobot2/shared'
import type { AgentIdentity, ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import type { WorkEdge } from '../../../shared/who-called-whom'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import { usePersistentChoice, usePersistentToggle } from '../composables/usePersistentToggle'
import { waitOnPurposeOf, workerName, workerState } from '../lib/conversation-list'
import { useMinuteClock } from '../composables/useMinuteClock'
import { useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { useDrawnNearView } from '../composables/useDrawnNearView'
import { useSteadyCards } from '../composables/useSteadyCards'
import { useConversationIdentities } from '../composables/useConversationIdentities'
import { agentFigures, type AgentPanelSubAgent } from '../lib/agent-panel'
import { standingOf, type AgentFacets } from '../lib/agent-state'
import {
  inTheirPlace,
  LIST_DOUBT_WORDS,
  workingTogetherView,
  type CastCard,
  type CastReading,
} from '../lib/working-together'
import { compactionFactsOfAListedConversation, type CompactionFacts } from '../lib/compaction-offer'
import type { PickedModel } from '../lib/model-lists'
import CardCompactDoor from './CardCompactDoor.vue'
import RunFigures from './RunFigures.vue'
import CardSection from './CardSection.vue'

/**
 * The conversations this one started or gave work to, one card per conversation, and the
 * warnings that say when that list may be incomplete. A complete, empty list is the only one
 * that says there are none.
 */
const props = defineProps<{
  /** ⚑ `null` until the first read for this conversation lands. */
  reading: CastReading | null
  /** The conversation this drawer is showing — what the reading is checked against. */
  conversation: string
  /** ⚑ `null` until the identities read lands — a cold window names every card by its slug. */
  identities: readonly AgentIdentity[] | null
  /** ⚑ `false` where no caller can act on a press, so none is drawn. */
  canOpen: boolean
  /** What each provider can do, so a card's context figure can offer Compact now. */
  capabilities?: ProviderCapabilityMap | null
}>()

const emit = defineEmits<{
  /** ⛔ **Names the conversation and does nothing else** — the act is the screen's (506). */
  openConversation: [conversation: string]
}>()

/** A minute clock, so the read's age stays current. */
const minute = useMinuteClock()

const view = computed(() =>
  workingTogetherView({
    reading: props.reading,
    forConversation: props.conversation,
    identities: props.identities,
    now: minute.value,
  }),
)

/** ⚑ Every agent this conversation works with: the ones it spawned, then the others it gave work to. */
const cast = useWhoCalledWhom()

const listedById = computed(() => {
  const rows = cast.listedConversations.value ?? []
  const byId = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    if (!byId.has(row.sessionId)) byId.set(row.sessionId, row)
  }
  return byId
})

// ⚑ F094 · a replaced conversation is drawn as its stand-in (D-034's place map, from the forest).
const allAgents = computed(() =>
  view.value
    ? inTheirPlace(
        [...view.value.children, ...view.value.others],
        cast.forest.value,
        props.identities,
      ).map((card) => {
        const listed = listedCard(card)
        const worker = listed?.worker
        return worker ? { ...card, name: workerName(worker, props.identities) } : card
      })
    : [],
)

const telemetry = computed(() =>
  agentFigures(allAgents.value, {
    cast: props.reading,
    now: minute.value,
    railSays: cast.railSays.value,
    processMemory: cast.processMemory.value,
    memoryUnmeasured: cast.memoryUnmeasured.value,
  }),
)

/** Nothing at all while it is first read, and where the conversation started nobody. */
const saysSomething = computed(() =>
  view.value === null
    ? cast.loadingFor.value !== props.conversation
    : allAgents.value.length > 0 || view.value.childrenEmpty === null,
)

const latestFirst = usePersistentToggle('brobot2.subAgents.latestFirst', false)
const idleChoices = [
  { value: 'false', label: 'Off', hours: 0 },
  { value: '1h', label: '1 h', hours: 1 },
  { value: '6h', label: '6 h', hours: 6 },
  { value: '24h', label: '24 h', hours: 24 },
  { value: 'true', label: 'All', hours: Infinity },
] as const
const idleRange = usePersistentChoice(
  'brobot2.subAgents.showIdle',
  'true' as (typeof idleChoices)[number]['value'],
  (value): value is (typeof idleChoices)[number]['value'] =>
    idleChoices.some((choice) => choice.value === value),
)
const idleHours = computed(
  () => idleChoices.find((choice) => choice.value === idleRange.value)!.hours,
)
function listedCard(card: CastCard) {
  return listedById.value.get(card.conversation)
}
// Classify the same cards the panel names, without treating an unread state as idle.
function hiddenWhenIdle(card: CastCard): boolean {
  const shown = asTheRailSays(card.conversation, card.facets)
  return (
    card.replacedBy === undefined &&
    standingOf(shown.facets) === 'idle' &&
    !shown.facets.needing &&
    (shown.word === undefined || shown.word === 'idle') &&
    waitOnPurposeOf(listedCard(card)) === null
  )
}
const idleAgents = computed(
  () => new Set(allAgents.value.filter(hiddenWhenIdle).map((card) => card.conversation)),
)
function showsIdle(card: CastCard): boolean {
  if (idleRange.value === 'false') return false
  if (idleRange.value === 'true') return true
  const at = listedCard(card)?.updatedAt
  return at === undefined || at >= minute.value - idleHours.value * 60 * 60_000
}
/** More than this many are folded to those that matter now, until the person asks for all. */
const FEW = 4
const everyone = ref(false)
const wanted = computed(() =>
  allAgents.value.filter((card) => !idleAgents.value.has(card.conversation) || showsIdle(card)),
)
/** When this conversation last gave each of them work. */
const lastGiven = computed(() => {
  const at = new Map<string, number>()
  for (const { to, givenAt } of props.reading?.read.workGivenOut.rows ?? [])
    at.set(to, Math.max(at.get(to) ?? 0, givenAt))
  return at
})
/** Those that need the person, those at work, the rest, then the idle; the last given work first. */
const matterNow = computed(() => {
  const rank = ({ conversation, facets: own }: CastCard): number => {
    const is = listedById.value.get(conversation)?.state.is
    if (is === 'needs-you' || asTheRailSays(conversation, own).facets.needing) return 0
    if (is === 'active' || is === 'in-the-background') return 1
    return idleAgents.value.has(conversation) ? 3 : 2
  }
  const given = (card: CastCard): number => lastGiven.value.get(card.conversation) ?? 0
  return [...wanted.value].reverse().sort((a, b) => rank(a) - rank(b) || given(b) - given(a))
})
const inOrder = computed(() =>
  latestFirst.value
    ? [...wanted.value].sort(
        (a, b) => (listedCard(b)?.updatedAt ?? 0) - (listedCard(a)?.updatedAt ?? 0),
      )
    : wanted.value,
)

watch(
  () => props.conversation,
  () => (everyone.value = false),
)
// Whoever chooses an order or how much idle to see wants the list, not its start.
watch([latestFirst, idleRange], () => (everyone.value = true))
const {
  cards: agents,
  folded,
  hold,
  focusLeaves,
} = useSteadyCards({
  few: FEW,
  everyone,
  all: () => inOrder.value,
  first: () => (everyone.value ? inOrder.value : matterNow.value),
  anew: () => [props.conversation, latestFirst.value, idleRange.value, everyone.value],
})
const hiddenIdleCount = computed(
  () =>
    allAgents.value.filter((card) => idleAgents.value.has(card.conversation) && !showsIdle(card))
      .length,
)
const shownIdleCount = computed(() => idleAgents.value.size - hiddenIdleCount.value)
/**
 * The card's one task line: its newest piece, label first, and how many more it holds. A
 * conversation that owns a root is named by that root, which has no title until someone gives it
 * one; its task line is then the newest open piece it was given, beside the root's label.
 */
function taskLine(
  card: CastCard,
): { key: string; label: string; title: string; more: number } | null {
  const named = listedCard(card)?.named
  if (named?.title) {
    return { key: named.label, label: named.label, title: named.title, more: named.more ?? 0 }
  }
  const pieces = [...(piecesByConversation.value.get(card.conversation) ?? [])].sort(
    (a, b) => b.givenAt - a.givenAt,
  )
  const newest = pieces[0]
  if (newest) {
    const label = named?.label ?? newest.label
    return { key: newest.label, label, title: newest.title, more: pieces.length - 1 }
  }
  return named ? { key: named.label, label: named.label, title: '', more: named.more ?? 0 } : null
}

/**
 * The line under a card's name: the conversation's own title, which says which conversation this is.
 * Without one, the work it holds. The hover says both.
 */
function underLine(card: CastCard): { text: string; hint: string; titled: boolean } | null {
  const identity = listedCard(card)?.called ?? ownTitles.value.get(card.conversation)
  const own = identity && !identity.profileFallback ? identity.title.trim() : ''
  const task = taskLine(card)
  const work = task?.title ?? ''
  if (!own) return work ? { text: work, hint: work, titled: false } : null
  const hint = work && work !== own ? `${own}\n${work}` : own
  return { text: own, hint, titled: true }
}

/** What the host knows of a card's conversation that decides whether Compact now is offered. */
function compactionOf(card: CastCard): CompactionFacts {
  return compactionFactsOfAListedConversation({
    is: listedCard(card)?.state.is,
    running:
      cast.runningConversations.value?.some((row) => row.sessionId === card.conversation) ?? false,
    who: card.name,
  })
}

const canCompact = computed(
  () => props.canOpen && props.capabilities !== undefined && cast.compact.value !== null,
)
function compactCapability(card: CastCard) {
  const provider = listedCard(card)?.provider
  const capabilities = props.capabilities
  return provider && capabilities && Object.hasOwn(capabilities, provider)
    ? capabilities[provider as Provider].requestCompaction
    : null
}
/** The conversation's own model chooser, opened from a card's model or effort. */
const canPick = computed(
  () => props.canOpen && props.capabilities !== undefined && cast.pickModel.value !== null,
)
const pickers = shallowReactive(new Map<string, InstanceType<typeof ModelPicker>>())
function pickerOf(card: CastCard) {
  const listed = listedCard(card)
  if (!canPick.value || !listed) return null
  const provider = listed.provider as Provider
  const facts = telemetry.value.get(card.conversation)
  return {
    providers: [provider],
    profileId: listed.identity,
    shown: facts?.model.value
      ? { provider, model: facts.model.value, effort: facts.effort.value }
      : null,
    empty: 'Not named yet',
    takeWords: 'Switch from its next message',
    take: async (pick: PickedModel) =>
      (await cast.pickModel.value?.(card.conversation, pick)) ?? null,
    capabilities: props.capabilities ?? null,
  }
}
const nearView = useDrawnNearView(agents, (id) => pickers.get(id)?.isOpen === true)
function asks(conversation: string, open: boolean): void {
  nearView.hold(conversation, open)
  hold(conversation, open)
}
function openPicker(event: MouseEvent, conversation: string, at: 'model' | 'effort'): void {
  if (event.currentTarget instanceof HTMLElement)
    pickers.get(conversation)?.openedFrom(event.currentTarget, at)
}

/** The titles of the drawn cards' own conversations that the listing does not carry. */
const ownTitles = useConversationIdentities(
  computed(() =>
    agents.value
      .filter((card, index) => nearView.drawn(card.conversation, index))
      .filter((card) => listedCard(card)?.called === undefined)
      .map((card) => card.conversation),
  ),
  () => cast.readIdentities.value,
  () => cast.identityRevision.value,
)

/** The host's refusal of the last Compact now pressed on a card, by conversation. */
const compactRefused = reactive(new Map<string, string>())
async function compactCard(conversation: string): Promise<void> {
  compactRefused.delete(conversation)
  const refused = await cast.compact.value?.(conversation)
  if (refused) compactRefused.set(conversation, refused)
}

const piecesByConversation = computed(() => {
  const byConversation = new Map<string, WorkEdge[]>()
  if (!view.value || !props.reading) return byConversation
  const edges = new Map<string, WorkEdge>()
  for (const node of cast.forest.value?.nodes.rows ?? []) {
    if (node.node === 'a-task') edges.set(node.work.piece, node.work)
  }
  const read = props.reading.read
  for (const piece of [...read.workGivenOut.rows, ...read.workTakenIn.rows]) {
    edges.set(piece.piece, piece)
  }
  for (const piece of edges.values()) {
    if (!TASK_IS_OPEN[piece.state]) continue
    const held = byConversation.get(piece.to) ?? []
    held.push(piece)
    byConversation.set(piece.to, held)
  }
  return byConversation
})

/**
 * 🔴 **UI-001 · every agent here as its rail row draws it** — the plate and the word
 * (the cast's `railSays`), so this panel and the rail say one thing, and a row the window is not
 * fed says the host's one state: `get_agent_status`'. ⚑ BroBot's check: this card read *idle* for
 * Ana (a job due at 21:10) and *working* for Ayo (waiting on BroBot's answer), off whether their
 * processes ran. ⛔ Nothing here reads that now. ⚠️ A conversation the rail does not name yet draws
 * the faceless plate; with no rail on screen at all, the band's own reading.
 */
function asTheRailSays(
  conversation: string,
  own: AgentFacets,
): { facets: AgentFacets; word?: string; detail?: string; server?: string } {
  const rail = cast.railSays.value
  if (rail === null) return { facets: own }
  return rail.get(conversation) ?? { facets: {} }
}

/** A card's run facts; the window only draws a card's figures once it has them. */
const facts = (card: CastCard): AgentPanelSubAgent => telemetry.value.get(card.conversation)!

/** A card's model, effort and memory figures, with its picker where the run can be changed. */
function runOf(card: CastCard) {
  const picks = pickerOf(card) !== null
  const picker = pickers.get(card.conversation)
  const { model, effort, memory, from } = facts(card)
  return {
    model,
    effort,
    memory,
    from,
    pick: picks
      ? {
          panelId: picker?.panelId,
          open: picker?.isOpen ?? false,
          choose: (event: MouseEvent, at: 'model' | 'effort') =>
            openPicker(event, card.conversation, at),
        }
      : null,
    cy: (key: string) =>
      picks && key !== 'memory' ? `cast-tile-pick-${key}-${card.conversation}` : undefined,
  }
}

/** The context figure's title: its reading and where it came from, or why there is none. */
function contextTitle({ context, from }: AgentPanelSubAgent): string {
  return `Context: ${context.value === null ? context.why : `${context.value}${from.context ? ` (${from.context})` : ''}`}`
}

const totals = computed(() => ({
  active: allAgents.value.length - idleAgents.value.size,
  idle: idleAgents.value.size,
  known: allAgents.value.every(
    (card) =>
      card.replacedBy === undefined &&
      standingOf(asTheRailSays(card.conversation, card.facets).facets) !== 'unknown',
  ),
}))

/** The status line of the piece a card's agent waits on purpose with, while its word says so. */
function onPurposeLine(card: CastCard): string | null {
  const listed = listedCard(card)
  const said = waitOnPurposeOf(listed)
  return said !== null && chipWord(card) === said.word
    ? (listed?.waitingOnPurpose?.status ?? null)
    : null
}

/** What the card's agent last said: its wait while it waits on purpose, else its task's status. */
function saysLine(card: CastCard): { text: string; waiting: boolean } | null {
  const waiting = onPurposeLine(card)
  if (waiting) return { text: waiting, waiting: true }
  const status = listedCard(card)?.namingTaskStatus?.trim()
  return status ? { text: status, waiting: false } : null
}

/** ⚑ The chip's word: its rail row's — or, F094, that it was replaced, and by whom; never *idle*. */
function chipWord(card: CastCard): string | undefined {
  if (card.replacedBy !== undefined) return `replaced by ${card.replacedBy}`
  const word = asTheRailSays(card.conversation, card.facets).word
  return listedCard(card)?.worker ? workerState(word, listedCard(card)?.named) : word
}
</script>

<template>
  <section v-if="saysSomething" class="cast" data-cy="working-together">
    <!-- Place children directly below the parent without a redundant heading: the containing panel already identifies this conversation. -->

    <p v-if="!view" class="quiet" data-cy="cast-not-read">Conversation details unavailable.</p>

    <template v-else>
      <!-- Keep only child-list warnings here, without an extra no-parent sentence or coverage reassurance. -->

      <!-- Avoid repeating the root conversation's name and state; the large avatar above the band already identifies it. -->

      <!-- List small agent chips side by side, first spawned conversations and then other conversations given work. Selecting a chip opens its agent as a Graph card does. -->
      <!-- Count the Sub-agents strip and show each small plate, state-colored dot and name. Draw an empty box only for a known zero with no other agent on the strip. -->
      <CardSection
        class="sub-agents"
        icon="#i-users"
        :count="allAgents.length"
        data-cy="cast-sub-agents"
      >
        <template #title><span title="Started here">Started here</span></template>
        <!-- ⚑ **how many are at work** — v3's totals on the heading. -->
        <template v-if="allAgents.length && totals.known" #action>
          <span class="team-totals" data-cy="cast-sub-agents-totals">
            <span class="team-total is-active"
              ><span class="chip-dot" aria-hidden="true"></span
              ><strong>{{ totals.active }}</strong> active</span
            >
            <span class="team-total"
              ><span class="chip-dot" aria-hidden="true"></span
              ><strong>{{ totals.idle }}</strong> idle</span
            >
          </span>
        </template>
        <div
          v-if="!folded && allAgents.length && (canOpen || hiddenIdleCount)"
          class="cast-controls"
          data-cy="cast-controls"
        >
          <button
            v-if="canOpen"
            type="button"
            class="cast-control"
            :aria-pressed="latestFirst"
            data-cy="cast-latest-first"
            @click="latestFirst = !latestFirst"
          >
            Latest first
          </button>
          <label v-if="canOpen" class="cast-idle-choice">
            Show idle
            <select v-model="idleRange" class="cast-control" data-cy="cast-show-idle">
              <option v-for="choice in idleChoices" :key="choice.value" :value="choice.value">
                {{ choice.label }}
              </option>
            </select>
          </label>
          <span
            v-if="canOpen && idleRange !== 'false' && idleAgents.size"
            class="quiet"
            data-cy="cast-idle-shown"
            >{{ shownIdleCount }} idle shown</span
          >
          <span v-if="hiddenIdleCount" class="quiet" data-cy="cast-idle-hidden"
            >{{ hiddenIdleCount }} idle hidden</span
          >
        </div>
        <ol
          v-if="agents.length"
          class="agent-chips"
          data-cy="cast-children-strip"
          @pointerenter="hold('pointer', true)"
          @pointerleave="hold('pointer', false)"
          @focusin="hold('focus', true)"
          @focusout="focusLeaves"
        >
          <li
            v-for="(card, index) in agents"
            :key="`chip-${card.conversation}`"
            :ref="(cell) => nearView.watchCell(cell, card.conversation)"
            v-bind="nearView.cellProps(card.conversation, index)"
          >
            <!-- The card: its press opens that agent's conversation, and its figures sit under the press so the context figure can be a press of its own. -->
            <div
              v-if="nearView.drawn(card.conversation, index)"
              class="chip-card"
              :class="{ flat: !canOpen }"
            >
              <div
                v-bind="canOpen ? { role: 'button', tabindex: 0, title: `Open ${card.name}` } : {}"
                class="agent-chip"
                :aria-description="asTheRailSays(card.conversation, card.facets).detail"
                :class="{ flat: !canOpen }"
                :data-worker="listedCard(card)?.worker ? true : undefined"
                :data-conversation="card.conversation"
                @click="canOpen && emit('openConversation', card.conversation)"
                v-button-keys
              >
                <!-- Plate, name, profile and state, with a chevron when it can be opened; then one task line, what it said, and its figures under a line. -->
                <ConversationRow
                  class="team-identity"
                  plate="row"
                  id-prefix="cast"
                  :row="{
                    id: card.conversation,
                    facets: asTheRailSays(card.conversation, card.facets).facets,
                    plateLabel: card.name,
                    head: 'plain',
                    title: card.name,
                    marks: [
                      ...(taskLine(card)
                        ? [
                            {
                              key: 'label',
                              text: taskLine(card)!.label,
                              tone: 'label',
                              hint: [taskLine(card)!.key, taskLine(card)!.title]
                                .filter(Boolean)
                                .join(' · '),
                              cy: `cast-tile-label-${card.conversation}`,
                            },
                          ]
                        : []),
                      ...(card.conversation === conversation
                        ? [
                            {
                              key: 'owner',
                              text: 'this conversation',
                              cy: `cast-tile-owner-${card.conversation}`,
                            },
                          ]
                        : []),
                    ],
                    status: {
                      profile:
                        card.identity === card.name ||
                        asTheRailSays(card.conversation, card.facets).server
                          ? null
                          : card.identity,
                      server: asTheRailSays(card.conversation, card.facets).server,
                      word: chipWord(card) || null,
                      detail: asTheRailSays(card.conversation, card.facets).detail ?? undefined,
                    },
                  }"
                  :cy="{
                    title: `cast-tile-name-${card.conversation}`,
                    word: `cast-tile-word-${card.conversation}`,
                    profile: `cast-tile-profile-${card.conversation}`,
                  }"
                >
                  <template #aside>
                    <span class="chip-aside">
                      <span
                        v-if="(listedCard(card)?.startedHereCount ?? 0) > 0"
                        class="chip-started"
                        role="img"
                        :title="`Started here: ${listedCard(card)!.startedHereCount}`"
                        :aria-label="`Started here: ${listedCard(card)!.startedHereCount}`"
                        :data-cy="`cast-tile-started-${card.conversation}`"
                        ><svg class="icon" aria-hidden="true"><use href="#i-users" /></svg
                        >{{ listedCard(card)!.startedHereCount }}</span
                      >
                      <svg v-if="canOpen" class="icon team-chevron" aria-hidden="true">
                        <use href="#i-chevron" />
                      </svg>
                    </span>
                  </template>
                </ConversationRow>
              </div>
              <div
                v-if="underLine(card) || taskLine(card)?.more"
                class="chip-task"
                :title="underLine(card)?.hint"
              >
                <span
                  v-if="underLine(card)?.titled"
                  class="chip-task-text chip-title"
                  :data-cy="`cast-tile-title-${card.conversation}`"
                  >{{ underLine(card)!.text }}</span
                ><MarkdownWords
                  v-else-if="underLine(card)"
                  compact
                  class="chip-task-text"
                  :text="underLine(card)!.text"
                  :session-id="card.conversation"
                  :data-cy="`cast-tile-piece-${card.conversation}-${taskLine(card)!.key}`"
                /><span
                  v-if="(taskLine(card)?.more ?? 0) > 0"
                  class="chip-more"
                  :title="`${taskLine(card)!.more} more open`"
                  :data-cy="`cast-tile-piece-${card.conversation}-more`"
                  >+{{ taskLine(card)!.more }}</span
                >
              </div>
              <div
                v-if="saysLine(card)"
                class="chip-says"
                :title="saysLine(card)!.text"
                :data-cy="`cast-tile-${saysLine(card)!.waiting ? 'on-purpose' : 'status'}-${card.conversation}`"
              >
                <MarkdownWords :text="saysLine(card)!.text" :session-id="card.conversation" />
              </div>
              <span
                v-if="telemetry.get(card.conversation)"
                class="chip-telemetry"
                :data-cy="`cast-tile-telemetry-${card.conversation}`"
              >
                <RunFigures v-bind="runOf(card)">
                  <!-- The context figure is the press for Compact now, and its confirm opens under the row. -->
                  <span v-if="canCompact" class="chip-compact">
                    <CardCompactDoor
                      :capability="compactCapability(card)"
                      :conversation="compactionOf(card)"
                      :hint="contextTitle(facts(card))"
                      @compact-now="compactCard(card.conversation)"
                      @confirming="(open) => asks(card.conversation, open)"
                    >
                      <ContextFigure
                        :figure="facts(card).context.value"
                        :limit="facts(card).contextLimit"
                      />
                    </CardCompactDoor>
                  </span>
                  <ContextFigure
                    v-else
                    :figure="facts(card).context.value"
                    :limit="facts(card).contextLimit"
                    :title="contextTitle(facts(card))"
                    :aria-label="contextTitle(facts(card))"
                  />
                </RunFigures>
              </span>
              <p
                v-if="compactRefused.get(card.conversation)"
                class="chip-refused"
                role="status"
                :data-cy="`cast-tile-compact-refused-${card.conversation}`"
              >
                {{ compactRefused.get(card.conversation) }}
              </p>
            </div>
            <ModelPicker
              v-if="nearView.drawn(card.conversation, index) && pickerOf(card)"
              :ref="
                (picker) =>
                  picker
                    ? pickers.set(card.conversation, picker as InstanceType<typeof ModelPicker>)
                    : pickers.delete(card.conversation)
              "
              faceless
              v-bind="pickerOf(card)!"
            />
          </li>
        </ol>
        <button
          v-if="wanted.length > FEW && (folded || everyone)"
          type="button"
          class="bb-link everyone"
          :aria-expanded="!folded"
          data-cy="cast-everyone"
          @click="everyone = !everyone"
        >
          {{ folded ? `Show all ${wanted.length}` : 'Show less' }}
        </button>
        <p v-if="!agents.length && hiddenIdleCount" class="quiet" data-cy="cast-idle-empty">
          All sub agents are idle.
        </p>
      </CardSection>
      <!-- Keep children in the strip and task navigation in work rows rather than repeat full child cards here. Retain `cast-children-doubt` and `-short`: they disclose whether a shortened read can be trusted. -->
      <p v-if="view.childList.doubt" class="bb-note-box" data-cy="cast-children-doubt">
        <strong>The list of spawned conversations may not be current</strong>
        {{ LIST_DOUBT_WORDS[view.childList.doubt] }}
      </p>
      <p v-if="view.childList.short > 0" class="bb-note-box" data-cy="cast-children-short">
        <strong>That list is short</strong>
        Couldn’t read {{ view.childList.short }} {{ view.childList.short === 1 ? 'row' : 'rows' }}.
        A conversation may be missing.
      </p>
      <!-- Omit the general coverage reassurance but retain incomplete-read warnings: `cast-children-doubt` for unreadable sources, and `cast-children-short` for dropped rows. -->

      <!-- Show one refusal for the whole round trip because `answered` describes one read. If it did not answer, the strip, lists and timestamp are the last successful reading and must be marked as possibly stale through `THE_READ_DID_NOT_ANSWER` (`working-together.ts`). -->
      <p v-if="view.refusal" class="bb-note-box" data-cy="cast-refusal">
        <strong>This may not be current</strong>
        {{ view.refusal }}
      </p>

      <!-- 🔴 **One moment, over all three lists** — `543` stamps it last over one synchronous
           aggregate, which is the condition `540` said a single timestamp depended on. ⛔ Absent
           while the newest read answered: the band is read again on every move of its work. -->
      <p v-if="view.asOf" class="covers" data-cy="cast-age">
        Last read {{ view.asOf }}. It’s read again when its work moves.
      </p>
    </template>
  </section>
</template>

<style scoped>
.cast {
  display: flex;
  flex-direction: column;

  gap: var(--space-4);
}

.quiet {
  margin: 0;
  color: var(--text);
  font-size: var(--type-caption);
  line-height: 1.5;
}

/* 🔴 **631 · the children, across the top of the band.**
   ⛔ **`--tile` is the arithmetic, once**: the drawer is ~344px, so a tile must be under half of it
   for two to sit together, and under a third for three. ⚠️ A hand-tuned width per breakpoint is the
   thing this avoids. */
.sub-agents {
  margin: 0;
}

/*
 * Fit as many agent chips per row as the box allows.
 */
.agent-chips {
  display: grid;
  margin: 0;
  padding: 0;
  gap: var(--space-4);
  /* ⚑ v3: two cards a row, at every width the panel takes. */
  grid-template-columns: repeat(2, minmax(0, 1fr));
  list-style: none;
}

/* ⚑ Each card takes its row's height, so a card with a word and one without line up. */
.agent-chips > li {
  display: flex;
  min-width: 0;
}

/*
 * Near the panel's 360px minimum, use one chip per line so name, profile and run settings remain readable.
 */
@container agent-card (max-width: 439px) {
  .agent-chips {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* ⚑ **v3's card** — its identity row, then what it runs on under a line; a press opens
   that agent's conversation. */
.chip-card {
  display: flex;
  width: 100%;
  min-width: 0;
  flex-direction: column;
  padding: var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-md);
  background: var(--panel);
  color: var(--text);
  font-size: var(--type-small);
  gap: var(--space-4);
}
.chip-card:not(.flat):has(.agent-chip:hover) {
  border-color: var(--accent-border);
  background: var(--accent-mix-4);
}
.agent-chip {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  border-radius: var(--radius-sm);
  cursor: pointer;
  gap: var(--space-4);
  text-align: left;
}
.agent-chip.flat {
  cursor: default;
}
.team-identity {
  display: grid;
  min-width: 0;
  align-items: center;
  gap: var(--space-3);
  grid-template-columns: auto minmax(0, 1fr) auto;
}

.chip-aside {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
}
.chip-started {
  display: inline-flex;
  align-items: center;
  color: var(--muted);
  font-size: var(--type-caption);
  font-variant-numeric: tabular-nums;
  gap: var(--space-1);
}
.chip-started .icon {
  width: 12px;
  height: 12px;
}
.team-chevron {
  width: 10px;
  height: 10px;
  color: var(--muted);
  transform: rotate(0deg);
}

/* ⚑ The dot before its state — its plate's own priority colour, as the card's header draws it. */
.chip-dot {
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: var(--_c);
}

/* The card's task line, what it said, and its figures under a line. */
.chip-task {
  display: flex;
  min-width: 0;
  margin: 0;
  align-items: center;
  color: var(--text-soft);
  font-size: var(--type-caption);
  gap: var(--space-3);
}
.chip-task-text {
  overflow: hidden;
  min-width: 0;
  flex: 1 1 auto;
  text-overflow: ellipsis;
}
.chip-title {
  color: var(--text);
  font-weight: var(--fw-semibold);
  white-space: nowrap;
}
.team-identity :deep(.row-mark.label) {
  min-height: 0;
  line-height: 1;
  padding: 0;
  border-color: transparent;
  background: none;
  font-family: var(--font-mono);
  font-weight: var(--fw-normal);
}
.chip-more {
  flex: none;
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  color: var(--muted);
}
.chip-says {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.chip-telemetry {
  display: grid;
  margin-top: auto;
  align-items: center;
  justify-items: start;
  grid-template-columns: minmax(0, 1fr) auto;
  padding-top: var(--space-3);
  border-top: var(--border-width) solid var(--line);
  color: var(--text-soft);
  font-size: var(--type-caption);
  gap: var(--space-2) var(--space-5);
}
.chip-compact {
  display: contents;
}
.chip-telemetry :deep(.compact-door) {
  justify-self: stretch;
  grid-column: 1 / -1;
}
.chip-telemetry > *,
.chip-telemetry :deep(.compact-press) {
  max-width: 100%;
}
.chip-refused {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
}
/* ⚑ v3's totals: "● 0 active" and "● 6 idle", each a small chip. */
.team-totals {
  display: inline-flex;
  flex-wrap: wrap;
  font-weight: var(--fw-normal);
  gap: var(--space-2);
}

.team-total {
  display: inline-flex;
  align-items: center;
  padding: 1px var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--wash-2);
  color: var(--muted);
  font-size: var(--type-caption);
  gap: var(--space-2);
  white-space: nowrap;
}

.team-total strong {
  color: var(--text-soft);
}

.team-total.is-active {
  border-color: var(--accent-border);
  background: var(--accent-mix-8);
}

.team-total.is-active strong {
  color: var(--accent-text);
}

.team-total .chip-dot {
  background: var(--muted);
}

.team-total.is-active .chip-dot {
  background: var(--accent);
}

.everyone {
  align-self: flex-start;
  font-size: var(--type-small);
}

.cast-idle-choice {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
.cast-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
/* The order button and the idle window share one size, so the row reads as one line. */
.cast-control {
  height: calc(1lh + 2 * var(--space-1) + 2 * var(--border-width));
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: var(--type-caption);
  line-height: var(--leading-normal);
  cursor: pointer;
}
select.cast-control {
  color: var(--text);
}
.cast-control[aria-pressed='true'] {
  color: var(--accent-text);
  background: var(--panel);
}
</style>
