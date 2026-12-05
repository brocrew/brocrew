<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref } from 'vue'
import { useOlderHistory } from '../composables/useOlderHistory'
import { useLogging } from '../composables/useLogging'
import { useStickToBottom } from '../composables/useStickToBottom'
import { repliedAfter } from '../lib/asked-without-waiting'
import { isAwaitingAnswer, itemKey, type ImageItem } from '../lib/transcript'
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

/** Render folded items using the workspace's Debug setting for visibility. */
const props = withDefaults(defineProps<TranscriptViewProps>(), {
  who: 'Assistant',
  footprint: '',
  held: undefined,
  hasOlder: false,
  turnAligned: true,
  loadOlder: undefined,
  atTail: true,
  jumpToLatest: undefined,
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
  paths: null,
})

const logging = useLogging()
const shown = computed(() => visibleItems(props.items, logging.state.value?.debug ?? false))

/** The quiet line at the end while a turn runs ({@link workingLine}). */
const working = computed(() => workingLine(props.turnRunning, shown.value))

/**
 * 🔴 **the taken-back go-aheads that may still say *carry on*** — over `props.items`, every
 * item and not the mode's list, for {@link heldIds}' neighbour's reason: what came after a row is a
 * fact about the conversation, and flipping the transcript mode must not change it.
 */
const mayCarryOn = computed(() =>
  takenBackGoAheadsThatMayCarryOn(props.items, props.canTakeAMessage),
)

/**
 * Fold consecutive tool calls after filtering by transcript mode, so hidden calls cannot change
 * adjacency in the rows the reader sees.
 */
const rows = computed<readonly TranscriptRow[]>(() => transcriptRows(shown.value))

/**
 * ⚑ **Assistant messages a person has already replied after** (provider follow-ups 1) — a message of
 * theirs, sent or held, follows it. Read from the TRANSCRIPT rather than kept on the card, so a
 * re-render, a switch away and back, or a reopen cannot offer a question's choices again
 * (no submitted state in a component ref). See {@link repliedAfter}.
 */
const answeredAssistantIds = computed(() => repliedAfter(shown.value))

/**
 * ⚑ **the held ids as a set, built once per fold rather than once per row.**
 *
 * ⛔ **`null` and not an empty set when the prop is absent**, because the two answer different
 * questions — see {@link held}. `where-the-work-is.ts` is the one place that difference is read.
 */
const queueById = computed(
  () => new Map((props.queuedDisclosures ?? []).map((one) => [one.id, one])),
)
const heldIds = computed<ReadonlySet<string> | null>(() =>
  props.held === undefined ? null : new Set(props.held),
)

/**
 * 🔴 **every document this transcript was HANDED, so a sentence naming one can open it** —
 * see `the-document-a-report-names.ts`, where the roster and the work report's own press are the
 * same predicate.
 *
 * ## ⛔ `props.items` and NOT {@link shown}, which is the mode's list
 *
 * ⚠️ **`visibleItems` hides rows in `normal`**, and a roster built from it would make a control in
 * a reply appear and disappear as a person flips the transcript mode — a fact about a document
 * answered by a display setting. ⛔ The window is the bound that belongs here and it is stated
 * where the roster is built.
 */
/** ⚑ **UI-002 · the tree's files, looked up by the cards** — `null` while nothing has been read. */
const kept = computed(() => filesOnScreen(props.files ?? null))

const documentsNamed = computed<readonly string[]>(() =>
  everyResourceAReportNames(props.items, props.canOpenDocument),
)

/**
 * How many rows sit above the newest compaction boundary — the **summarised-out** region.
 *
 * Everything before the last boundary is context the model no longer sees verbatim, and it reads
 * that way: `--faint` and reduced opacity. Quiet rather than struck through, because those turns
 * still happened and are still worth reading; they are just no longer in the agent's head.
 *
 * ⚠️ **Computed over `shown`, not `items`.** The class lands on rendered rows, so the boundary it
 * counts from has to be a rendered one. Using `items` would put the fade on the wrong rows the
 * moment normal mode hid anything between them — and `compaction` is exempt from that filter
 * (`transcript-mode.ts`), so the newest boundary is always in `shown` when it is in `items`.
 *
 * `-1` when there is none, which makes every `index < faded` false and costs no second branch.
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

// Follow both a new item and a growing streamed one, without watching the whole list deeply — a
// turn can push hundreds of deltas through here. Keyed off what is actually SHOWN, so in `normal`
// a burst of hidden chatter does not yank the view.
//
// Switching mode also re-anchors to the newest item, deliberately: the list the user was
// positioned in no longer exists, and holding a stale offset into a different list is more
// disorienting than landing on the latest content. Scrolling up still releases the follow.
//
// `footprint` is in the signal because the activity pill is a SIBLING of this scroll container, not
// a child: when it appears, this element loses ~28px of height while `scrollTop` stays put, and a
// reader pinned to the bottom silently loses the last line to the fold. No item changed, so nothing
// else here would fire. Claude's `requesting` status arrives as an activity event with no content
// beside it, so that gap lasts until the first delta rather than a frame.
const {
  el,
  onScroll: followBottom,
  release: releaseFollow,
  grew,
  endInView,
} = useStickToBottom(() => {
  const last = shown.value.at(-1)
  return `${shown.value.length}:${last && 'text' in last ? last.text.length : 0}:${props.footprint}`
})

/**
 * Paging backwards (054), on the SAME element the follow uses.
 *
 * The two are opposite ends of one gesture and there is exactly one scroll listener, so they are
 * composed here rather than each binding their own: two `@scroll` handlers on one element would run
 * in declaration order and the ordering would be invisible in the template.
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

function onScroll(): void {
  followBottom()
  // Only when a container actually gave us something to call. A transcript with no paging behind
  // it — a live session that has never been reopened — must not run a fetch that does nothing.
  //
  // 🔴 **UI-010 (F053) · and never for a reader whose newest line is on screen.** The fetch band is
  // the top 400px, and `scroll` also fires for the follow's OWN write: in a conversation whose drawn
  // content overflows the box by less than the band — a page of mostly thinking deltas and status
  // events draws a few rows — every line the follow pinned asked for older history. On a busy
  // conversation one page back passes the window's cap (a full page, the live events since, and
  // another page), the cap releases the newest end, and the window let go of the tail with nobody
  // having scrolled: the reply it was cut in stayed drawn as *streaming*, frozen, under the bar.
  // ⚑ A reader at the end is not asking for the beginning; *Load earlier messages* still is.
  if (props.loadOlder && !endInView.value) older.onScroll()
}

/**
 * Jump to the newest page, then its bottom. The normal follow only moves a reader already there.
 * Older paging releases the follow before restoring an anchor. Focus scrolling lets the scroll
 * event release it, and the follow avoids same-value writes that could cancel that smooth scroll.
 *
 * Jumping and the follow both want the bottom. The resulting scroll event rearms the follow on the
 * next frame. A zero-to-zero scroll on a page that fits does not fire that event. No content is
 * hidden in that case, so keep one owner of the follow state.
 */
const jumping = ref(false)

async function jumpBack(): Promise<void> {
  // Keep one jump in flight. The store's at-tail check precedes its await and cannot deduplicate
  // a second press during the read and fold.
  if (jumping.value) return
  jumping.value = true
  try {
    await props.jumpToLatest?.()
    await nextTick()
    // atTail is the receipt. A refused history read leaves the old window and scroll where they were.
    if (props.atTail) {
      const node = el.value
      if (node) node.scrollTop = node.scrollHeight
    }
  } finally {
    jumping.value = false
  }
}

/**
 * Bring one entry into view and mark which one it was — how the session panel gets you back
 * to the thing it is telling you about.
 *
 * Returns whether it found it, and the caller is expected to care. The panel only ever asks for
 * items it can see in this same list, so `false` means the view moved underneath it (a mode change,
 * a page released) between the render and the click — and scrolling somewhere arbitrary would be
 * worse than not moving.
 *
 * The item ids this matches on are the fold's own `prefix_N`, so they need no escaping inside a
 * quoted attribute selector; nothing user-supplied ever reaches here.
 */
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
  // Centred rather than top-aligned: a permission card is usually a reply to something just above
  // it, and landing with that context on screen is the difference between "here it is" and "here
  // is a card, scroll up to find out why".
  const toggle = node.querySelector<HTMLButtonElement>('[data-cy="exchange-toggle"]')
  if (toggle?.getAttribute('aria-expanded') === 'false') {
    toggle.click()
    void nextTick(() => node.scrollIntoView({ block: 'center', behavior }))
  } else node.scrollIntoView({ block: 'center', behavior })
  // Scrolling ALONE does not answer "which one" when three cards are on screen at once. The mark
  // is removed on a timer rather than left to the next click, so it never accumulates.
  window.clearTimeout(flashTimer)
  el.value?.querySelectorAll('.entry.flash').forEach((marked) => marked.classList.remove('flash'))
  // Reading a layout property between the remove and the add is what makes the animation RESTART
  // when the same row is pressed twice. Without it the browser coalesces both class changes into
  // one style recalculation, sees no transition of the animation-name, and lets the ring carry on
  // fading from wherever it had got to — so the second press looks like nothing happened, on the
  // one control whose whole job is to answer "which one".
  void node.offsetWidth
  node.classList.add('flash')
  flashTimer = window.setTimeout(() => node.classList.remove('flash'), 1600)
  return true
}

let flashTimer = 0
onScopeDispose(() => window.clearTimeout(flashTimer))

defineExpose({ focusItem })
</script>

<template>
  <section ref="el" class="stream" data-cy="transcript" @scroll="onScroll" @load.capture="grew">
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
        @click="older.loadOlder()"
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
         requiring component attribute fallthrough. Scroll anchoring uses the stable ledger ordinal
         because a prepend renumbers the per-fold ids. Rows without an ordinal cannot be anchors. -->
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
          :hold-disclosure="
            row.item.kind === 'queued' && row.item.messageId
              ? queueById.get(row.item.messageId)
              : undefined
          "
          :limit-now="props.limitNow"
          :kept="kept"
          :can-open-document="props.canOpenDocument"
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
          :taken-in="props.takenIn ?? null"
          :held="heldIds"
          @open-conversation="(sessionId) => $emit('openConversation', sessionId)"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
        />
        <!-- A queued message has its own entry so it cannot look like a message already sent. -->
        <QueuedMessage
          v-else-if="row.item.kind === 'queued'"
          :item="row.item"
          :hold-disclosure="row.item.messageId ? queueById.get(row.item.messageId) : undefined"
          :limit-now="props.limitNow"
          :identities="props.identities ?? null"
          :own-agent="props.ownAgent ?? null"
          :may-carry-on="mayCarryOn.has(row.item.id)"
          :recorded="props.recorded"
          :with-its-next-message="props.recorded && props.takenWithoutThisWindow === null"
          :can-restore="props.canRestoreQueued"
          :held="heldIds"
          @open-conversation="(sessionId) => $emit('openConversation', sessionId)"
          :can-stop="props.canStopTurn"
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
          :can-answer="props.canSendAnswers && !answeredAssistantIds.has(row.item.id)"
          @open-document="(resourceId) => $emit('openDocument', resourceId)"
          @answer="(text) => $emit('sendAnswer', text)"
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
          @respond="(id, response) => $emit('respond', id, response)"
          @move="(id, decision) => $emit('move', id, decision)"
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
          @decide="(id, decision) => $emit('decide', id, decision)"
          @take-it-over="$emit('takeItOver')"
        />
        <QuestionCard
          compact
          v-else-if="row.item.kind === 'userInput'"
          :item="row.item"
          :draft="props.draftFor?.(row.item.request.id)"
          :own-agent="props.ownAgent ?? null"
          :taken-without-this-window="props.takenWithoutThisWindow"
          :paths="props.paths"
          @respond="(id, response) => $emit('respond', id, response)"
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
        <!-- ⛔ **The conversation's memory, in both modes** (318, 319, 332, W7.128): a note kept in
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
         that. Rendered only when the newest message is out of the reader's view. -->
    <!-- 🔴 **UI-010 (F053) · gated on where the newest message IS, and the two ways it leaves the
         view.** The window let go of the end (`!atTail`, 313: the escape must exist whether or not
         anything arrives, or an idle session strands its reader), or the reader scrolled up a
         window that still holds it (`endInView`). ⛔ Never on the window's count of arrivals, which
         counts events — every thinking delta among them — and has nothing to say about the screen.
         See the `atTail` prop. -->
    <div
      v-if="props.jumpToLatest && (!props.atTail || !endInView)"
      class="behind"
      data-cy="transcript-behind"
    >
      <button
        type="button"
        class="jump-latest"
        data-cy="jump-to-latest"
        :disabled="jumping"
        @click="jumpBack()"
      >
        Jump to latest
      </button>
    </div>

    <p v-if="shown.length === 0" class="empty" data-cy="transcript-empty">
      {{ items.length === 0 ? 'No messages yet.' : 'Nothing to show yet.' }}
    </p>
  </section>
</template>

<style scoped>
/* Break long paths and identifiers inside the transcript, not the whole window. */
.stream {
  min-height: 0;
  flex: 1;
  padding: var(--space-12);
  overflow: auto;
  overflow-wrap: anywhere;
  scrollbar-color: var(--scrollbar-thumb) transparent;
  scrollbar-width: thin;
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

.behind {
  position: sticky;
  z-index: 1;
  bottom: 0;
  display: flex;
  justify-content: center;
  padding-top: var(--space-4);
}

.jump-latest {
  padding: var(--space-2) var(--space-5);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-pill);
  background: var(--panel-2);
  color: var(--text-soft);
  box-shadow: var(--shadow-float);
  cursor: pointer;
  font-size: var(--type-caption);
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
