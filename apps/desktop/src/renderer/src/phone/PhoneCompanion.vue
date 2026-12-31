<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useClientApi } from '../client-provider/injection'
import BackButton from '../components/BackButton.vue'
import NewConversationButton from '../components/NewConversationButton.vue'
import BrandLockup from '../components/BrandLockup.vue'
import ConversationListStatus from '../components/ConversationListStatus.vue'
import AgentRows from '../components/AgentRows.vue'
import ToastStack from '../components/ToastStack.vue'
import WaitingBadge from '../components/WaitingBadge.vue'
import WorkingCount from '../components/WorkingCount.vue'
import { NOT_MEASURED } from '../lib/agent-panel'
import { PARTIAL_WAITING_COUNT } from '../lib/live-signal'
import { agentTotals } from '../lib/agents-open'
import { screenFacts, useWhoCalledWhom } from '../composables/useWhoCalledWhom'
import { readOrNull } from '../lib/read-or-null'
import ConversationGroup from '../components/ConversationGroup.vue'
import LibraryEmptyState from '../components/LibraryEmptyState.vue'
import type { RailRow } from '../composables/useRailRows'
import { starredRailRows, useRailSections } from '../composables/useRailSections'
import { useRailRowViews } from '../composables/useRailRowViews'
import type { ReadConversationIdentities } from '../composables/useConversationIdentities'
import { useProviderLabel } from '../composables/useProviderLabel'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'
import type { RecentConversation } from '../../../shared/listing-published'
import { HELD_WHILE_AWAY } from '../lib/held-while-away'

const props = defineProps<{
  mac: string
  connected: boolean
  /** Not connected for so long that scanning again may be what helps. */
  staysAway?: boolean
  coverageComplete: boolean
  minute: number
  waitingCount: number | null
  /** The count was read in part, as the Mac rail's badge says. */
  waitingPartial?: boolean
  /** The rail's rows, drawn from the rail's own reads; null until there are any to draw. */
  conversations: readonly RailRow[] | null
  /** The quick first read the rail shows while the whole list is read. */
  initialRecent?: readonly RecentConversation[]
  conversationError?: string | null
  starredEntries?: ReadonlyMap<string, LibraryEntry>
  conversation: string | null
  conversationReady?: boolean
  notice?: string | null
  agents?: AgentIdentities | null
  readIdentities?: ReadConversationIdentities
  identityRevision?: number
}>()
const emit = defineEmits<{ open: [id: string]; new: [] }>()
defineSlots<{
  waiting(): unknown
  conversation(props: { back: () => void }): unknown
  heading: (props: { back: () => void }) => unknown
  new: () => unknown
}>()

type Screen = 'waiting' | 'conversations' | 'conversation' | 'status' | 'new'
const screen = ref<Screen>('waiting')
const pages = ref<HTMLElement | null>(null)
const client = useClientApi()
const minute = computed(() => props.minute)
const groupProps = {
  get agents() {
    return props.agents ?? null
  },
  workspaceFolder: null,
  get readIdentities() {
    return props.readIdentities
  },
  get identityRevision() {
    return props.identityRevision
  },
}
const noStars = new Map<string, LibraryEntry>()
const initialRecent = computed(() => props.initialRecent ?? [])
const starredRows = computed(() =>
  starredRailRows(props.starredEntries ?? noStars, props.conversations ?? []),
)
const { sections, sectionOpen, rowsIdOf, moreRecent, recentLimit } = useRailSections(
  groupProps,
  computed(() => props.conversations ?? []),
  computed(() => props.conversation),
  computed(() => props.coverageComplete),
  initialRecent,
  starredRows,
)
const views = useRailRowViews(groupProps, sections, minute, useProviderLabel())
/** An empty list says whether there are none at all, or only none on the phone's part of the list. */
const emptyList = computed(() =>
  props.coverageComplete
    ? { title: 'No conversations yet', detail: 'Start one with New.' }
    : { title: 'No conversations to show', detail: "Some aren't listed on the phone." },
)

/**
 * Status shows what the Mac's usage panel shows: the agents open, how many work, and their memory,
 * from the same list and the same memory reading, counted by the same function.
 */
const cast = useWhoCalledWhom()
const facts = screenFacts()
const openAgents = computed(() => cast.runningConversations.value)
const totals = computed(() =>
  agentTotals(openAgents.value, cast.processMemory.value, cast.memoryUnmeasured.value),
)
/** The count card says what the Mac's panel says: how many work, of how many open. */
const workingOf = computed(() =>
  totals.value.open === null ? 'agents working' : `working of ${totals.value.open} agents open`,
)
const memoryHasFigure = computed(
  () => totals.value.memory !== null && totals.value.memory !== NOT_MEASURED,
)

watch([screen, () => props.connected, openAgents], async ([shown, connected], _, onCleanup) => {
  if (!connected) {
    facts.update({ processMemory: new Map(), memoryUnmeasured: null })
    return
  }
  if (shown !== 'status') return
  let current = true
  onCleanup(() => (current = false))
  cast.readAtWork.value?.()
  const reading = await readOrNull(() => client.sessions.processMemory())
  if (!current) return
  facts.update({
    processMemory: new Map(
      (reading?.conversations ?? []).map(({ conversation, bytes }) => [conversation, bytes]),
    ),
    memoryUnmeasured: reading?.unmeasured ?? null,
  })
})

// Each screen is a browser history entry, so the phone's own Back walks back through them. A
// conversation's entry names it, so Back brings back the conversation that was shown there.
interface Entry {
  readonly phoneScreen: Screen
  readonly conversation?: string
}
let entryConversation: string | undefined

function go(next: Screen, conversation = entryConversation): void {
  if (next === screen.value && conversation === entryConversation) return
  history.pushState({ phoneScreen: next, conversation } satisfies Entry, '')
  screen.value = next
  entryConversation = conversation
}

function back(): void {
  history.back()
}

const onPop = (event: PopStateEvent): void => {
  const entry = event.state as Partial<Entry> | null
  const shown = entry?.phoneScreen ?? 'waiting'
  entryConversation = entry?.conversation
  if (shown !== 'conversation' || entryConversation === undefined) {
    screen.value = shown === 'conversation' ? 'conversations' : shown
    return
  }
  screen.value = 'conversation'
  if (entryConversation !== props.conversation) emit('open', entryConversation)
}

onMounted(() => {
  history.replaceState({ phoneScreen: screen.value } satisfies Entry, '')
  window.addEventListener('popstate', onPop)
})
onUnmounted(() => window.removeEventListener('popstate', onPop))

watch(
  () => props.conversation,
  (id) => {
    if (id !== null || screen.value !== 'conversation') return
    screen.value = 'conversations'
    entryConversation = undefined
    history.replaceState({ phoneScreen: 'conversations' } satisfies Entry, '')
  },
)

// A screen opened from the keyboard hides the control that opened it; focus moves to the new one.
watch(screen, async (shown) => {
  await nextTick()
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused !== document.body && focused.checkVisibility())
    return
  pages.value
    ?.querySelector<HTMLElement>(`[data-screen="${shown}"]`)
    ?.focus({ preventScroll: true })
})

function open(id: string): void {
  emit('open', id)
  showConversation(id)
}

function newConversation(): void {
  emit('new')
  go('new')
}

function showConversation(id: string): void {
  go('conversation', id)
}
defineExpose({ showConversation, screen })
</script>

<template>
  <div class="phone-companion" :class="{ conversing: screen === 'conversation' }">
    <header class="phone-head">
      <BrandLockup />
      <span
        class="phone-dot"
        :data-on="connected || undefined"
        :title="`${mac} · ${connected ? 'Connected' : 'Disconnected'}`"
      ></span>
      <span class="phone-spacer"></span>
      <NewConversationButton
        v-if="screen === 'conversations'"
        class="phone-new"
        label="New"
        touch
        :disabled="!connected"
        @click="newConversation"
      />
      <button type="button" class="phone-head-button phone-status-link" @click="go('status')">
        <template v-if="totals.working !== null"
          ><WorkingCount :count="totals.working" compact /> working</template
        >
        <template v-else>Status</template>
      </button>
    </header>
    <p v-if="!connected" class="phone-stale" role="status">
      {{
        staysAway
          ? 'Not connected. If this lasts, scan the QR code again from your computer.'
          : 'Not connected. Trying again…'
      }}
    </p>
    <div ref="pages" class="phone-pages">
      <section
        v-show="screen === 'waiting'"
        class="phone-page"
        aria-label="Waiting on you"
        data-screen="waiting"
        tabindex="-1"
      >
        <div class="phone-scroll" v-bind="connected ? {} : HELD_WHILE_AWAY">
          <slot name="waiting" />
        </div>
      </section>
      <section
        v-show="screen === 'conversations'"
        class="phone-page"
        aria-label="Conversations"
        data-screen="conversations"
        tabindex="-1"
      >
        <div class="phone-scroll">
          <div class="phone-empty">
            <ConversationListStatus
              :loading="conversations === null || initialRecent.length > 0"
              :error="conversationError ?? null"
            />
          </div>
          <div v-if="conversations !== null && sections.length === 0" class="phone-empty">
            <LibraryEmptyState v-bind="emptyList" />
          </div>
          <div :inert="!connected || undefined">
            <ConversationGroup
              v-for="section in sections"
              :key="section.key"
              :section="section"
              :rows-id="rowsIdOf(section.key)"
              :collapsed="false"
              touch
              :views="views"
              :on-screen-id="conversation"
              :agents="agents"
              :rail-minute="minute"
              :more-recent="moreRecent"
              :show-stars="false"
              :starred-entries="starredEntries ?? noStars"
              @fold="sectionOpen[section.key].value = !sectionOpen[section.key].value"
              @more="recentLimit += moreRecent"
              @select="(_, id) => open(id)"
            />
          </div>
        </div>
      </section>
      <section
        v-if="screen === 'new'"
        class="phone-page"
        aria-label="New conversation"
        data-screen="new"
        tabindex="-1"
      >
        <slot name="heading" :back="back" />
        <div class="phone-conversation-body" v-bind="connected ? {} : HELD_WHILE_AWAY">
          <slot name="new" />
        </div>
      </section>
      <section
        v-show="screen === 'conversation'"
        class="phone-page phone-conversation"
        aria-label="Conversation"
        data-screen="conversation"
        tabindex="-1"
      >
        <div v-if="!conversationReady" class="phone-conversation-title">
          <BackButton class="phone-back" @click="back" />
        </div>
        <div
          v-if="conversation !== null"
          class="phone-conversation-body"
          :inert="(!connected && !conversationReady) || undefined"
        >
          <slot name="conversation" :back="back" />
        </div>
      </section>
      <section
        v-show="screen === 'status'"
        class="phone-page"
        aria-label="Status"
        data-screen="status"
        tabindex="-1"
      >
        <div class="phone-title">
          <BackButton class="phone-back" @click="back" />
          <h1>Status</h1>
        </div>
        <div class="phone-scroll phone-status">
          <dl class="phone-totals">
            <div>
              <dt>{{ workingOf }}</dt>
              <dd>
                <WorkingCount v-if="totals.working !== null" :count="totals.working" compact />
                <template v-else>—</template>
              </dd>
            </div>
            <div>
              <dt>total agent memory</dt>
              <dd :class="{ 'phone-unmeasured': !memoryHasFigure }">
                {{ totals.memory ?? 'not read yet' }}
              </dd>
            </div>
          </dl>
          <p v-if="openAgents === null" role="status">Agent status unavailable</p>
          <div v-else :inert="!connected || undefined">
            <AgentRows :agents="openAgents" heading="Agent" none="No agents running" @open="open" />
          </div>
        </div>
      </section>
      <div class="phone-notice"><ToastStack :notice="notice" /></div>
    </div>
    <nav class="phone-tabs" aria-label="Phone companion">
      <button
        type="button"
        :aria-current="screen === 'waiting' ? 'page' : undefined"
        @click="go('waiting')"
        :aria-label="
          waitingPartial ? ['Waiting on you', waitingCount || ''].join(' ').trim() : undefined
        "
        :aria-description="waitingPartial ? PARTIAL_WAITING_COUNT : undefined"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-bang" /></svg>
        Waiting on you
        <WaitingBadge :count="waitingCount ?? 0" :partial="waitingPartial ?? false" />
      </button>
      <button
        type="button"
        :aria-current="
          screen === 'conversation' || screen === 'conversations' || screen === 'new'
            ? 'page'
            : undefined
        "
        @click="go('conversations')"
      >
        Conversations
      </button>
    </nav>
  </div>
</template>

<style scoped>
/* The phone's own layout over the shared screens: edge to edge, on the Mac's theme. */
.phone-companion {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  height: 100dvh;
  color: var(--text);
  background-color: var(--conversation-bg-color, var(--panel));
  background-image: var(--conversation-bg-image, none);
  background-position: var(--conversation-bg-position, 0% 0%);
  background-repeat: var(--conversation-bg-repeat, repeat);
  background-size: var(--conversation-bg-size, auto);
}
/* The shared screens paint the same picture; pinned to the screen, it meets the shell's seamlessly. */
.phone-companion,
.phone-companion :deep(.bb-conversation-ground) {
  background-attachment: fixed;
}
/* Safari zooms into a field with smaller letters, and stays there with the right edge cut off. */
.phone-companion :deep(:is(textarea, input, select)) {
  font-size: var(--type-touch-field);
}
/* The sentence under a message comes into view with the end of it, so no way to the end is offered. */
.phone-companion :deep(.message-path-failure) {
  scroll-margin-bottom: var(--space-20);
}
/* Every file from a phone lies outside the agent's folder, so saying it helps nobody here. */
.phone-companion :deep(:is([data-cy='attached-outside'], [data-cy='queued-attached-outside'])) {
  display: none;
}
/* A file's whole name opens it, and is tall enough for a finger; copying its path is the Mac's. */
.phone-companion :deep([data-message-path-copy]) {
  display: none;
}
.phone-companion :deep(.message-path:has([data-message-path])) {
  display: inline-flex;
  position: relative;
  line-height: 2;
}
.phone-companion :deep([data-message-path]) {
  height: 1lh;
  align-self: flex-end;
  font-size: var(--type-code-inline);
  color: var(--accent-text);
}
.phone-companion :deep([data-message-path]::after) {
  position: absolute;
  inset: 0;
  content: '';
}
.phone-companion :deep(.message-path:has([data-message-path]) .message-path-text) {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.phone-companion :deep(.file-row:has(.opens)) {
  justify-content: center;
  min-height: 44px;
}
.phone-companion :deep(.file-row:has(.opens) .title) {
  color: var(--accent-text);
  font-size: var(--type-small);
}
.phone-companion :deep(.file-row.shown .acts :is(button, a)) {
  min-height: 44px;
}
/* What a shown file is for stands whole under its title: the phone has no Files page that says it. */
.phone-companion :deep(.file-row.shown > .what + .what:has(.words)) {
  order: 1;
  height: auto;
  flex: 1 0 100%;
  flex-wrap: nowrap;
  align-items: baseline;
}
.phone-companion :deep(.file-row.shown > .what + .what:has(.words)::before) {
  content: none;
}
.phone-companion :deep(.file-row.shown .words) {
  flex: 0 1 auto;
  white-space: normal;
}
.phone-companion :deep(.file-row .opens) {
  display: block;
  color: var(--accent-text);
}
.phone-head,
.phone-tabs {
  background: var(--rail);
}
/* Thin chrome: one bar on top and one below, so the screen's own content gets the height. */
.phone-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-4);
  min-height: 44px;
  padding: 0 var(--space-3) 0 var(--space-6);
}
/* The shared name remains beside the mark in the bar's own type. */
.phone-head :deep(.brand-copy) {
  display: contents;
}
.phone-head :deep(.brand-name) {
  font-size: var(--type-heading);
  font-weight: var(--fw-semibold);
}
.phone-spacer {
  flex: 1;
}
.phone-head-button {
  min-height: 44px;
  padding: 0 var(--space-5);
  border: none;
  background: none;
}
.phone-status-link {
  color: var(--success);
}
.phone-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--waiting);
}
.phone-dot[data-on] {
  background: var(--success);
}
.phone-stale {
  margin: 0;
  padding: var(--space-7) var(--space-9);
  border-block: var(--border-width) solid var(--waiting);
  background: var(--waiting-bg);
  color: var(--waiting);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
}
.phone-pages {
  position: relative;
  flex: 1;
  min-height: 0;
}
.phone-pages [inert] {
  opacity: 0.5;
}
/* Only what can't be pressed: the words around it, and those typed, are still there to read and copy. */
.phone-pages :deep([data-held-while-away] :is(button, a, select)) {
  opacity: 0.5;
}
.phone-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.phone-page[data-screen='conversations'] {
  background: var(--rail);
}
.phone-page:focus {
  outline: none;
}
.phone-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-5);
  padding: var(--space-10) var(--space-9) var(--space-8);
}
.phone-title h1 {
  margin: 0;
  font-size: var(--type-title);
}
/* Words on the conversation background, in the text made for it where a theme paints one: the
   shell's own, and a slot's before its surface, which paints its own background, arrives. */
.phone-title h1,
.phone-status h2,
.phone-status > p,
.phone-conversation-body {
  color: var(--conversation-ink, var(--text));
}
.phone-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}
/* The shared Waiting page fills the screen below the heading, short or long. */
.phone-scroll > :deep(.waiting-surface) {
  min-height: 100%;
}
/* This page scrolls, not the list in it, so what stays in view in the list does so here. */
.phone-scroll > :deep(.waiting-surface > .attention-list) {
  overflow: visible;
}
.phone-empty {
  padding: 0 var(--space-9);
}
/* Back belongs to browser navigation; the pane below owns the shared conversation header. */
.phone-conversation-title {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  padding: var(--space-6) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
}
.phone-conversation-body {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}
/* The shared pane supplies the conversation header; the global bars give it the height. */
.conversing > .phone-head,
.conversing > .phone-tabs {
  display: none;
}
.phone-status {
  padding: 0 var(--space-9);
}
.phone-status h2 {
  margin: 0 0 var(--space-5);
  font-size: var(--type-reading);
}
.phone-totals {
  display: flex;
  gap: var(--space-6);
  margin: 0 0 var(--space-16);
}
/* The figure reads first, its label beneath, as in the approved Status picture. */
.phone-totals div {
  display: flex;
  flex: 1;
  flex-direction: column-reverse;
  gap: var(--space-3);
  padding: var(--space-9) var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
}
.phone-totals dt {
  color: var(--muted);
  font-size: var(--type-caption);
}
.phone-totals dd {
  margin: 0;
  font-size: var(--type-display);
  font-weight: var(--fw-semibold);
}
.phone-totals dd.phone-unmeasured {
  color: var(--muted);
  font-size: var(--type-reading);
  font-weight: normal;
}
.phone-notice {
  position: absolute;
  inset-inline: var(--space-6);
  bottom: var(--space-6);
  pointer-events: none;
}
button {
  min-height: 44px;
  padding: var(--space-4) var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: 0;
  color: inherit;
  background: var(--panel-2);
}
.phone-back {
  flex: none;
  padding-inline: var(--space-3);
  border: none;
  background: none;
  color: var(--accent-text);
}
.phone-tabs {
  display: flex;
  flex: none;
  gap: var(--space-4);
  padding: 0 var(--space-3);
  border-top: var(--border-width) solid var(--line);
}
.phone-tabs button {
  flex: 1;
  border-color: transparent;
  background: none;
  color: var(--muted);
  white-space: nowrap;
}
.phone-tabs .icon {
  width: 14px;
  height: 14px;
  margin-right: var(--space-2);
  vertical-align: -2px;
}
.phone-tabs button[aria-current] {
  border-color: var(--accent-border-weak);
  background: var(--accent-fill);
  color: var(--accent-text);
}
</style>
