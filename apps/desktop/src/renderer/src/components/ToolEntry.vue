<script setup lang="ts">
import type { PathsHere } from '../composables/useMessagePaths'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { CapabilityStatus, ChildWorkInput, CommandTail } from '../../../shared/runtime-ipc'
import { BACKGROUND_SENTENCE, BACKGROUND_WORD, backgroundState } from '../lib/background-work'
import {
  answerIsPrinted,
  commandIsLive,
  outputStandingFor,
  tailAbsence,
  tailDroppedNote,
} from '../lib/command-tail'
import { useStickToBottom } from '../composables/useStickToBottom'
import { ANSWER_NOT_HELD } from '../lib/tool-answer'
import { TOOL_OUTCOME_WORD, didNotPlainlySucceed, toolOutcome, toolTook } from '../lib/tool-outcome'
import type { ToolItem, TranscriptItem } from '../lib/transcript'
import { whatItWasTold } from '../lib/outgoing-card'
import { callHeading } from '../lib/own-call'
import { filesKeptSaid } from '../lib/words-and-their-files'
import PathFailure from './PathFailure.vue'
import PrintedText from './PrintedText.vue'
import SubAgentEntry from './SubAgentEntry.vue'
import WorkflowEntry from './WorkflowEntry.vue'
import MarkdownWords from './MarkdownWords.vue'
import RunInput from './RunInput.vue'
import { useOpenStep } from '../composables/useOpenSteps'

/**
 * One tool call as a foldable row, also drawn opened in a ToolRun's panel and in answer views.
 * Calls that draw as a card go to OutgoingEntry before this one.
 */
const props = withDefaults(
  defineProps<{
    paths?: PathsHere | null
    item: ToolItem & Pick<TranscriptItem, 'at'>
    /** Supplied by the pane, which runs one follow timer for all followed rows. */
    tail?: CommandTail | null
    /**
     * Whether this session's handle can be asked at all — `SessionLiveness.canReadCommandOutput`.
     * A recording is `false` however capable its provider is.
     */
    canWatch?: boolean
    /**
     * The provider's commandOutput standing. When output cannot be read, an absent standing's
     * reason is shown instead of the generic sentence.
     */
    outputCapability?: CapabilityStatus | null
    /** Read instead of outputCapability once the call detached. */
    backgroundOutputCapability?: CapabilityStatus | null
    /** The pane's canStopBackgroundWork, the same gate the background-work card's Stop reads. */
    canStop?: boolean
    /**
     * A stop this card asked for is in flight. The latch is keyed by call id because Codex recycles
     * processId.
     */
    stopping?: boolean
    /**
     * A flag, not the answer: nothing is read until the button is pressed.
     * False shows the gap so the short receipt is not taken for the whole answer.
     */
    canReadAnswer?: boolean
    /**
     * Whether a sub-agent's transcript, or a workflow's agents, journal and script, have somewhere
     * to open. Off, the nested cards draw no button for them.
     */
    canOpenChild?: boolean
    /** Whether a workflow's output file has somewhere to open. Off, only its name is shown. */
    canOpenOutput?: boolean
    /** Whether a kept file one of this app's own tools answers with can be opened. */
    canOpenDocument?: boolean
    opened?: boolean
  }>(),
  {
    tail: null,
    canWatch: false,
    outputCapability: null,
    backgroundOutputCapability: null,
    canStop: false,
    stopping: false,
    canReadAnswer: false,
    canOpenChild: true,
    canOpenOutput: true,
    canOpenDocument: false,
    opened: false,
  },
)

const emit = defineEmits<{
  /** A workflow's output file. The overlay that shows it belongs to the pane. */
  openOutput: [taskId: string, workflow: string]
  /** A sub-agent's transcript, or a workflow's journal or script, named by id rather than path. */
  openChild: [what: ChildWorkInput, label: string]
  /** Raised for the pane's single follow timer, keyed by call id. */
  watch: [callId: string, on: boolean]
  /**
   * Both ids: the stop is sent with the provider's key, but the in-flight latch is keyed by call id
   * because Codex recycles processId.
   */
  stop: [callId: string, key: string]
  /** Handled by the pane, keyed by call id. `name` labels the panel. */
  openAnswer: [callId: string, name: string]
  openDocument: [resourceId: string]
}>()

/** The files this app itself says it kept: only its own tools' answers are read for them. */
const documents = computed(() =>
  props.canOpenDocument && props.item.own !== undefined
    ? filesKeptSaid(props.item.result?.summary)
    : [],
)

/** Folded by default — a turn can run a dozen of these, and the output is for when you ask. */
const folded = ref(!props.opened)

const background = computed(() =>
  props.item.background ? backgroundState(props.item.background) : null,
)

const status = computed(() => toolOutcome(props.item))

const openStep = useOpenStep()
/** Said in place of "running…" and "still running", where one of them is not so. */
const held = computed(() => {
  const open = props.item.background
    ? background.value === 'running'
    : props.item.result === null && !props.item.unfinished
  return open ? openStep(props.item.callId) : null
})

const backgroundWord = computed(() =>
  background.value === null ? null : BACKGROUND_WORD[background.value],
)
const amiss = computed(() => {
  if (props.item.undone !== undefined) return null
  if (props.item.result === null || !didNotPlainlySucceed(props.item)) return null
  const word = TOOL_OUTCOME_WORD[status.value]
  // Detached work's ending already says this word beside it; one word, said once.
  return word === backgroundWord.value ? null : word
})
const backgroundNote = computed(() =>
  background.value === null ? undefined : BACKGROUND_SENTENCE[background.value],
)

const took = computed(() => toolTook(props.item, props.item.at))

const live = computed(() => commandIsLive(props.item))

const printed = computed(() => answerIsPrinted(props.item))
const answered = computed(() => {
  const { result, undone, told } = props.item
  if (result === null) return ''
  return undone === undefined ? result.summary : whatItWasTold(result, told)
})
/** A path press in the printed answer that did not work, said under the box. */
const printedFailure = ref<string | null>(null)

/**
 * Gated on `live`, not just a key: Codex recycles processId, so a finished row's key may name
 * another process.
 */
const stoppable = computed(() => props.canStop && live.value && props.item.stopKey !== undefined)

/** Only an open row asks to be followed, so folded rows cost no reads. */
const watching = computed(() => !folded.value && live.value)

/**
 * What this card last raised, not what `watching` says now. A settling call can unmount before the
 * watcher runs with `watching` already false, so unmount must undo what was sent.
 */
let told = false
watch(
  watching,
  (on) => {
    if (on === told) return
    told = on
    emit('watch', props.item.callId, on)
  },
  { immediate: true },
)

/** onBeforeUnmount, not onUnmounted: Vue drops emits from an unmounted instance. Reads `told`. */
onBeforeUnmount(() => {
  if (told) emit('watch', props.item.callId, false)
})

/** A function so the key is narrowed here rather than cast in the template. */
function stopThis(): void {
  const key = props.item.stopKey
  if (key !== undefined) emit('stop', props.item.callId, key)
}

const absence = computed(() =>
  tailAbsence(
    props.tail,
    props.canWatch,
    outputStandingFor(
      background.value !== null,
      props.outputCapability,
      props.backgroundOutputCapability,
    ),
  ),
)
const droppedNote = computed(() =>
  props.tail && props.tail.dropped > 0 ? tailDroppedNote(props.tail.dropped) : null,
)

const { el: tailBox, onScroll: followTail } = useStickToBottom(() => props.tail?.text)
</script>

<template>
  <!-- ⛔ `data-background-id` is the CORRELATION between this row and the registry above the
       composer (248 §3). The two surfaces show one piece of work in two places on purpose — the
       conversation says what happened, the bar says what is still happening and offers the stop —
       and without a shared key on screen a reader cannot tell that the row saying "still running"
       is the row the bar is offering to stop. Absent whenever the provider named no key.

       ⚑ **`587` · and it leaves the screen when the work ENDS**, because the row stops being a card
       at that moment. ⚠️ That is the same instant the registry above the composer drops it, so the
       two surfaces still agree — the key exists for exactly as long as there are two of them. -->
  <div
    class="tool-entry"
    :class="{ folded }"
    data-cy="tool-entry"
    :data-status="status"
    :data-background-id="item.background?.id"
  >
    <button
      class="tool-head"
      type="button"
      :data-cy="`tool-toggle-${item.id}`"
      @click="folded = !folded"
    >
      <svg class="icon"><use href="#i-terminal" /></svg>
      <!-- Label memory activity explicitly because ellipsis can hide the informative end of a long path. Put the relative filename first and retain the full path on `title`, in selectable body text and on the event. Derive the store from `system/init.memory_paths.auto`. Keep the tool's own `Write`/`Edit`/`Read` name first: it says what happened, while the badge says where. -->
      <span class="tool-summary">
        <strong>{{ callHeading(item) }}</strong>
        <!-- ⚠️ **Truthiness, and deliberately** (found reviewing this diff). `target` never produces
             an empty relative path — the store directory itself is refused there — but the ledger's
             bound is a `.max()` and a REPLAYED row from a build whose rules differed reaches this
             component without passing the adapter again. An empty label draws a badge with nothing
             beside it; this draws the ordinary row instead, which is the safe direction and does not
             cost the whole event a degradation the way a `.min(1)` on the schema would. -->
        <template v-if="item.memoryPath">
          <span class="memory-badge" data-cy="tool-memory">this profile’s memory</span>
          <code :title="item.summary" data-cy="tool-memory-path">{{ item.memoryPath }}</code>
        </template>
        <code v-else>{{ item.summary }}</code>
      </span>
      <span class="tool-meta">
        <span class="status-dot" :class="held ? undefined : status"></span>
        <span v-if="amiss" class="took amiss" data-cy="tool-amiss">{{ amiss }}</span>
        <!-- ⛔ The detached row's own word, FIRST, because it is the fact the row was missing (248).
             It sits beside `took` rather than instead of it: once the work ends, how long it really
             ran is the other half of the completion record, and the two are one sentence — "finished
             · 30.1 s". While it runs there is no duration, so there is nothing to sit beside. -->
        <span
          v-if="backgroundWord"
          class="took background"
          :title="backgroundNote"
          data-cy="tool-background"
          >{{ held ?? backgroundWord }}</span
        >
        <span v-if="took" class="took" data-cy="tool-took">{{ took }}</span>
        <!-- Says what we know and stops there (074). "did not finish" is a fact — the result never
             came and never will; "failed" would be a verdict nobody reported. -->
        <!-- ⚠️ `!item.result` first, and it is not redundant with `took` (found in review). `took`
             is null whenever EITHER timestamp is missing, so a result that arrived without an `at`
             falls through — and without this guard the row would read "did not finish" about a call
             that finished. The `status` computed already prefers the result; this makes the label
             agree with it rather than with the clock. -->
        <span
          v-else-if="!backgroundWord && !item.result && item.unfinished"
          class="took unfinished"
          data-cy="tool-unfinished"
        >
          did not finish
        </span>
        <span v-else-if="!backgroundWord && !item.result" class="took" data-cy="tool-open">{{
          held ?? 'running…'
        }}</span>
        <svg class="icon bb-chevron" :class="{ open: !folded }"><use href="#i-chevron" /></svg>
      </span>
    </button>
    <!-- Stops only this command and leaves the turn running.

         ⚑ **Measured before it was drawn**: with a turn blocked on
         `sleep 300.52243`, the key on this very card stopped the process, the OS confirmed it, and
         the turn went on to complete with an honest failed receipt. Ending a command is not ending
         a conversation, and until now the app had no way to say so.

         ⚠️ **OUTSIDE the fold button and not inside it**, because the head is a `<button>` and a
         button inside a button is invalid HTML that browsers reflow unpredictably. It is its own
         row so that pressing Stop can never be a mis-aimed press on the toggle. -->
    <div v-if="stoppable" class="tool-stop">
      <button
        class="stop-one"
        type="button"
        :disabled="props.stopping"
        :title="
          props.stopping
            ? 'Asked to stop. The provider reports the ending on its own.'
            : 'Stop this one command. The conversation keeps running.'
        "
        :data-cy="`tool-stop-${item.id}`"
        @click="stopThis"
      >
        {{ props.stopping ? 'Stopping…' : 'Stop this command' }}
      </button>
    </div>
    <!-- Opened: what the call was asked, its live output, and what it answered, as sent. The
         `answer` slot is where the whole-answer panel puts the complete answer instead. -->
    <div class="tool-open">
      <template v-if="item.own !== undefined || item.toolSaid !== undefined">
        <p class="cap">what was called</p>
        <pre class="text" data-cy="tool-called">{{ item.name }}</pre>
      </template>
      <p class="cap">what it was asked</p>
      <pre class="text" data-cy="tool-input">{{ item.run?.input ?? item.summary }}</pre>
      <RunInput :progress="item.run?.progress" :result="item.run?.result" />
      <div v-if="!folded && live" class="tool-tail" :data-cy="`tool-tail-${item.id}`">
        <p v-if="absence" class="tail-absent" :data-cy="`tool-tail-absent-${item.id}`">
          {{ absence }}
        </p>
        <template v-else>
          <!-- ⛔ **A COUNT of what is gone, never a leading ellipsis** (092, and `cutNote` one surface
               over): a `…` the renderer draws cannot be told from one the command printed. -->
          <p v-if="droppedNote" class="tail-cut" :data-cy="`tool-tail-dropped-${item.id}`">
            {{ droppedNote }}
          </p>
          <pre
            ref="tailBox"
            class="tail-text"
            :data-cy="`tool-tail-text-${item.id}`"
            @scroll="followTail"
            >{{ props.tail?.text }}</pre>
        </template>
      </div>
      <!-- The provider's own sentence about how detached work ended (248), after the receipt of
           it leaving: together they are the whole record. -->
      <template v-if="item.background?.summary">
        <p class="cap">what became of it</p>
        <MarkdownWords
          class="ended"
          data-cy="tool-background-summary"
          :text="item.background.summary"
          :paths="props.paths"
        />
      </template>
      <slot name="answer">
        <template v-if="item.result">
          <p class="cap">what it answered</p>
          <template v-if="printed">
            <PrintedText
              class="text tool-body"
              :class="item.result.ok ? 'out-ok' : 'out-bad'"
              data-cy="tool-output"
              :text="answered"
              :paths="props.paths"
              @failure="(why) => (printedFailure = why)"
            />
            <PathFailure :why="printedFailure" />
          </template>
          <MarkdownWords
            v-else
            class="text tool-body"
            :class="item.result.ok ? 'out-ok' : 'out-bad'"
            data-cy="tool-output"
            :text="answered"
            :paths="props.paths"
            :documents="documents"
            @open-document="(resourceId) => emit('openDocument', resourceId)"
          />
          <!-- The door to the whole answer (462), or the sentence that says there is none. A call
               that launched a workflow opens that workflow. -->
          <div class="answer-ask">
            <button
              v-if="props.canReadAnswer"
              class="ask-one"
              type="button"
              :data-cy="`tool-answer-open-${item.id}`"
              :title="
                item.workflow
                  ? undefined
                  : 'Show everything this tool answered, not just the short form on this row.'
              "
              @click="emit('openAnswer', item.callId, item.name)"
            >
              {{ item.workflow ? 'Open the workflow' : 'Show the whole answer' }}
            </button>
            <p v-else class="answer-gone" :data-cy="`tool-answer-gone-${item.id}`">
              {{ ANSWER_NOT_HELD }}
            </p>
          </div>
        </template>
        <!-- No receipt came and none will (074): the outcome's word is all this app can say. -->
        <p v-else-if="!live" class="none" data-cy="tool-no-output">
          {{ TOOL_OUTCOME_WORD[status] }} — nothing was ever reported back
        </p>
      </slot>
    </div>
    <!-- Keep child cards outside the tool output fold so running work stays visible. -->
    <div v-if="item.subAgents?.length" class="subagents" data-cy="tool-subagents">
      <SubAgentEntry
        v-for="card in item.subAgents"
        :key="card.agentId"
        :card="card"
        :paths="props.paths"
        placement="nested"
        :can-open-transcript="props.canOpenChild"
        @open-child="(what, label) => emit('openChild', what, label)"
      />
    </div>
    <!-- The workflow this call launched (108), nested for exactly the reason the cards above are:
         a `Workflow` row with its tree inside reads as one thing that happened. It sits outside the
         fold on the same argument — a workflow running for minutes is the most important thing on
         screen while it runs, and burying it under the row's collapsed output would hide the very
         thing this task exists to surface. The tree collapses itself. -->
    <div v-if="item.workflow" class="subagents" data-cy="tool-workflow">
      <WorkflowEntry
        :run="item.workflow"
        :paths="props.paths"
        :can-open-child="props.canOpenChild"
        :can-open-output="props.canOpenOutput"
        @open-output="(taskId, workflow) => emit('openOutput', taskId, workflow)"
        @open-child="(what, label) => emit('openChild', what, label)"
      />
    </div>
  </div>
</template>

<style scoped>
.subagents {
  padding: 0 var(--space-4) var(--space-4);
}

.tool-entry {
  max-width: var(--measure-message);
  margin: 0 auto var(--space-6);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
  overflow: hidden;
}

.tool-head {
  display: grid;
  width: 100%;
  min-height: var(--control-h-touch);
  align-items: center;
  padding: var(--space-6);
  border: 0;
  background: transparent;
  color: var(--muted);
  gap: var(--space-6);
  grid-template-columns: 15px minmax(0, 1fr) auto;
  text-align: left;
}

.tool-head:hover {
  background: var(--wash-2);
}

.tool-head .icon {
  width: 14px;
  height: 14px;
  color: var(--faint);
}

.tool-summary {
  overflow: hidden;
  min-width: 0;
  font-size: var(--type-small);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-summary strong {
  margin-right: var(--space-3);
  color: var(--text-soft);
  font-weight: var(--fw-bold);
}

.tool-summary code {
  color: var(--mono-text);
  font: var(--type-caption) / 1.4 var(--font-mono);
}

.memory-badge {
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-2xs);
  background: var(--wash-2);
  color: var(--text-soft);
  font-size: var(--type-caption);
}

.tool-meta {
  display: inline-flex;
  align-items: center;
  color: var(--faint);
  font-size: var(--type-caption);
  gap: var(--space-4);
}

.status-dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  background: var(--faint);
}

.status-dot.running,
.status-dot.background {
  background: var(--accent);
  box-shadow: var(--accent-glow-weak);
}

.took.unfinished {
  color: var(--faint);
}

.status-dot.done,
.status-dot.completed {
  background: var(--success);
}

.status-dot.error,
.status-dot.failed {
  background: var(--danger);
}

.took.background {
  color: var(--faint);
}

.tool-entry.folded .tool-open {
  display: none;
}

.took.amiss {
  color: var(--waiting);
  font-weight: var(--fw-semibold);
}

.tool-open {
  padding: var(--space-5) var(--space-6);
  border-top: var(--border-width) solid var(--line);
}

.cap {
  margin: 0 0 var(--space-2);
  color: var(--faint);
  font-size: var(--type-caption);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}

.text {
  max-height: 220px;
  margin: 0 0 var(--space-5);
  padding: var(--space-4) var(--space-5);
  border-radius: var(--radius-sm);
  background: var(--code-bg);
  color: var(--code-text-dim);
  font: var(--type-caption) / 1.55 var(--font-mono);
  overflow: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.text.out-bad {
  color: var(--danger);
}

.none,
.ended {
  margin: 0 0 var(--space-5);
  color: var(--muted);
  font: var(--type-caption) / 1.5 var(--font-sans);
}

.answer-ask {
  display: flex;
  justify-content: flex-end;
}

.ask-one {
  padding: var(--space-3) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-soft);
  font-size: var(--type-caption);
}

.ask-one:hover {
  background: var(--wash-2);
}

.answer-gone {
  margin: 0 auto 0 0;
  color: var(--muted);
  font: var(--type-caption) / 1.5 var(--font-sans);
}

.tool-stop {
  display: flex;
  justify-content: flex-end;
  padding: 0 var(--space-6) var(--space-4);
}

.stop-one {
  padding: var(--space-3) var(--space-5);
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-soft);
  font-size: var(--type-caption);
}

.stop-one:hover:not(:disabled) {
  background: var(--wash-2);
}

.stop-one:disabled {
  color: var(--faint);
}

.tool-tail {
  margin: 0 0 var(--space-5);
  border-radius: var(--radius-sm);
  background: var(--code-bg);
}

.tail-text {
  max-height: 220px;
  margin: 0;
  padding: var(--space-4) var(--space-5);
  overflow: auto;
  color: var(--code-text-dim);
  font: var(--type-caption) / 1.55 var(--font-mono);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tail-absent,
.tail-cut {
  margin: 0;
  padding: var(--space-4) var(--space-5);
  color: var(--muted);
  font: var(--type-caption) / 1.5 var(--font-sans);
}

.tail-cut {
  color: var(--waiting);
  font-size: var(--type-caption);
}
</style>
