<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ProcessMemory } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import BrandMark from '../components/BrandMark.vue'
import ConversationRow from '../components/ConversationRow.vue'
import ToastStack from '../components/ToastStack.vue'
import { processMemoryWords } from '../lib/process-memory'
import { readOrNull } from '../lib/read-or-null'
import ConversationGroup from '../components/ConversationGroup.vue'
import type { RailRow } from '../composables/useRailRows'
import { starredRailRows, useRailSections } from '../composables/useRailSections'
import { useRailRowViews } from '../composables/useRailRowViews'
import { useProviderLabel } from '../composables/useProviderLabel'
import type { AgentIdentities, LibraryEntry } from '../../../shared/runtime-ipc'

const props = defineProps<{
  mac: string
  connected: boolean
  coverageComplete: boolean
  minute: number
  waitingCount: number | null
  conversations: readonly RailRow[] | null
  starredEntries?: ReadonlyMap<string, LibraryEntry>
  running: readonly RailRow[] | null
  conversation: string | null
  notice?: string | null
  agents?: AgentIdentities | null
}>()
const emit = defineEmits<{ open: [id: string]; new: [] }>()
defineSlots<{ waiting(): unknown; conversation(): unknown; new: () => unknown }>()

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
const views = useRailRowViews(groupProps, sections, minute, ref(new Map()), useProviderLabel())

const memory = ref<ProcessMemory | null>(null)
const bytesByConversation = computed(
  () =>
    new Map(memory.value?.conversations.map(({ conversation, bytes }) => [conversation, bytes])),
)
const totalMemory = computed(() => {
  const rows = props.running
  if (rows === null || memory.value === null || memory.value.unmeasured) return null
  let total = 0
  for (const row of rows) {
    const bytes = bytesByConversation.value.get(row.sessionId)
    if (bytes === undefined) return null
    total += bytes
  }
  return processMemoryWords(total)
})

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
defineExpose({ showConversation })
</script>

<template>
  <div class="phone-companion" :class="{ conversing: screen === 'conversation' }">
    <header class="phone-head">
      <div class="phone-brand"><BrandMark /> BroCrew</div>
      <button type="button" class="phone-status-link" @click="go('status')">
        Status <span v-if="running !== null">{{ running.length }} running</span>
      </button>
    </header>
    <div class="phone-connection">
      <span class="phone-dot" :data-on="connected || undefined"></span>
      <span
        >{{ mac }}
        <span class="phone-muted">· {{ connected ? 'Connected' : 'Disconnected' }}</span></span
      >
    </div>
    <p v-if="!connected" class="phone-stale" role="status">Data is out of date</p>
    <div ref="pages" class="phone-pages">
      <section
        v-show="screen === 'waiting'"
        class="phone-page"
        aria-label="Waiting on you"
        data-screen="waiting"
        tabindex="-1"
      >
        <div class="phone-title">
          <h1>Waiting on you</h1>
          <span v-if="waitingCount" class="phone-count">{{ waitingCount }}</span>
        </div>
        <div class="phone-scroll" :inert="!connected || undefined"><slot name="waiting" /></div>
      </section>
      <section
        v-show="screen === 'conversations'"
        class="phone-page"
        aria-label="Conversations"
        data-screen="conversations"
        tabindex="-1"
      >
        <div class="phone-title">
          <h1>Conversations</h1>
          <button type="button" :disabled="!connected" @click="newConversation">
            New conversation
          </button>
          <span v-if="conversations?.length" class="phone-count">{{
            coverageComplete ? conversations.length : `${conversations.length} shown`
          }}</span>
        </div>
        <div class="phone-scroll">
          <p v-if="conversations === null" class="phone-empty" role="status">
            Conversations unavailable
          </p>
          <p v-else-if="conversations.length === 0" class="phone-empty">
            {{ coverageComplete ? 'No conversations' : 'No conversations shown' }}
          </p>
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
        <div class="phone-title">
          <button type="button" class="phone-back" @click="back">
            <span aria-hidden="true">‹</span> Back
          </button>
          <h1>New conversation</h1>
        </div>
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
        <div class="phone-conversation-title">
          <button type="button" class="phone-back" @click="back">
            <span aria-hidden="true">‹</span> Back
          </button>
        </div>
        <div
          v-if="conversation !== null"
          class="phone-conversation-body"
          :inert="!connected || undefined"
        >
          <slot name="conversation" />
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
          <button type="button" class="phone-back" @click="back">
            <span aria-hidden="true">‹</span> Back
          </button>
          <h1>Status</h1>
        </div>
        <div class="phone-scroll phone-status">
          <dl class="phone-totals">
            <div>
              <dt>agents running</dt>
              <dd>{{ running?.length ?? '—' }}</dd>
            </div>
            <div>
              <dt>total agent memory</dt>
              <dd>{{ totalMemory ?? '—' }}</dd>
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
                <span v-if="bytesByConversation.has(row.sessionId)" class="phone-memory">
                  {{ processMemoryWords(bytesByConversation.get(row.sessionId)!) }}
                </span>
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
        Waiting on you <span v-if="waitingCount">{{ waitingCount }}</span>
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
.phone-connection,
.phone-tabs {
  background: var(--rail);
}
.phone-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-8) var(--space-9) var(--space-5);
}
.phone-brand {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  font-size: var(--type-heading);
  font-weight: var(--fw-semibold);
}
.phone-status-link span {
  margin-inline-start: var(--space-3);
  color: var(--success);
}
.phone-connection {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-9) var(--space-7);
  font-size: var(--type-caption);
}
.phone-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--waiting);
}
.phone-dot[data-on] {
  background: var(--success);
}
.phone-muted {
  color: var(--muted);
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
.phone-count {
  padding: var(--space-1) var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--panel-2);
  color: var(--muted);
  font-size: var(--type-caption);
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
/* On the phone a conversation is its transcript and message box; Graph and Files wait. */
.phone-conversation :deep(.main-tabs) {
  display: none;
}
/* The agent's words get a surface of their own, so a theme's picture never runs under them. */
.phone-conversation :deep(.msg.assistant .msg-body) {
  padding: var(--space-8);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
}
/* A short screen is usually the keyboard. The bars and an eight-line draft would leave Send no
   room; the connection line stays, and Back still leads out of the conversation. */
@media (max-height: 600px) {
  .conversing > .phone-head,
  .conversing > .phone-tabs {
    display: none;
  }
  .conversing :deep(.composer textarea) {
    max-height: calc(4 * var(--line) + 2 * var(--pad-block));
  }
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
.phone-memory {
  font-weight: var(--fw-semibold);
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
  padding: var(--space-4) var(--space-5) var(--space-10);
  border-top: var(--border-width) solid var(--line);
}
.phone-tabs button {
  flex: 1;
  border-color: transparent;
  background: none;
  color: var(--muted);
  white-space: nowrap;
}
.phone-tabs button[aria-current] {
  border-color: var(--accent-border-weak);
  background: var(--accent-fill);
  color: var(--accent-text);
}
</style>
