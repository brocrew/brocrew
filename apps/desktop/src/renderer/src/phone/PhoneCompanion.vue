<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ProcessMemory } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import BackButton from '../components/BackButton.vue'
import NewConversationButton from '../components/NewConversationButton.vue'
import BrandLockup from '../components/BrandLockup.vue'
import ConversationRow from '../components/ConversationRow.vue'
import ConversationListStatus from '../components/ConversationListStatus.vue'
import RunFigures from '../components/RunFigures.vue'
import ToastStack from '../components/ToastStack.vue'
import WaitingBadge from '../components/WaitingBadge.vue'
import WorkingCount from '../components/WorkingCount.vue'
import { processMemoryWords } from '../lib/process-memory'
import { NOT_MEASURED, totalMemoryWords } from '../lib/agent-panel'
import { readOrNull } from '../lib/read-or-null'
import ConversationGroup from '../components/ConversationGroup.vue'
import LibraryEmptyState from '../components/LibraryEmptyState.vue'
import type { RailRow } from '../composables/useRailRows'
import { starredRailRows, useRailSections } from '../composables/useRailSections'
import { useRailRowViews } from '../composables/useRailRowViews'
import type { ReadConversationIdentities } from '../composables/useConversationIdentities'
import { useProviderLabel } from '../composables/useProviderLabel'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'

const props = defineProps<{
  mac: string
  connected: boolean
  coverageComplete: boolean
  minute: number
  waitingCount: number | null
  /** The count was read in part, as the Mac rail's badge says. */
  waitingPartial?: boolean
  conversations: readonly RailRow[] | null
  conversationError?: string | null
  starredEntries?: ReadonlyMap<string, LibraryEntry>
  running: readonly RailRow[] | null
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
  form: 'phone' as const,
}
const noStars = new Map<string, LibraryEntry>()
const starredRows = computed(() =>
  starredRailRows(props.starredEntries ?? noStars, props.conversations ?? []),
)
const { sections, sectionOpen, rowsIdOf, moreRecent, recentLimit } = useRailSections(
  groupProps,
  computed(() => props.conversations ?? []),
  computed(() => props.conversation),
  computed(() => props.coverageComplete),
  ref([]),
  starredRows,
)
const titleSections = computed(() =>
  screen.value === 'status'
    ? [...sections.value, { open: true, rows: props.running ?? [] }]
    : sections.value,
)
const views = useRailRowViews(groupProps, titleSections, minute, ref(new Map()), useProviderLabel())
/** An empty list says whether there are none at all, or only none on the phone's part of the list. */
const emptyList = computed(() =>
  props.coverageComplete
    ? { title: 'No conversations yet', detail: 'Start one with New.' }
    : { title: 'No conversations to show', detail: "Some aren't listed on the phone." },
)

/** A Status row says no model or effort; with the card's words, the memory is its one figure. */
const UNSHOWN = { value: null, why: '' } as const
const memory = ref<ProcessMemory | null>(null)
const bytesByConversation = computed(
  () =>
    new Map(memory.value?.conversations.map(({ conversation, bytes }) => [conversation, bytes])),
)
/** The total memory card's words: the figure, or why there is none, as the Mac says it. */
const totalMemory = computed(() => {
  const rows = props.running
  if (rows === null || memory.value === null) return null
  return totalMemoryWords(rows, bytesByConversation.value, memory.value.unmeasured ?? null)
})
const totalMemoryHasFigure = computed(
  () => totalMemory.value !== null && totalMemory.value !== NOT_MEASURED,
)

watch(
  [screen, () => props.connected, () => props.running],
  async ([shown, connected], _, onCleanup) => {
    if (!connected) {
      memory.value = null
      return
    }
    if (shown !== 'status') return
    let current = true
    onCleanup(() => (current = false))
    const reading = await readOrNull(() => client.sessions.processMemory())
    if (current) memory.value = reading
  },
)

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
        <template v-if="running !== null"
          ><WorkingCount :count="running.length" compact /> running</template
        >
        <template v-else>Status</template>
      </button>
    </header>
    <p v-if="!connected" class="phone-stale" role="status">Data is out of date</p>
    <div ref="pages" class="phone-pages">
      <section
        v-show="screen === 'waiting'"
        class="phone-page"
        aria-label="Waiting on you"
        data-screen="waiting"
        tabindex="-1"
      >
        <div class="phone-scroll" :inert="!connected || undefined"><slot name="waiting" /></div>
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
              :loading="conversations === null"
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
              :other-heading="false"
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
        <div class="phone-conversation-body" :inert="!connected || undefined">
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
              <dt>agents running</dt>
              <dd>
                <WorkingCount v-if="running !== null" :count="running.length" compact />
                <template v-else>—</template>
              </dd>
            </div>
            <div>
              <dt>total agent memory</dt>
              <dd :class="{ 'phone-unmeasured': !totalMemoryHasFigure }">
                {{ totalMemory ?? 'not read yet' }}
              </dd>
            </div>
          </dl>
          <p v-if="running === null" role="status">Agent status unavailable</p>
          <h2 v-else-if="running.length > 0">Running agents</h2>
          <div
            v-for="row in running"
            :key="row.sessionId"
            class="phone-status-row"
            :inert="!connected || undefined"
          >
            <ConversationRow
              :row="views.railView(row, 'agent')"
              :minute="minute"
              id-prefix="phone-status"
            >
              <template #aside>
                <RunFigures
                  v-if="bytesByConversation.has(row.sessionId)"
                  :model="UNSHOWN"
                  :effort="UNSHOWN"
                  :memory="{ value: processMemoryWords(bytesByConversation.get(row.sessionId)!) }"
                  card-words
                />
              </template>
            </ConversationRow>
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
.phone-empty {
  padding: 0 var(--space-9);
}
.phone-status-row {
  padding: var(--space-2) var(--space-3);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--panel);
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
