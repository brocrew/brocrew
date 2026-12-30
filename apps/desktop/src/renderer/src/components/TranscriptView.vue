<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { cardLoadingWords, useCardJump } from '../composables/useCardJump'
import { useOlderHistory } from '../composables/useOlderHistory'
import { useLogging } from '../composables/useLogging'
import { useStickToBottom } from '../composables/useStickToBottom'
import { repliedAfter } from '../lib/asked-without-waiting'
import { whereAQuestionShows } from '../lib/where-a-question-shows'
import { isAwaitingAnswer, itemKey, type ImageItem, type TranscriptItem } from '../lib/transcript'
import { drawsAsACard } from '../lib/draws-as-a-card'
import { visibleItems } from '../lib/transcript-mode'
import { takenBackGoAheadsThatMayCarryOn } from '../lib/plan-mode'
import { rowKey, transcriptRows, type TranscriptRow } from '../lib/tool-runs'
import { everyResourceAReportNames } from '../lib/the-document-a-report-names'
import type { TranscriptViewEmits, TranscriptViewProps } from '../lib/transcript-view-props'
import AssistantMessage from './AssistantMessage.vue'
import CompactionEntry from './CompactionEntry.vue'
import AppMessageEntry from './AppMessageEntry.vue'
import AnsweredQuestionEntry from './AnsweredQuestionEntry.vue'
import { answerIn, questionItemIn } from '../lib/answered-question'
import RelayedEntry from './RelayedEntry.vue'
import WorkReportEntry from './WorkReportEntry.vue'
import ConversationResetEntry from './ConversationResetEntry.vue'
import ImageEntry from './ImageEntry.vue'
import MemoryEntry from './MemoryEntry.vue'
import NoticeEntry from './NoticeEntry.vue'
import PlanEntry from './PlanEntry.vue'
import { workingLine } from '../lib/working-line'
import ThinkingEntry from './ThinkingEntry.vue'
import SubAgentEntry from './SubAgentEntry.vue'
import PermissionCard from './PermissionCard.vue'
import ToolEntry from './ToolEntry.vue'
import OutgoingEntry from './OutgoingEntry.vue'
import ToolRun from './ToolRun.vue'
import UnknownEntry from './UnknownEntry.vue'
import SummaryEntry from './SummaryEntry.vue'
import QuestionCard from './QuestionCard.vue'
import CodeChangeEntry from './CodeChangeEntry.vue'
import UserMessage from './UserMessage.vue'
import QueuedMessage from './QueuedMessage.vue'
import { filesOnScreen } from '../lib/files-kept'
import { keptIfSame } from '../lib/kept-if-same'

const props = withDefaults(defineProps<TranscriptViewProps>(), {
  who: 'Assistant',
  footprint: '',
  held: undefined,
  hasOlder: false,
  turnAligned: true,
  loadOlder: undefined,
  atTail: true,
  jumpToLatest: undefined,
  touch: false,
  draftFor: undefined,
  tailFor: undefined,
  canWatchCommands: false,
  canReadToolAnswers: false,
  canOpenStore: false,
  canOpenDocument: false,
  outputCapability: null,
  backgroundOutputCapability: null,
  canSendAnswers: false,
  canStopCommands: false,
  stoppingCall: undefined,
  canTakeAMessage: false,
  recorded: false,
  takenWithoutThisWindow: null,
  canAnswerQuestions: false,
  canReadImages: true,
  canOpenImages: true,
  canOpenChildWork: true,
  canOpenWorkflowOutput: true,
  canRestoreQueued: true,
  canCancelRecorded: false,
  paths: null,
})

const cardJump = useCardJump()
const loadingCard = computed(() =>
  props.sessionId === undefined ? undefined : cardJump?.atDestination(props.sessionId),
)
const logging = useLogging()
const shown = computed(() => visibleItems(props.items, logging.state.value?.debug ?? false))

const working = computed(() => workingLine(props.turnRunning, shown.value))

/** Over every item, not the mode's list, so flipping the transcript mode does not change it. */
const mayCarryOn = computed(() =>
  takenBackGoAheadsThatMayCarryOn(props.items, props.canTakeAMessage),
)

/**
 * Fold consecutive tool calls after filtering by transcript mode, so hidden calls cannot change
 * adjacency in the rows the reader sees.
 */
const rows = computed<readonly TranscriptRow[]>(() => transcriptRows(shown.value))

/** From the transcript, not component state, which a re-render or reopen would reset. */
const answeredAssistantIds = computed(() => repliedAfter(shown.value))

/** The last answer that is finished; the arrow beside Read aloud stands there. */
const newestAnswer = computed(() => {
  for (let index = shown.value.length - 1; index >= 0; index--) {
    const item = shown.value[index]!
    if (item.kind === 'assistant' && item.endsTurn && !item.streaming && item.text.trim() !== '')
      return item.id
  }
  return null
})

const queueById = computed(
  () => new Map((props.queuedDisclosures ?? []).map((one) => [one.id, one])),
)
// null, not an empty set: absent means this surface cannot say what the window runs, so no press.
const heldIds = computed<ReadonlySet<string> | null>(() =>
  props.held === undefined ? null : new Set(props.held),
)

const kept = computed(() => filesOnScreen(props.files ?? null))

/**
 * Over every item, not `shown`, so a reply's document press ignores the transcript mode. The same
 * names stay the same list: a new one has every reply on the screen searched again.
 */
const documentsNamed = computed<readonly string[]>((held) =>
  keptIfSame(held, everyResourceAReportNames(props.items, props.canOpenDocument)),
)

/**
 * Index in `shown` of the newest compaction, or -1. Rows above it are faded.
 * Uses `shown` because the class lands on rendered rows.
 */
const faded = computed(() => {
  for (let index = shown.value.length - 1; index >= 0; index -= 1) {
    if (shown.value[index]?.kind === 'compaction') return index
  }
  return -1
})

/**
 * Dim rows above the newest compaction, except an item whose card still awaits an answer.
 * A grouped tool run cannot carry that exception.
 */
const dimmed = (row: TranscriptRow): boolean =>
  row.at < faded.value && !(row.kind === 'item' && isAwaitingAnswer(row.item))

const keyOf = itemKey

const latestSignInNotice = computed(() => {
  for (let index = props.items.length - 1; index >= 0; index--) {
    const item = props.items[index]
    if (item?.kind === 'user') return null
    if (item?.kind === 'notice' && item.signIn?.state === 'refused') return item
  }
  return null
})

const answerAvailable = (callId: string): boolean =>
  props.canReadToolAnswer?.(callId) ?? props.canReadToolAnswers

defineEmits<TranscriptViewEmits>()

/** The last permission an agent waits on, as its row in the page; null when it waits on none. */
const waitingQuestion = computed(() => {
  let at = shown.value.length - 1
  while (at >= 0 && !(shown.value[at]!.kind === 'permission' && isAwaitingAnswer(shown.value[at]!)))
    at -= 1
  return shown.value[at]?.id ?? null
})
/** The one the reader has gone on past, to the very end: they stay there when something new comes. */
let gonePast: string | null = null

const endOf = (box: HTMLElement): number => box.scrollHeight - box.clientHeight

function noteWhetherGonePast(box: HTMLElement): void {
  const waiting = waitingQuestion.value
  const past =
    waiting !== null &&
    endOf(box) - box.scrollTop <= 40 &&
    box.scrollTop - whereAQuestionShows(box, waiting) > 1
  gonePast = past ? waiting : null
}

// Follows what is shown, plus the text length of the last item above any waiting messages, so a
// streaming reply keeps the follow while a message waits under it.
// `footprint` is in it because the activity pill is a sibling: when it appears the box shrinks
// and no item changes.
const {
  el,
  onScroll: followBottom,
  release: releaseFollow,
  resume: resumeFollow,
  restElsewhere,
  fitted,
  movedByItsSize,
  grew,
  endInView,
} = useStickToBottom(
  () => {
    let at = shown.value.length - 1
    while (shown.value[at]?.kind === 'queued') at -= 1
    const last = shown.value[at]
    return `${shown.value.length}:${last && 'text' in last ? last.text.length : 0}:${props.footprint}`
  },
  undefined,
  (box) =>
    waitingQuestion.value === null || waitingQuestion.value === gonePast
      ? endOf(box)
      : whereAQuestionShows(box, waitingQuestion.value),
)
// Another question waits now, below or above the one before.
watch(waitingQuestion, (now) => now !== null && restElsewhere(), { flush: 'post' })

/**
 * What the person answered here, with the last row and their place at that moment, until the answer
 * is taken. A card folds up then. If that leaves the last row in view, they had only scrolled up to
 * answer, and what comes next is followed. Someone who reads further up, or has gone on down to
 * rows that came since, stays where they are.
 */
const answered = shallowRef<{ asked: string; last: HTMLElement; top: number } | null>(null)

const lastRow = (box: HTMLElement): HTMLElement | undefined =>
  [...box.querySelectorAll<HTMLElement>('.entry')].at(-1)

function onAnswer(asked: string): void {
  const box = el.value!
  const last = props.atTail ? lastRow(box) : undefined
  answered.value = last ? { asked, last, top: box.scrollTop } : null
}

function stillAsks(item: TranscriptItem, asked: string): boolean {
  if (item.kind === 'permission' || item.kind === 'userInput')
    return item.request.id === asked && isAwaitingAnswer(item)
  if (item.kind === 'assistant') return item.id === asked && !answeredAssistantIds.value.has(asked)
  const words = item.kind === 'tool' ? item.outgoing : undefined
  const question = words && 'asked' in words ? words.asked : null
  return (
    question?.requestId === asked &&
    question.answered === undefined &&
    question.closed === undefined &&
    question.note === undefined
  )
}

watch(
  () => {
    const asked = answered.value?.asked
    return asked !== undefined && !props.items.some((item) => stillAsks(item, asked))
  },
  async (taken) => {
    if (!taken || !answered.value || !el.value) return
    const { last, top } = answered.value
    answered.value = null
    // Read before the card folds up: the browser then moves the box along with the text in it.
    const wentDown = el.value.scrollTop > top + 1 && lastRow(el.value) !== last
    await nextTick()
    if (wentDown || !last.isConnected || !el.value) return
    const below = last.getBoundingClientRect().bottom - el.value.getBoundingClientRect().bottom
    if (below <= 40) resumeFollow()
  },
)

/**
 * Shares the follow's element and its single @scroll handler, so the order of the two is explicit.
 */
const older = useOlderHistory({
  el,
  hasOlder: () => props.hasOlder,
  load: async () => {
    await props.loadOlder?.()
  },
  // Release the follow before the older-page anchor writes scrollTop. The Load earlier button can
  // be reachable while the follow is still armed, even without a scroll.
  releaseFollow,
})

let focusedAt: number | undefined

function onScroll(): void {
  if (el.value && !movedByItsSize()) noteWhetherGonePast(el.value)
  followBottom()
  const cardScroll = focusedAt !== undefined && el.value?.scrollTop === focusedAt
  focusedAt = undefined
  if (cardScroll || loadingCard.value) return
  // Not without a loader, and not while the end is in view: the follow's own scrollTop writes
  // fire scroll too, and on short content they land in the fetch band.
  if (props.loadOlder && !endInView.value) older.onScroll()
}

const jumping = ref(false)
const jumpOffered = computed(
  () => props.jumpToLatest !== undefined && (!props.atTail || !endInView.value),
)

function loadEarlier(): void {
  cardJump?.cancel()
  void older.loadOlder()
}

async function jumpBack(): Promise<void> {
  // Keep one jump in flight. The store's at-tail check precedes its await and cannot deduplicate
  // a second press during the read and fold.
  if (jumping.value) return
  cardJump?.cancel()
  jumping.value = true
  try {
    await props.jumpToLatest?.()
    await nextTick()
    // atTail is the receipt. A refused history read leaves the old window and scroll where they were.
    if (!props.atTail) return
    // Older messages still on their way would put the reader's old place back once they land.
    older.abandonAnchor()
    resumeFollow()
  } finally {
    jumping.value = false
  }
}

function focusAnsweredQuestion(itemId: string): void {
  // Start the jump after opening the notice has changed the stream's layout.
  releaseFollow()
  void nextTick(() => focusItem(itemId, 'instant'))
}

function focusItem(itemId: string, behavior: ScrollBehavior = 'smooth'): boolean {
  const node = el.value?.querySelector<HTMLElement>(`.entry[data-item="${itemId}"]`)
  if (!node) return false
  // A jump leaves the end, so the next streamed line must not pull the reader back before the
  // scroll's first frame says so.
  releaseFollow()
  if (behavior === 'instant') older.abandonAnchor()
  // Centred rather than top-aligned: a permission card is usually a reply to something just above
  // it, and landing with that context on screen is the difference between "here it is" and "here
  // is a card, scroll up to find out why".
  const toggle = node.querySelector<HTMLButtonElement>('[data-cy="exchange-toggle"]')
  const scroll = (): void => {
    if (!el.value?.contains(node)) return
    node.scrollIntoView({ block: 'center', behavior })
    if (behavior === 'instant') focusedAt = el.value?.scrollTop
  }
  if (toggle?.getAttribute('aria-expanded') === 'false') {
    toggle.click()
    void nextTick(scroll)
  } else scroll()
  // Scrolling ALONE does not answer "which one" when three cards are on screen at once. The mark
  // is removed on a timer rather than left to the next click, so it never accumulates.
  window.clearTimeout(flashTimer)
  el.value?.querySelectorAll('.entry.flash').forEach((marked) => marked.classList.remove('flash'))
  // Forces a reflow between the remove and the add, so pressing the same row again restarts the
  // animation.
  void node.offsetWidth
  node.classList.add('flash')
  flashTimer = window.setTimeout(() => node.classList.remove('flash'), 1600)
  return true
}

let flashTimer = 0
onScopeDispose(() => window.clearTimeout(flashTimer))

defineExpose({ focusItem, toNewest: () => void jumpBack() })
</script>

<template>
  <section
    ref="el"
    class="stream"
    :class="{ 'rests-at-a-question': waitingQuestion !== null && endInView }"
    :data-touch="props.touch || undefined"
    data-cy="transcript"
    @scroll="onScroll"
    @load.capture="grew"
  >
    <!-- INSIDE the scroll container, and first, so it moves with the content it belongs to: a
         "load earlier" pinned outside would sit still while the conversation slid under it.
         Rendered only when there IS something older — an always-present control that does nothing
         at the start of a conversation is the shape this codebase keeps removing. -->
    <div v-if="props.hasOlder" class="older" data-cy="transcript-older">
      <button
        type="button"
        class="load-older"
        data-cy="load-older"
        :disabled="older.loading.value"
        @click="loadEarlier"
      >
        {{ older.loading.value ? 'Loading earlier messages…' : 'Load earlier messages' }}
      </button>
      <!-- The claim a reader cannot make for themselves. Without it the first line on screen reads
           as the start of the conversation, when it is really the middle of a turn the event
           ceiling cut. -->
      <p v-if="!props.turnAligned" class="older-note" data-cy="older-partial">
        This page starts part-way through a turn.
      </p>
      <p v-if="older.error.value" class="older-error" data-cy="older-error">
        {{ older.error.value }}
      </p>
    </div>

    <!-- Focus finds the row wrapper by item id. The wrapper gives every entry that target without
         requiring component attribute fallthrough. Scroll anchoring uses the ledger ordinal. Rows
         without one cannot be anchors. -->
    <template v-for="row in rows" :key="rowKey(row, keyOf)">
      <!-- EXT-013: settled calls can share one row. Focus uses the first member's id and the scroll
           anchor uses the last member's ordinal, which stays stable when a prepend extends the run.
           A separate wrapper keeps the run and item types distinct. -->
      <div
        v-if="row.kind === 'run'"
        class="entry"
        :class="{ 'summarised-out': dimmed(row) }"
        :data-item="row.members[0]?.id"
        :data-ordinal="row.members[row.members.length - 1]?.ordinal"
        :data-summarised="dimmed(row)"
      >
        <ToolRun
          :members="row.members"
          :paths="props.paths"
          :can-read-answer-for="answerAvailable"
          :can-read-answer="props.canReadToolAnswers"
          :can-open-document="props.canOpenDocument"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @open-answer="(callId, name) => $emit('openToolAnswer', callId, name)"
        />
      </div>
      <div
        v-else
        class="entry"
        :class="{ 'summarised-out': dimmed(row) }"
        :data-item="row.item.id"
        :data-ordinal="row.item.ordinal"
        :data-summarised="dimmed(row)"
      >
        <UserMessage
          v-if="row.item.kind === 'user'"
          :item="row.item"
          :can-open-move-source="props.canOpenMoveSource"
          :open-move-source="props.openMoveSource"
          :paths="props.paths"
          @open-conversation="(id) => $emit('openConversation', id)"
        />
        <AnsweredQuestionEntry
          v-else-if="
            (row.item.kind === 'appNotice' ||
              row.item.kind === 'relayed' ||
              row.item.kind === 'queued') &&
            answerIn(row.item)
          "
          :item="row.item"
          :answer="answerIn(row.item)!"
          :question-item="questionItemIn(shown, answerIn(row.item)!.requestId)"
          :session-id="props.sessionId"
          :hold-disclosure="
            row.item.kind === 'queued' && row.item.messageId
              ? queueById.get(row.item.messageId)
              : undefined
          "
          :limit-now="props.limitNow"
          :kept="kept"
          :can-open-document="props.canOpenDocument"
          :paths="props.paths"
          :taken-in="props.takenIn ?? null"
          :identities="props.identities ?? null"
          :own-agent="props.ownAgent ?? null"
          :held="heldIds"
          :recorded="props.recorded"
          :with-its-next-message="props.recorded && props.takenWithoutThisWindow === null"
          @focus-item="focusAnsweredQuestion"
          @open-document="(id) => $emit('openDocument', id)"
          @open-conversation="(id) => $emit('openConversation', id)"
        />
        <AppMessageEntry
          v-else-if="row.item.kind === 'appNotice' || row.item.kind === 'continuation'"
          :item="row.item"
          :kept="kept"
          :can-open-document="props.canOpenDocument"
          :paths="props.paths"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
        <!-- This report is about work the conversation gave out. It is app-authored, not sent on
             the reader's behalf. -->
        <WorkReportEntry
          v-else-if="row.item.kind === 'workReport'"
          :item="row.item"
          :held="heldIds"
          :identities="props.identities ?? null"
          :own-agent="props.ownAgent ?? null"
          :can-open-document="props.canOpenDocument"
          :kept="kept"
          @open-conversation="(sessionId) => $emit('openConversation', sessionId)"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
        <!-- These words were carried from another conversation. Use this conversation's own name
             for the recipient, with the same fallback as its other rows. -->
        <RelayedEntry
          v-else-if="row.item.kind === 'relayed'"
          :item="row.item"
          :identities="props.identities ?? null"
          :own-agent="props.ownAgent ?? null"
          :kept="kept"
          :can-open-document="props.canOpenDocument"
          :paths="props.paths"
          :taken-in="props.takenIn ?? null"
          :held="heldIds"
          @open-conversation="(sessionId) => $emit('openConversation', sessionId)"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
        <!-- A queued message has its own entry so it cannot look like a message already sent. -->
        <QueuedMessage
          v-else-if="row.item.kind === 'queued'"
          :item="row.item"
          :can-open-move-source="props.canOpenMoveSource"
          :open-move-source="props.openMoveSource"
          :hold-disclosure="row.item.messageId ? queueById.get(row.item.messageId) : undefined"
          :limit-now="props.limitNow"
          :identities="props.identities ?? null"
          :own-agent="props.ownAgent ?? null"
          :may-carry-on="mayCarryOn.has(row.item.id)"
          :recorded="props.recorded"
          :with-its-next-message="props.recorded && props.takenWithoutThisWindow === null"
          :can-restore="props.canRestoreQueued"
          :can-cancel-recorded="props.canCancelRecorded"
          :held="heldIds"
          @open-conversation="(sessionId) => $emit('openConversation', sessionId)"
          :can-stop="props.canStopTurn"
          :kept="kept"
          :can-open-document="props.canOpenDocument"
          :paths="props.paths"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @cancel="(messageId) => $emit('cancelQueued', messageId)"
          @stop="(messageId) => $emit('stopQueued', messageId)"
          @restore="(text, handed) => $emit('restoreQueued', text, handed)"
        />
        <AssistantMessage
          v-else-if="row.item.kind === 'assistant'"
          :item="row.item"
          :who="props.who"
          :documents="documentsNamed"
          :paths="props.paths"
          :can-answer="props.canSendAnswers"
          :replied="answeredAssistantIds.has(row.item.id)"
          :newest="row.item.id === newestAnswer"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @answer="(text) => (onAnswer(row.item.id), $emit('sendAnswer', text))"
        />
        <!-- Render calls that speak to another conversation as outgoing cards, as classified by the fold. Questions on those cards use the same `respond` action as other question cards. -->
        <OutgoingEntry
          v-else-if="
            row.item.kind === 'tool' && row.item.outgoing !== undefined && drawsAsACard(row.item)
          "
          :item="row.item"
          :words="row.item.outgoing"
          :session-id="props.sessionId"
          :own-agent="props.ownAgent ?? null"
          :identities="props.identities ?? null"
          :held="heldIds"
          :gave-out="props.gaveOut ?? null"
          :can-open-document="props.canOpenDocument"
          :kept="kept"
          :draft-for="props.draftFor"
          :can-answer="props.canAnswerQuestions"
          :paths="props.paths"
          :can-read-answer="answerAvailable(row.item.callId)"
          :take-back="props.takeBack"
          @open-conversation="(sessionId, briefOf) => $emit('openConversation', sessionId, briefOf)"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @respond="(id, response) => (onAnswer(id), $emit('respond', id, response))"
          @move="(id, decision) => (onAnswer(id), $emit('move', id, decision))"
          @open-answer="(callId, name) => $emit('openToolAnswer', callId, name)"
        />
        <ToolEntry
          v-else-if="row.item.kind === 'tool'"
          :item="row.item"
          :paths="props.paths"
          :tail="props.tailFor?.(row.item.callId) ?? null"
          :can-watch="props.canWatchCommands"
          :output-capability="props.outputCapability"
          :background-output-capability="props.backgroundOutputCapability"
          :can-stop="props.canStopCommands"
          :stopping="props.stoppingCall?.(row.item.callId) ?? false"
          :can-read-answer="answerAvailable(row.item.callId)"
          :can-open-child="props.canOpenChildWork"
          :can-open-output="props.canOpenWorkflowOutput"
          :can-open-document="props.canOpenDocument"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @open-output="(taskId, workflow) => $emit('openWorkflowOutput', taskId, workflow)"
          @open-child="(what, label) => $emit('openChildWork', what, label)"
          @watch="(callId, on) => $emit('watchCommand', callId, on)"
          @stop="(callId, key) => $emit('stopCommand', callId, key)"
          @open-answer="(callId, name) => $emit('openToolAnswer', callId, name)"
        />
        <PermissionCard
          v-else-if="row.item.kind === 'permission'"
          :item="row.item"
          :draft="props.draftFor?.(row.item.request.id)"
          :own-agent="props.ownAgent ?? null"
          :provider="props.provider ?? null"
          :taken-without-this-window="props.takenWithoutThisWindow"
          :paths="props.paths"
          @decide="
            (id, decision) => (onAnswer(id), $emit('decide', id, decision, row.item.ordinal))
          "
          @take-it-over="$emit('takeItOver')"
          @fitted="row.item.id === waitingQuestion && fitted()"
          @reads-on="releaseFollow()"
        />
        <QuestionCard
          compact
          v-else-if="row.item.kind === 'userInput'"
          :item="row.item"
          :draft="props.draftFor?.(row.item.request.id)"
          :own-agent="props.ownAgent ?? null"
          :taken-without-this-window="props.takenWithoutThisWindow"
          :paths="props.paths"
          @respond="
            (id, response) => (onAnswer(id), $emit('respond', id, response, row.item.ordinal))
          "
          @take-it-over="$emit('takeItOver')"
        />
        <ThinkingEntry v-else-if="row.item.kind === 'thinking'" :item="row.item" />
        <PlanEntry v-else-if="row.item.kind === 'plan'" :item="row.item" />
        <!-- A sub-agent whose dispatching row is not on screen. Nested cards never come through
           here — ToolEntry renders those inside the row they belong to. It is a transcript entry
           like any other and is styled as one (034): same measure, same trailing space. -->
        <SubAgentEntry
          v-else-if="row.item.kind === 'subAgent'"
          :card="row.item.card"
          placement="transcript"
          :can-open-transcript="props.canOpenChildWork"
          @open-child="(what, label) => $emit('openChildWork', what, label)"
        />
        <NoticeEntry
          v-else-if="row.item.kind === 'notice'"
          :item="row.item"
          :identities="props.identities ?? null"
          :provider="props.provider"
          :can-recover-sign-in="props.canRecoverSignIn && row.item === latestSignInNotice"
          :sign-in-expired="row.item === latestSignInNotice && props.signInExpired"
          :sign-in-renewed="row.item === latestSignInNotice && props.signInRenewed"
          :recovering-sign-in="props.recoveringSignIn"
          @sign-in="$emit('signIn')"
          @retry-sign-in="$emit('retrySignIn')"
        />
        <!-- The one durable fact a compaction leaves. Above it, the conversation fades — see
           `faded`. It renders in BOTH modes: the toggle is for whispers, and this is the reason the
           agent will not remember what it was told an hour ago. -->
        <CompactionEntry
          v-else-if="row.item.kind === 'compaction'"
          :item="row.item"
          :who="props.who"
        />
        <!-- The harsher sibling of the row above: the model did not summarize what is above
           this line, it lost it, and the provider is answering from a different conversation. Both
           modes, for the same reason the compaction boundary is in both. -->
        <ConversationResetEntry
          v-else-if="row.item.kind === 'reset'"
          :item="row.item"
          :who="props.who"
        />
        <!-- The picture, where it was made. The click travels up rather than opening anything
           here: this component holds no state, and an overlay is state. -->
        <ImageEntry
          v-else-if="row.item.kind === 'image'"
          :item="row.item"
          :can-read="props.canReadImages"
          :can-open="props.canOpenImages"
          @open="() => $emit('openImage', row.item as ImageItem)"
        />
        <!-- ⛔ **The conversation's memory, in both modes** (318, 319, 332): a note kept in
           the store during a turn, files the agent cited, and the index loaded at launch. One row,
           one look. Store access is gated by the surface because `ReadingPane` has no drawer. -->
        <MemoryEntry
          v-else-if="
            row.item.kind === 'memoryNote' ||
            row.item.kind === 'memoryRecall' ||
            row.item.kind === 'memoryLoaded'
          "
          :item="row.item"
          :can-open-store="props.canOpenStore"
          @open-instructions="$emit('openInstructions')"
        />
        <SummaryEntry
          v-else-if="row.item.kind === 'turnSummary' || row.item.kind === 'commandSummary'"
          :item="row.item"
        />
        <CodeChangeEntry v-else-if="row.item.kind === 'codeChange'" :item="row.item" />
        <UnknownEntry v-else :item="row.item" />
      </div>
    </template>

    <!-- A turn at work says so where its reply will appear. Only the constant word is announced,
         once; the tool's name beside it changes without a word read aloud each time. -->
    <!-- The model thinking in silence: one line whose count moves, gone when the silence ends. -->
    <p v-if="props.stillThinking" class="working" data-cy="transcript-still-thinking">
      <span class="working-dot" aria-hidden="true"></span>
      <span role="status">{{ props.stillThinking }}</span>
    </p>
    <p v-else-if="working" class="working" data-cy="transcript-working">
      <span class="working-dot" aria-hidden="true"></span>
      <span role="status">working…</span>
      <span v-if="working.tool" class="working-tool" data-cy="transcript-working-tool">
        running {{ working.tool }}
      </span>
    </p>

    <!-- An empty body has two very different causes, and saying which one is the difference
         between "nothing has happened" and "things happened, this view hides them" — a user who
         cannot tell those apart cannot tell a quiet start from a stuck one. -->
    <!-- STICKY at the bottom of the scroll container rather than a sibling below it: it has to stay
         visible while the reader is scrolled anywhere, and putting it outside would change the
         container's height and quietly break the follow-the-bottom signal, which measures exactly
         that. Rendered only when the newest message is out of the reader's view. Shown only
         because the reader scrolled up, it takes no room, so nothing under the pointer moves when
         scrolling back makes it go. -->
    <!-- 🔴 **UI-010 (F053) · gated on where the newest message IS, and the two ways it leaves the
         view.** The window let go of the end (`!atTail`, 313: the escape must exist whether or not
         anything arrives, or an idle session strands its reader), or the reader scrolled up a
         window that still holds it (`endInView`). ⛔ Never on the window's count of arrivals, which
         counts events — every thinking delta among them — and has nothing to say about the screen.
         See the `atTail` prop. -->
    <div
      v-if="loadingCard || jumpOffered"
      class="behind"
      :class="{ 'scrolled-up': props.atTail && !loadingCard }"
      data-cy="transcript-behind"
    >
      <p v-if="loadingCard" class="older-note card-loading" role="status">
        {{ cardLoadingWords[loadingCard] }}
      </p>
      <button
        v-if="jumpOffered"
        type="button"
        class="jump-latest"
        data-cy="jump-to-latest"
        aria-label="Jump to latest"
        title="Jump to latest"
        :disabled="jumping"
        @click="jumpBack()"
      >
        <svg class="icon" aria-hidden="true"><use href="#i-up" /></svg>
      </button>
    </div>

    <p v-if="shown.length === 0" class="empty" data-cy="transcript-empty">
      {{ items.length === 0 ? 'No messages yet.' : 'Nothing to show yet.' }}
    </p>
  </section>
</template>

<style scoped>
.stream[data-touch] {
  --transcript-message-display: block;
  --transcript-avatar-display: none;
  --edge: var(--space-4);
  padding: var(--edge);
}

/* Break long paths and identifiers inside the transcript, not the whole window. */
.stream {
  --edge: var(--space-12);
  min-height: 0;
  flex: 1;
  padding: var(--edge);
  /* The assistant stands over the lower end, so the last words move up from under it. */
  padding-bottom: calc(var(--edge) + var(--assistant-room, 0px));
  scroll-padding-bottom: var(--assistant-room, 0px);
  overflow: auto;
  overflow-wrap: anywhere;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
}

/* The question fits itself to the page, which can leave the page a little short. The browser would
   make up for that when something new comes, and move the answers under a press. */
.stream.rests-at-a-question {
  overflow-anchor: none;
}

.entry {
  position: relative;
}

.entry.summarised-out {
  opacity: var(--summarised-fade);
}

.entry.flash::after {
  position: absolute;
  max-width: calc(var(--measure-message) + 16px);
  margin: 0 auto;
  border: var(--border-width) solid var(--accent);
  border-radius: var(--radius);
  animation: entry-flash 1.6s ease-out forwards;
  content: '';
  inset: 0;
  pointer-events: none;
}

@keyframes entry-flash {
  0%,
  55% {
    opacity: 1;
  }

  100% {
    opacity: 0;
  }
}

.empty {
  max-width: var(--measure-message);
  margin: 0 auto;
  color: var(--faint);
  font-size: var(--type-small);
  text-align: center;
}

.older {
  display: flex;
  max-width: var(--measure-message);
  flex-direction: column;
  align-items: center;
  margin: 0 auto var(--space-8);
  gap: var(--space-2);
}

.load-older {
  padding: var(--space-2) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--muted);
  cursor: pointer;
  font-size: var(--type-caption);
}

.load-older:hover:not(:disabled) {
  border-color: var(--line-strong);
  color: var(--text-soft);
}

.load-older:disabled {
  cursor: default;
  opacity: 0.6;
}

.older-note {
  margin: 0;
  color: var(--faint);
  font-size: var(--type-caption);
}

.older-error {
  margin: 0;
  color: var(--danger, var(--faint));
  font-size: var(--type-caption);
}

/* In the corner above the end of the scroll bar, out in the padding, where no text runs. */
.behind {
  position: sticky;
  z-index: 1;
  bottom: calc(var(--space-2) - var(--edge));
  display: flex;
  align-items: center;
  justify-content: flex-end;
  margin-right: calc(-1 * var(--edge));
  padding-top: var(--space-4);
  gap: var(--space-2);
}

/* It comes and goes as the end leaves and enters the view, so any height it added would move
   every row on screen as it did. */
.behind.scrolled-up {
  height: 0;
  align-items: flex-end;
  padding-top: 0;
}

.card-loading {
  background: var(--panel-2);
}

.jump-latest {
  display: grid;
  width: var(--space-12);
  height: var(--space-12);
  place-items: center;
  padding: 0;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--panel-2);
  color: var(--text-soft);
  box-shadow: var(--shadow-float);
  cursor: pointer;
}

.jump-latest .icon {
  width: var(--icon-sm);
  height: var(--icon-sm);
  transform: rotate(180deg);
}

.stream[data-touch] .jump-latest {
  width: 44px;
  height: 44px;
}

.jump-latest:hover {
  border-color: var(--accent, var(--line-strong));
}

.working {
  display: flex;
  max-width: var(--measure-message);
  align-items: center;
  margin: 0 auto var(--space-6);
  padding-left: calc(var(--avatar-small) + var(--space-6));
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-3);
}

.working-dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  animation: working-pulse 1.4s ease-in-out infinite;
  background: var(--accent);
  box-shadow: var(--accent-glow);
}

.working-tool {
  color: var(--muted);
}

@keyframes working-pulse {
  0%,
  100% {
    opacity: 1;
  }

  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .working-dot {
    animation: none;
  }
}
</style>
