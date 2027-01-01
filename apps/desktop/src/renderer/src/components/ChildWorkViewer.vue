<script setup lang="ts">
import RunInput from './RunInput.vue'
import type { NativeRun } from '@brobot2/runtime'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { absenceUnreadSays } from '../lib/rows-unread'
import type {
  ChildSendResult,
  ChildStateResult,
  ChildTalkRefusal,
  ChildWorkResult,
  WorkflowOutputResult,
} from '../../../shared/runtime-ipc'
import { textViewFor } from '../../../shared/documents'
import { appClosing } from '../lib/app-closing'
import { puttingItBack, withoutTheSent } from '../lib/drafts'
import { draftInput } from '../lib/draft-input'
import { readOnlyTranscript } from '../lib/read-only-transcript'
import DocumentBody from './DocumentBody.vue'
import DocumentViewerFrame from './DocumentViewerFrame.vue'
import MarkdownWords from './MarkdownWords.vue'
import PaperSheet from './PaperSheet.vue'
import SegmentedControl from './SegmentedControl.vue'
import TranscriptView from './TranscriptView.vue'

/**
 * Shows a sub-agent's provider record. A child transcript is folded by readOnlyTranscript
 * and drawn by TranscriptView, with a Raw view beside it. A journal, script or workflow
 * output goes to DocumentBody. While mounted with onRefresh or onReadState it polls every
 * FOLLOW_EVERY_MS. `items` rebuilds the whole fold on each read, so re-reading a longer file
 * does not double rows.
 */
const props = defineProps<{
  result?: ChildWorkResult
  output?: WorkflowOutputResult
  run?: NativeRun
  /** Who this is — the agent's own label, or the run's name for a journal or a script. */
  label: string
  /**
   * The child's agent id. Null for a journal or a script, which belong to a run, so no
   * composer is offered for them.
   */
  agent?: string | null
  /** Re-reads the record. When absent, the record is not re-read. */
  onRefresh?: () => Promise<void>
  /** Ask the provider what this child is doing. Absent means nothing here asks. */
  onReadState?: (agentId: string) => Promise<ChildStateResult>
  /** Offer the child a message. Absent means this mount cannot send, whatever the provider allows. */
  onSend?: (agentId: string, text: string) => Promise<ChildSendResult>
}>()

const emit = defineEmits<{ close: [] }>()

const documentResult = computed(() => props.output ?? props.result)
const documentView = computed(() =>
  props.output?.ok ? textViewFor(props.output.name) : { raw: true, sourceOnly: false },
)

const view = ref<'transcript' | 'raw'>('transcript')

/** One interval drives both the record re-read and the child-state poll. */
const FOLLOW_EVERY_MS = 2_000

/** What the provider last said about this child, or null until it has been asked. */
const childState = ref<ChildStateResult | null>(null)
/** What the last send produced. Cleared the moment the box is typed in again. */
const sent = ref<ChildSendResult | null>(null)
const draft = ref('')
const sending = ref(false)
let replaced = false
const edits = draftInput()
const editedDraft = computed({
  get: () => draft.value,
  set: (value: string) => {
    if (edits.takeReplacement() && sending.value) replaced = true
    draft.value = value
  },
})
/**
 * Turns false once a state read returns any refusal other than `unreachable`, which stops
 * the state poll (see readOnce).
 */
const keepAsking = ref(true)

/**
 * Whether a composer can be offered before the provider answers. Needs an ok transcript
 * result, a non-empty agent id, and both onReadState and onSend. Which provider this is
 * plays no part.
 */
const addressable = computed(
  () =>
    props.result?.ok &&
    props.result.part === 'transcript' &&
    typeof props.agent === 'string' &&
    props.agent.length > 0 &&
    props.onReadState !== undefined &&
    props.onSend !== undefined,
)

/**
 * A followed transcript that hit MAX_CHILD_WORK_BYTES. The capped read stops changing while
 * the child keeps working, so the page says so. Transcripts only: refreshChildWork returns
 * early when there is no agent, so a journal or script is never followed.
 */
const outgrown = computed(
  () =>
    props.onRefresh !== undefined &&
    props.result?.ok &&
    props.result.part === 'transcript' &&
    props.result.truncated,
)

/**
 * The reason markReadOnly puts on cards in this record. It does not say the child finished,
 * because a running child's file is readable too.
 */
const readOnlyNote = computed(() =>
  addressable.value
    ? 'Sub-agent record. Send it something new below.'
    : 'Sub-agent record, read only.',
)

/**
 * One sentence per ChildTalkRefusal, shared by the state read and the send. None names a
 * provider.
 */
const TALK_REFUSAL: Record<ChildTalkRefusal, string> = {
  'unknown-agent': 'No record of this agent.',
  unsupported: 'This agent can’t take messages.',
  'not-live': 'Send this conversation a message first.',
  // A send that timed out or threw may still have reached the child, so this must not say
  // nothing was sent.
  unreachable: 'No reply. Message delivery unconfirmed.',
  // Nothing queues or retries a refused send. The draft stays in the box to send later.
  working: 'Still working. Draft kept; send when idle.',
  'not-accepting': 'This agent can’t take messages now.',
  unloaded: 'No longer running. Record only.',
  error: 'This sub-agent failed. It can’t get messages.',
}

/** What the state read produced, as one sentence — the line the composer is labelled with. */
const stateNote = computed(() => {
  const answer = childState.value
  if (answer === null) return null
  if (!answer.ok) return TALK_REFUSAL[answer.reason]
  const refusal = refusalOf(answer)
  if (refusal !== null) return TALK_REFUSAL[refusal]
  return 'This child is idle and will take a message.'
})

/**
 * Mirrors the runtime's childInputRefusal so the box can be drawn. Main re-checks with a
 * fresh state read right before writing, so the host may refuse a press the box allowed,
 * and the box then shows that refusal.
 */
function refusalOf(answer: Extract<ChildStateResult, { ok: true }>): ChildTalkRefusal | null {
  if (answer.state.status === 'working') return 'working'
  if (answer.state.status === 'unloaded') return 'unloaded'
  if (answer.state.status === 'error') return 'error'
  if (answer.state.acceptsInput === false) return 'not-accepting'
  return null
}

/** Whether Send is enabled right now; the box stays editable either way. */
const canSend = computed(
  () =>
    addressable.value &&
    !sending.value &&
    childState.value?.ok === true &&
    refusalOf(childState.value) === null &&
    draft.value.trim().length > 0,
)

/**
 * A tick does nothing while a refresh is in flight, so slow reads do not stack. It also
 * does nothing while appClosing is set, because main refuses these commands during a quit.
 * Once outgrown, the record re-read is skipped because the capped read returns the same
 * head. The state poll goes on.
 */
let inFlight = false

async function refresh(): Promise<void> {
  if (inFlight || appClosing.value) return
  inFlight = true
  try {
    await readOnce()
  } finally {
    inFlight = false
  }
}

async function readOnce(): Promise<void> {
  const agent = props.agent
  const ask = props.onReadState
  // Awaited together so `inFlight` covers both reads.
  await Promise.all([
    outgrown.value ? undefined : props.onRefresh?.(),
    ask && typeof agent === 'string' && agent.length > 0 && keepAsking.value
      ? ask(agent).then((answer) => {
          childState.value = answer
          if (!answer.ok && answer.reason !== 'unreachable') keepAsking.value = false
        })
      : undefined,
  ])
}

let following: ReturnType<typeof setInterval> | undefined

/**
 * Started in onMounted so server-rendered render tests (renderToString) never start the
 * timer.
 */
onMounted(() => {
  if (props.onRefresh === undefined && props.onReadState === undefined) return
  void refresh()
  following = setInterval(() => void refresh(), FOLLOW_EVERY_MS)
})

onBeforeUnmount(() => {
  if (following !== undefined) clearInterval(following)
})

/**
 * send() does not check canSend. The host decides with a fresh state read. A refusal is
 * shown and the draft is kept.
 */
async function send(): Promise<void> {
  const agent = props.agent
  const offer = props.onSend
  if (!offer || typeof agent !== 'string' || agent.length === 0) return
  const text = draft.value
  if (text.trim().length === 0) return
  sending.value = true
  replaced = false
  try {
    const answer = await offer(agent, text)
    sent.value = answer
    if (replaced) {
      if (!answer.ok) draft.value = puttingItBack(text, draft.value)
    } else if (answer.ok) {
      draft.value = withoutTheSent(draft.value, text)
    }
    await refresh()
  } finally {
    sending.value = false
  }
}

/** The child's conversation, folded like a live one, with its cards marked read-only. */
const items = computed(() => {
  const result = props.result
  if (!result?.ok || result.entries === undefined) return []
  const state = readOnlyTranscript(
    result.entries.map((event, index) => ({
      event,
      errorFacts: result.errorFacts?.[index],
    })),
    readOnlyNote.value,
  )
  return state.items
})

/**
 * Counted in main by countThinkingBlocks over the raw lines, because the imported entries
 * (importClaudeTranscript) carry no thinking blocks. The page states the count instead of
 * drawing empty cards.
 */
const thinkingBlocks = computed(() => (props.result?.ok ? (props.result.thinkingBlocks ?? 0) : 0))

const NO_RECORD = 'This conversation has no record of that agent'
const REFUSAL: Record<string, string> = {
  'unknown-agent': `${NO_RECORD}, so there is nothing to open.`,
  // A child thread that belongs to no run has no journal or script to open.
  unsupported: 'No workflow journal or script to open.',
  // Covers both a removed file and a child that has not written one yet. locateChildWork
  // returns null in both cases.
  gone: 'Child record unavailable.',
  // Refused when the file cannot be shown as text: not a regular file (a folder or a special
  // file), or NUL bytes in its head (readTextFile).
  'not-readable': 'That file cannot be shown as text here.',
  unreadable: 'The file is there, and could not be read.',
}

const NO_OUTPUT = 'This run did not report an output file'
const OUTPUT_REFUSAL: Record<string, string> = {
  'no-output': `${NO_OUTPUT}.`,
  gone: 'Output file is gone.',
  unreadable: 'The output file is there, and could not be read.',
}

/**
 * For `unknown-agent` (child work) and `no-output` (workflow output), when rowsUnread is
 * above 0 the sentence says the absence holds only for the rows that could be read, and how
 * many could not (absenceUnreadSays).
 */
const refusal = computed(() => {
  const output = props.output
  if (output && !output.ok) {
    const unread = output.reason === 'no-output' ? absenceUnreadSays(output.rowsUnread) : null
    const text =
      unread !== null
        ? `${NO_OUTPUT} ${unread}.`
        : (OUTPUT_REFUSAL[output.reason] ??
          REFUSAL[output.reason] ??
          'The output file could not be opened.')
    return { text, cy: 'workflow-output-refusal' }
  }
  if (!props.result || props.result.ok) return null
  const unread =
    props.result.reason === 'unknown-agent' ? absenceUnreadSays(props.result.rowsUnread) : null
  const text =
    unread !== null
      ? `${NO_RECORD} ${unread}. There is nothing to open.`
      : (REFUSAL[props.result.reason] ?? 'That could not be opened.')
  return { text, cy: 'child-work-refusal' }
})

/**
 * What the reader would otherwise get wrong, stated under the head: a cut file, lines that could not
 * be read, and a follow that hit its ceiling, so a screen that stopped changing is not taken for a
 * child that stopped working.
 */
const notes = computed(() => {
  const result = props.result
  const said: { text: string; cy: string }[] = []
  if (documentResult.value?.ok && documentResult.value.truncated)
    said.push({
      text: `Showing the first part of a ${Math.round(documentResult.value.bytes / 1024)} KB file.`,
      cy: props.output ? 'workflow-output-truncated' : 'child-work-truncated',
    })
  if (result?.ok && result.unreadable)
    said.push({
      text: `${result.unreadable} ${result.unreadable === 1 ? 'line' : 'lines'} unreadable.`,
      cy: 'child-work-unreadable',
    })
  if (outgrown.value)
    said.push({
      text: 'Record too long to follow. Live updates stopped.',
      cy: 'child-work-outgrown',
    })
  return said
})

const TRANSCRIPT_VIEWS = [
  { value: 'transcript', label: 'Transcript', cy: 'child-view-transcript' },
  { value: 'raw', label: 'Raw', cy: 'child-view-raw' },
] as const

const PART_WORD: Record<string, string> = {
  transcript: 'transcript',
  journal: 'journal',
  script: 'script',
}
</script>

<template>
  <DocumentViewerFrame
    :data-cy="output ? 'workflow-output-viewer' : 'child-work-viewer'"
    :notes="notes"
    :refusal="refusal"
    @close="emit('close')"
  >
    <template #head>
      <!-- ⚠️ **Hooked since 115**: this is who the reader thinks they opened, and it was the one
           thing on this header no test in the repo could even select. The label travels with the
           request from the card that raised it, and an empty one is a heading that says nothing. -->
      <strong class="name" :data-cy="output ? undefined : 'child-work-label'">{{ label }}</strong>
      <span
        v-if="documentResult?.ok"
        class="file"
        :data-cy="output ? 'workflow-output-name' : 'child-work-name'"
      >
        {{ documentResult.name }}
      </span>
      <!-- The run it belongs to, when it belongs to one. A plain Task child is in no run and this
           says nothing rather than inventing a name for the absence (086/104). -->
      <span v-if="result?.ok && result.runId" class="file" data-cy="child-work-run">
        {{ result.runId }}
      </span>
      <span v-if="result?.ok" class="part" data-cy="child-work-part">
        {{ PART_WORD[result.part] ?? result.part }}
      </span>
      <!-- ⚑ **What the sidecar knew and the card could not say** (115): the dispatch's own
           description, and the tool-use that made it. Only a plain `Task` child's `.meta.json`
           carries either — a workflow agent's says only that it is a workflow agent — so both are
           conditional, and their absence is silence rather than a blank. -->
      <MarkdownWords
        v-if="result?.ok && result.title"
        class="asked"
        data-cy="child-work-title"
        :text="result.title"
      />
      <span v-if="result?.ok && result.parentToolCallId" class="file" data-cy="child-work-parent">
        from {{ result.parentToolCallId }}
      </span>
    </template>

    <!-- A CHILD'S TRANSCRIPT: the conversation, with the bytes behind it. -->
    <RunInput v-if="result" :text="run?.input" :progress="run?.progress" :result="run?.result" />
    <template v-if="result?.ok && result.part === 'transcript'">
      <div class="seg-bar">
        <SegmentedControl v-model="view" :options="TRANSCRIPT_VIEWS" />
      </div>
      <div class="stage" :data-view="view">
        <PaperSheet data-cy="child-work-paper">
          <p v-if="thinkingBlocks" class="note" data-cy="child-work-thinking-note">
            {{ thinkingBlocks }} thinking {{ thinkingBlocks === 1 ? 'block' : 'blocks' }}, reasoning
            not recorded.
          </p>
          <p v-if="items.length === 0" class="note" data-cy="child-work-empty">
            This file holds no conversation this app could read.
          </p>
          <!-- ⛔ No `@decide`, no `@respond`, no composer: there is nothing here that can send. -->
          <TranscriptView v-if="view === 'transcript'" :items="items" who="sub-agent" />
          <pre v-else class="view-raw" data-cy="child-work-raw">{{ result.text }}</pre>
        </PaperSheet>
      </div>

      <!-- ⛔ **The composer** (296), and it is drawn from what the provider said about THIS child —
           never from which provider it is (039's rule, `provider-neutrality.test.ts`). The whole
           block is absent when this mount has no channel at all; when it has one, the sentence is
           always present, because a dark box with no explanation is the thing 169 was about. -->
      <div v-if="addressable" class="talk" data-cy="child-talk">
        <p class="talk-note" data-cy="child-talk-note">
          {{ stateNote ?? 'Asking the agent what this child is doing…' }}
        </p>
        <textarea
          v-model="editedDraft"
          @beforeinput="edits.beforeInput"
          class="talk-box"
          data-cy="child-talk-input"
          rows="2"
          :placeholder="`Say something to ${label}`"
          :aria-label="`Say something to ${label}`"
          @input="sent = null"
        ></textarea>
        <div class="talk-row">
          <!-- ⚠️ **`disabled` and not merely dimmed**, so the keyboard reaches exactly what the
               mouse does — 223's rule about never promising a gesture the mount has switched off. -->
          <button
            class="talk-send"
            type="button"
            data-cy="child-talk-send"
            :disabled="!canSend"
            @click="send()"
          >
            {{ sending ? 'Sending…' : 'Send' }}
          </button>
          <span v-if="sent && sent.ok" class="talk-said" data-cy="child-talk-sent">
            Sent. Refresh to see it in the record.
          </span>
          <span v-else-if="sent" class="talk-said" data-cy="child-talk-refused">
            {{ TALK_REFUSAL[sent.reason] }}
          </span>
        </div>
      </div>
    </template>

    <div v-else-if="documentResult?.ok" class="stage">
      <DocumentBody
        :source="documentResult.text"
        :filename="documentResult.name"
        :raw="documentView.raw"
        :source-only="documentView.sourceOnly"
      />
    </div>
  </DocumentViewerFrame>
</template>

<style scoped>
.part {
  color: var(--accent-2-text);
  font-size: var(--type-caption);
}

/* What it was asked to do. It clips rather than wrapping: the header is one line, and a long
   description must not push the close button off the row. */
.asked {
  overflow: hidden;
  color: var(--muted);
  font-size: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Notes about the record, on its paper. */
.note {
  margin: 0;
  padding: var(--space-3) var(--space-5);
  border-bottom: var(--border-width) solid var(--paper-line);
  color: var(--paper-muted);
  font-size: var(--type-caption);
}

.seg-bar {
  display: flex;
  justify-content: flex-end;
  padding: var(--space-3) var(--space-5);
  border-bottom: var(--border-width) solid var(--line);
}

/* The composer (296). ⚠️ **Outside `.paper`, deliberately.** The paper is the child's own record —
   a white island whatever the theme — and this is not part of that
   record: it is this window speaking. Putting it on the paper would draw a message that has not been
   sent as though it were already in the transcript. So it sits on the panel's own chrome, in the
   ambient theme, exactly where a composer sits everywhere else in this app. */
.talk {
  display: flex;
  flex-direction: column;
  padding: var(--space-5);
  border-top: var(--border-width) solid var(--line);
  gap: var(--space-3);
}

.talk-note {
  margin: 0;
  color: var(--muted);
  font-size: var(--type-caption);
}

.talk-box {
  width: 100%;
  box-sizing: border-box;
  padding: var(--space-4);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-field-legacy);
  background: var(--wash-2);
  color: var(--text);
  font: var(--type-small) / 1.5 inherit;
  resize: vertical;
}

.talk-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.talk-send {
  height: 26px;
  padding: 0 var(--space-5);
  border: 0;
  border-radius: var(--radius-xs);
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
  font-size: var(--type-caption);
  font-weight: var(--fw-semibold);
}

/* ⛔ `--accent-ink` on `--accent` above, and NOT `--badge-ink`: the trap `SegmentedControl` records. */
.talk-send:disabled {
  background: var(--wash-2);
  color: var(--faint);
}

.talk-said {
  color: var(--muted);
  font-size: var(--type-caption);
}
</style>
