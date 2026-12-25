<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { HistoryConversation, RecoveryBridge, StartupVerdict } from '../../../shared/recovery'
import { copyDate, dateWords, recoveryWords, type RecoveryAction } from '../lib/recovery-words'
import { readableError } from '../lib/session-record'
import { storageSize } from '../lib/storage-words'
import type { TranscriptState } from '../lib/transcript'
import { readOnlyTranscript } from '../lib/read-only-transcript'
import TranscriptView from './TranscriptView.vue'
import IconSprite from './IconSprite.vue'
import ProgressBar from './ProgressBar.vue'
import ErrorDetails from './ErrorDetails.vue'
import appIcon from '../../../../build/logo-256.png'
import MessageLinks from './MessageLinks.vue'
import LoadingCards from './LoadingCards.vue'
import type { ResolvedMessageLink } from '../lib/message-links'
import { useMessagePaths } from '../composables/useMessagePaths'

/**
 * The recovery window: what a person sees when this build meets data it can't open normally.
 * It reads the verdict from main, and each one main pushes after, and draws the refusal, the
 * read-only history, or the failure.
 *
 * Nothing here can write. The only calls are the bridge's, and the bridge is all this window's
 * preload exposes. The history is read-only the way `ReadingPane` is: the events are folded and
 * passed through `markReadOnly`, and `TranscriptView` is told every capability is off, so it draws
 * no control that would need a handler here. Pictures, documents and attachments are not read,
 * since this window has no reader for them and the copy may not hold them.
 */
const props = defineProps<{ bridge: RecoveryBridge }>()

/** The recovery copy has no navigation bridge to the running workspace. */
async function resolveSavedLink(): Promise<ResolvedMessageLink> {
  throw new Error('No navigation bridge in recovery')
}
const pressSavedLink = () => async (): Promise<boolean> => false

const verdict = shallowRef<StartupVerdict | null>(null)
/** What is running: drawn as a progress line, and every press waits for it. */
const busy = ref<string | null>(null)
const progress = ref<{ done: number; total: number } | null>(null)
/**
 * The update's steps and the copy before it differ in length and report only whole steps, so their bar only moves,
 * whatever progress the window was given before.
 */
const onlyMoves = computed(
  () =>
    verdict.value?.kind === 'working' &&
    (verdict.value.what === 'update' || verdict.value.what === 'checkpoint'),
)
const compacting = computed(
  () => verdict.value?.kind === 'working' && verdict.value.what === 'compact',
)
/** A call that threw instead of answering a verdict. */
const trouble = ref<string | null>(null)

const words = computed(() => (verdict.value ? recoveryWords(verdict.value) : null))

const percent = computed(() => {
  const at = progress.value
  if (!at || at.total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((at.done / at.total) * 100)))
})

const writtenSize = computed(() => {
  const at = progress.value
  const written = storageSize(at?.done ?? 0)
  return at && at.total > 0 ? `${written} of about ${storageSize(at.total)}` : written
})

/** The heading of whichever screen is drawn; a new screen puts the cursor here to be read from the top. */
const heading = ref<HTMLElement | null>(null)
function focusHeading(): void {
  void nextTick(() => heading.value?.focus())
}

/** The dialog's body text, by id, so the dialog is described by what it says under its heading. */
const describedBy = computed(() => {
  const at = words.value
  if (!at) return undefined
  const ids = at.body.map((_, index) => `recovery-body-${index}`)
  return ids.join(' ') || undefined
})

const stopListening: (() => void)[] = []

/** Bumped whenever the verdict changes, so a history read for an older one is dropped on arrival. */
let generation = 0

onMounted(async () => {
  const recovery = props.bridge
  try {
    stopListening.push(
      recovery.onProgress((done, total) => {
        progress.value = { done, total }
      }),
    )
    stopListening.push(recovery.onVerdict((next) => show(next)))
    const before = generation
    const first = await recovery.verdict()
    // A verdict main pushed while this one was on its way is newer, so it stays.
    if (generation === before) show(first)
  } catch (error) {
    trouble.value = readableError(error)
    focusHeading()
  }
})

onBeforeUnmount(() => stopListening.forEach((stop) => stop()))

function show(next: StartupVerdict): void {
  generation += 1
  // The same work saying how far it is has the cursor where it was, not back at the heading.
  const sameWork =
    next.kind === 'working' && verdict.value?.kind === 'working' && verdict.value.what === next.what
  verdict.value = next
  conversations.value = null
  listTrouble.value = null
  chosen.value = null
  if (next.kind === 'history-only') void loadConversations()
  if (!sameWork) focusHeading()
}

/** Runs one call that answers a verdict, with progress drawn while it runs. */
async function run(label: string, call: () => Promise<StartupVerdict>): Promise<void> {
  busy.value = label
  progress.value = null
  trouble.value = null
  try {
    show(await call())
  } catch (error) {
    trouble.value = readableError(error)
    focusHeading()
  } finally {
    busy.value = null
    progress.value = null
  }
}

async function act(action: RecoveryAction): Promise<void> {
  const recovery = props.bridge
  if (busy.value !== null) return
  switch (action.kind) {
    case 'close':
      await recovery.quit()
      return
    case 'restore': {
      const offered = verdict.value?.kind === 'newer' ? verdict.value.offers : null
      const date = offered ? copyDate(offered.createdAt) : null
      await run(date ? `Restoring the copy from ${date}…` : 'Restoring the copy…', () =>
        recovery.restore(action.checkpointId),
      )
      return
    }
    case 'return':
      await run('Returning to the newer data…', () => recovery.returnToNewer())
      return
    case 'retry':
      await run('Trying again…', () => recovery.retry())
      return
  }
}

/* The history: the copy's conversations, and the one being read. */

const conversations = shallowRef<readonly HistoryConversation[] | null>(null)
const listTrouble = ref<string | null>(null)
const chosen = shallowRef<{
  conversation: HistoryConversation
  transcript: TranscriptState | null
  trouble: string | null
} | null>(null)

async function loadConversations(): Promise<void> {
  const recovery = props.bridge
  const asked = generation
  try {
    const rows = await recovery.history.conversations()
    if (asked === generation) conversations.value = rows
  } catch (error) {
    if (asked === generation) listTrouble.value = readableError(error)
  }
}

/** The words that settle a card left waiting in the copy. */
const READ_ONLY_NOTE = 'Read-only copy.'

async function choose(conversation: HistoryConversation): Promise<void> {
  const recovery = props.bridge
  // No new read while the data is being moved, and none outside the history view.
  if (busy.value !== null || verdict.value?.kind !== 'history-only') return
  const asked = generation
  chosen.value = { conversation, transcript: null, trouble: null }
  try {
    const events = await recovery.history.transcript(conversation.id)
    const state = readOnlyTranscript(events, READ_ONLY_NOTE)
    // A later choice, or a later verdict, wins: an answer for either is dropped.
    if (asked === generation && chosen.value?.conversation.id === conversation.id) {
      chosen.value = { conversation, transcript: state, trouble: null }
    }
  } catch (error) {
    if (asked === generation && chosen.value?.conversation.id === conversation.id) {
      chosen.value = { conversation, transcript: null, trouble: readableError(error) }
    }
  }
}

function sourceInCopy(sessionId: string): HistoryConversation | undefined {
  return conversations.value?.find((conversation) => conversation.id === sessionId)
}

function openMoveSource(sessionId: string): void {
  const source = sourceInCopy(sessionId)
  if (source !== undefined) void choose(source)
}

function titleOf(conversation: HistoryConversation): string {
  return conversation.title?.trim() || 'Untitled conversation'
}

/**
 * The agent's name as the copy recorded it, or the provider's name for a conversation this app ran
 * as nobody: the same answer the live pane and a recording give.
 */
function whoOf(conversation: HistoryConversation): string {
  return conversation.agent ?? conversation.providerName
}

/** The conversation being read: its agent's name or `null`, and the heading over its replies. */
const ownAgent = computed(() => chosen.value?.conversation.agent ?? null)
const who = computed(() => (chosen.value ? whoOf(chosen.value.conversation) : ''))

/**
 * Paths in the history are shown in Finder or Explorer and never opened: this window is read-only.
 * Main answers them only while the copy is read as history, so nothing is asked otherwise.
 */
const messagePaths = useMessagePaths(
  () => chosen.value?.conversation.id ?? null,
  () => {
    const recovery = props.bridge
    if (verdict.value?.kind !== 'history-only') return null
    return {
      resolve: (ask) => recovery.resolveMessagePaths(ask),
      reveal: (target) => recovery.revealMessagePath(target),
      open: null,
    }
  },
)
</script>

<template>
  <MessageLinks :resolve="resolveSavedLink" :press="pressSavedLink">
    <main
      class="recovery bb-conversation-ground"
      data-chat-theme="light"
      data-cy="recovery"
      :data-verdict="verdict?.kind ?? null"
    >
      <!-- The window's own icons: it is a separate entry, so nothing else mounts them. -->
      <IconSprite />
      <section
        v-if="verdict?.kind === 'history-only' && words"
        class="history"
        data-cy="recovery-history"
      >
        <header class="banner" role="status" data-cy="recovery-banner">
          <div class="banner-words">
            <h1 ref="heading" tabindex="-1" class="bb-heading" data-cy="recovery-heading">
              {{ words.heading }}
            </h1>
            <p v-for="(line, index) in words.body" :key="index" data-cy="recovery-body">
              {{ line }}
            </p>
          </div>
          <div class="banner-side">
            <div class="actions">
              <button
                v-for="action in words.actions"
                :key="action.kind"
                type="button"
                class="bb-button"
                :class="{ 'bb-button--primary': action.kind !== 'close' }"
                :disabled="busy !== null"
                :data-cy="`recovery-${action.kind}`"
                @click="act(action)"
              >
                {{ action.label }}
              </button>
            </div>
            <div v-if="busy" class="progress" data-cy="recovery-progress">
              <span>{{ busy }}</span>
              <ProgressBar
                :phase="percent === null ? 'checking' : 'downloading'"
                :received="percent ?? 0"
                :total="100"
                :aria-label="busy ?? undefined"
              />
            </div>
            <div v-if="trouble" class="trouble" data-cy="recovery-trouble">
              <p>That didn't finish. Restart BroCrew.</p>
              <ErrorDetails :detail="trouble" />
            </div>
          </div>
        </header>

        <div class="history-body">
          <nav class="list" aria-label="Conversations in the copy" data-cy="recovery-conversations">
            <div v-if="listTrouble" class="quiet" data-cy="recovery-list-trouble">
              <span>That didn't finish. Restart BroCrew.</span>
              <ErrorDetails :detail="listTrouble" />
            </div>
            <LoadingCards v-else-if="conversations === null" :count="3" />
            <p v-else-if="conversations.length === 0" class="quiet" data-cy="recovery-list-empty">
              This copy holds no conversations.
            </p>
            <button
              v-for="conversation in conversations ?? []"
              :key="conversation.id"
              type="button"
              class="row"
              :aria-current="chosen?.conversation.id === conversation.id ? 'true' : undefined"
              :disabled="busy !== null"
              data-cy="recovery-conversation"
              @click="choose(conversation)"
            >
              <strong class="row-title" :title="titleOf(conversation)">{{
                titleOf(conversation)
              }}</strong>
              <span class="row-meta">
                {{ whoOf(conversation) }} · {{ dateWords(conversation.updatedAt) }}
              </span>
            </button>
          </nav>

          <section class="reader" data-cy="recovery-reader" data-read-only="true">
            <template v-if="chosen">
              <header class="reader-head">
                <strong data-cy="recovery-reader-title" :title="titleOf(chosen.conversation)">{{
                  titleOf(chosen.conversation)
                }}</strong>
                <span class="row-meta">{{ who }}</span>
              </header>
              <div v-if="chosen.trouble" class="quiet" data-cy="recovery-reader-trouble">
                <span>That didn't finish. Restart BroCrew.</span>
                <ErrorDetails :detail="chosen.trouble" />
              </div>
              <LoadingCards v-else-if="chosen.transcript === null" :count="2" />
              <p
                v-else-if="chosen.transcript.items.length === 0"
                class="quiet"
                data-cy="recovery-reader-empty"
              >
                This conversation has nothing to show.
              </p>
              <!-- The reader can follow a move within this copy. The transcript remains read-only. -->
              <TranscriptView
                v-else
                :items="chosen.transcript.items"
                :who="who"
                :provider="chosen.conversation.provider"
                :own-agent="ownAgent"
                :recorded="true"
                :can-read-images="false"
                :can-open-images="false"
                :can-open-child-work="false"
                :can-open-workflow-output="false"
                :can-restore-queued="false"
                :can-open-move-source="(id) => sourceInCopy(id) !== undefined"
                :open-move-source="openMoveSource"
                :paths="messagePaths"
                data-cy="recovery-transcript"
              />
            </template>
            <p v-else class="quiet pick">Choose a conversation to read it.</p>
          </section>
        </div>
      </section>

      <div v-else class="startup">
        <header class="startup-brand">
          <img :src="appIcon" alt="" width="32" height="32" />
          <span>BroCrew</span>
        </header>
        <section v-if="compacting" class="dialog" role="status" data-cy="recovery-dialog">
          <div class="dialog-body">
            <p ref="heading" tabindex="-1">Checking this workspace’s data…</p>
            <div class="progress" data-cy="recovery-progress">
              <div class="compaction-caption">
                <span>Making your workspace smaller (one time)</span>
                <span>{{ percent ?? 0 }}%</span>
              </div>
              <div class="compaction-meter">
                <ProgressBar
                  phase="downloading"
                  :received="progress?.done ?? 0"
                  :total="progress?.total ?? 0"
                  aria-label="Making your workspace smaller (one time)"
                />
                <span>{{ writtenSize }}</span>
              </div>
            </div>
          </div>
        </section>

        <section
          v-else-if="words"
          class="dialog"
          role="alertdialog"
          aria-labelledby="recovery-heading"
          :aria-describedby="describedBy"
          data-cy="recovery-dialog"
        >
          <div class="dialog-body">
            <h1
              id="recovery-heading"
              ref="heading"
              tabindex="-1"
              class="bb-title"
              data-cy="recovery-heading"
            >
              {{ words.heading }}
            </h1>
            <p
              v-for="(line, index) in words.body"
              :id="`recovery-body-${index}`"
              :key="index"
              data-cy="recovery-body"
            >
              {{ line }}
            </p>
            <ErrorDetails
              v-if="words.detail && verdict?.kind !== 'newer'"
              :detail="words.detail"
              data-cy="recovery-detail"
            />
            <div
              v-if="busy || verdict?.kind === 'working'"
              class="progress"
              data-cy="recovery-progress"
            >
              <span v-if="busy">{{ busy }}</span>
              <ProgressBar
                :phase="percent === null || onlyMoves ? 'checking' : 'downloading'"
                :received="percent ?? 0"
                :total="100"
                :aria-label="busy ?? words.heading"
              />
            </div>
            <div v-if="trouble" class="trouble" data-cy="recovery-trouble">
              <p>That didn't finish. Restart BroCrew.</p>
              <ErrorDetails :detail="trouble" />
            </div>
          </div>
          <footer class="dialog-foot">
            <ErrorDetails v-if="words.detail && verdict?.kind === 'newer'" :detail="words.detail" />
            <button
              v-for="action in words.actions"
              :key="action.kind"
              type="button"
              class="bb-button"
              :class="{ 'bb-button--primary': action.kind !== 'close' }"
              :disabled="busy !== null"
              :data-cy="`recovery-${action.kind}`"
              @click="act(action)"
            >
              {{ action.label }}
            </button>
            <a
              v-if="words.link"
              class="bb-button bb-button--primary"
              :href="words.link.href"
              target="_blank"
              rel="noopener"
              data-cy="recovery-link"
            >
              {{ words.link.label }}
            </a>
          </footer>
        </section>

        <section v-else-if="trouble" class="dialog" data-cy="recovery-dialog">
          <div class="dialog-body">
            <h1 ref="heading" tabindex="-1" class="bb-title" data-cy="recovery-heading">
              BroCrew couldn't check this workspace
            </h1>
            <p>Restart BroCrew.</p>
            <ErrorDetails :detail="trouble" data-cy="recovery-detail" />
          </div>
          <footer class="dialog-foot">
            <button type="button" class="bb-button" data-cy="recovery-close" @click="bridge.quit()">
              Close
            </button>
          </footer>
        </section>

        <section v-else class="dialog" role="status" data-cy="recovery-pending">
          <p class="lone">Checking this workspace’s data…</p>
        </section>
      </div>
    </main>
  </MessageLinks>
</template>

<style scoped>
.recovery {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: auto;
}

.startup {
  display: flex;
  width: min(560px, calc(100% - 2 * var(--dialog-gutter)));
  margin: auto;
  flex-direction: column;
  gap: var(--space-8);
}

.startup-brand {
  display: flex;
  align-items: center;
  gap: var(--space-6);
  padding: 0 var(--space-2);
  color: var(--text);
  font-size: var(--type-title);
  font-weight: var(--fw-semibold);
  line-height: var(--space-16);
}

.startup-brand img {
  width: var(--space-16);
  height: var(--space-16);
  border-radius: var(--radius-sm);
}

.compaction-caption {
  display: flex;
  justify-content: space-between;
  gap: var(--space-4);
}

.compaction-meter {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.compaction-meter span {
  flex-shrink: 0;
}

/* The refusal and failure screens: one card in the middle of the paper. */
.dialog {
  display: flex;
  width: 100%;
  flex-direction: column;
  overflow: hidden;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-lg);
  background: var(--panel);
}

.dialog-body {
  display: grid;
  padding: var(--dialog-padding);
  gap: var(--space-5);
}

.dialog-body h1 {
  margin: 0 0 var(--space-2);
}

.dialog-body p,
.banner p {
  margin: 0;
  color: var(--text-soft);
  font-size: var(--type-small);
  line-height: var(--leading-reading);
}

.dialog-foot {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-4);
  padding: var(--space-6) var(--dialog-padding);
  border-top: var(--border-width) solid var(--line);
  background: var(--panel-2);
}

.lone {
  margin: 0;
  padding: var(--dialog-padding);
  color: var(--text-soft);
  font-size: var(--type-small);
}

/* The coordinator's own sentence: small, and selectable so it can be quoted. */
.progress {
  display: grid;
  color: var(--text-soft);
  font-size: var(--type-caption);
  gap: var(--space-3);
}

.trouble {
  display: grid;
  gap: var(--space-2);
}

.dialog-body .trouble,
.banner .trouble {
  color: var(--danger-text);
}

/* The history window: a banner that stays, then the list and the conversation being read. */
.history {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
}

.banner {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-9);
  padding: var(--space-7) var(--dialog-padding);
  border-bottom: var(--border-width) solid var(--waiting-card-border);
  background: var(--waiting-card-bg);
}

.banner h1 {
  margin: 0 0 var(--space-3);
  color: var(--text);
}

.banner-words {
  display: grid;
  min-width: 0;
  gap: var(--space-1);
}

.banner-side {
  display: grid;
  flex: none;
  justify-items: end;
  gap: var(--space-4);
  max-width: 420px;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-4);
}

.banner .progress {
  width: 280px;
}

.history-body {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: 300px minmax(0, 1fr);
}

.list {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: auto;
  padding: var(--space-4);
  border-right: var(--border-width) solid var(--line);
  background: var(--panel-2);
  gap: var(--space-1);
}

.row {
  display: grid;
  padding: var(--space-4) var(--space-5);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-soft);
  gap: var(--space-1);
  text-align: left;
}

.row:hover:not(:disabled) {
  border-color: var(--line);
  background: var(--panel);
}

.row[aria-current='true'] {
  border-color: var(--accent-border);
  background: var(--accent-fill);
}

.row-title {
  overflow: hidden;
  color: var(--text);
  font-size: var(--type-small);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-meta {
  color: var(--muted);
  font-size: var(--type-caption);
}

.reader {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
}

.reader-head {
  display: flex;
  flex: none;
  align-items: baseline;
  padding: var(--space-5) var(--space-7);
  border-bottom: var(--border-width) solid var(--line);
  gap: var(--space-5);
}

.reader-head strong {
  overflow: hidden;
  color: var(--text-soft);
  font-size: var(--type-body);
  font-weight: var(--fw-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quiet {
  margin: 0;
  padding: var(--space-6);
  color: var(--muted);
  font-size: var(--type-small);
}

.pick {
  margin: auto;
}
</style>
