<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ProcessMemory } from '../../../shared/runtime-ipc'
import { useClientApi } from '../client-provider/injection'
import BrandMark from '../components/BrandMark.vue'
import ConversationGroup from '../components/ConversationGroup.vue'
import ConversationRow from '../components/ConversationRow.vue'
import ToastStack from '../components/ToastStack.vue'
import type { ConversationRowView } from '../lib/conversation-row'
import type { PhoneGroup } from '../lib/phone-groups'
import { processMemoryWords } from '../lib/process-memory'
import { readOrNull } from '../lib/read-or-null'
import { vButtonKeys } from '../lib/button-keys'

const props = defineProps<{
  mac: string
  connected: boolean
  waitingCount: number | null
  /** The list's groups in the order drawn, or null when the list could not be read. */
  groups: readonly PhoneGroup[] | null
  running: readonly ConversationRowView[] | null
  conversation: string | null
  notice?: string | null
  /** The conversation on screen, drawn beside Back; null until it is listed. */
  conversationHead?: ConversationRowView | null
}>()
const emit = defineEmits<{ open: [id: string]; new: [] }>()
defineSlots<{ waiting(): unknown; conversation(): unknown; new: () => unknown }>()

type Screen = 'waiting' | 'conversations' | 'conversation' | 'status' | 'new'
const screen = ref<Screen>('waiting')
const pages = ref<HTMLElement | null>(null)
const folded = ref(new Set<string>())
function fold(key: string): void {
  const next = new Set(folded.value)
  if (!next.delete(key)) next.add(key)
  folded.value = next
}
const client = useClientApi()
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
    const bytes = bytesByConversation.value.get(row.id)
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

function open(row: ConversationRowView): void {
  emit('open', row.id)
  showConversation(row.id)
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
      <BrandMark />
      <strong class="phone-brand">BroCrew</strong>
      <span
        class="phone-dot"
        :data-on="connected || undefined"
        :title="`${mac} · ${connected ? 'Connected' : 'Disconnected'}`"
      ></span>
      <span class="phone-spacer"></span>
      <button
        v-if="screen === 'conversations'"
        type="button"
        class="phone-head-button phone-new"
        :disabled="!connected"
        @click="newConversation"
      >
        New
      </button>
      <button type="button" class="phone-head-button phone-status-link" @click="go('status')">
        <template v-if="running !== null">{{ running.length }} running</template>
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
          <p v-if="groups === null" class="phone-empty" role="status">Conversations unavailable</p>
          <p v-else-if="groups.length === 0" class="phone-empty">No conversations</p>
          <ConversationGroup
            v-for="group in groups"
            :key="group.key"
            :name="group.key"
            :heading="group.heading"
            :count="String(group.rows.length)"
            :open="!folded.has(group.key)"
            :holds-the-one-on-screen="false"
            :rows-id="`phone-rows-${group.key}`"
            @toggle="fold(group.key)"
          >
            <div
              v-for="row in group.rows"
              :key="row.id"
              role="button"
              tabindex="0"
              :inert="!connected || undefined"
              class="phone-row"
              v-button-keys
              @click="open(row)"
            >
              <ConversationRow :row="row" :id-prefix="`phone-${group.key}`" />
            </div>
          </ConversationGroup>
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
          <ConversationRow
            v-if="conversationHead"
            class="phone-conversation-name"
            :row="conversationHead"
            id-prefix="phone-head"
          />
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
            :key="row.id"
            class="phone-row"
            :inert="!connected || undefined"
          >
            <ConversationRow :row="row" id-prefix="phone-status">
              <template #aside>
                <span v-if="bytesByConversation.has(row.id)" class="phone-memory">
                  {{ processMemoryWords(bytesByConversation.get(row.id)!) }}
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
.phone-head :deep(svg) {
  width: 24px;
  height: 24px;
}
.phone-brand {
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
.phone-new {
  color: var(--accent-text);
  font-weight: var(--fw-semibold);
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
.phone-companion .phone-scroll :deep(.rail-group + .rail-group) {
  margin-top: 0;
}
.phone-scroll :deep(.section-toggle) {
  margin-bottom: 0;
  border-radius: 0;
  background: var(--rail);
}
.phone-row {
  padding: var(--space-3) var(--space-6);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--panel);
}
/* The work's title and state sit beside Back, in place of the desktop's header. */
.phone-conversation-title {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  padding: var(--space-6) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  background: var(--rail);
}
.phone-conversation-name {
  flex: 1;
  min-width: 0;
}
.phone-conversation-body {
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
}
/* On the phone a conversation is its transcript and message box; Graph and Files wait. */
.phone-conversation :deep(.session-header),
.phone-conversation :deep(.main-tabs) {
  display: none;
}
/* The agent's words get a surface of their own, so a theme's picture never runs under them. */
.phone-conversation :deep(.msg.assistant .msg-body) {
  padding: var(--space-5) var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
}
/* In a conversation Back and the title are the only chrome; the box and the messages take the rest. */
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
.phone-tabs button[aria-current] {
  border-color: var(--accent-border-weak);
  background: var(--accent-fill);
  color: var(--accent-text);
}
</style>
