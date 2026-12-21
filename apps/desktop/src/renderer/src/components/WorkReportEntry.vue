<script setup lang="ts">
import ModelGotSwitch from './ModelGotSwitch.vue'
import { computed } from 'vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import type { TranscriptItem, WorkReportItem } from '../lib/transcript'
import { WORK_REPORT_MARK, workReading, workSummary } from '../lib/work-report'
import { theResourcesAReportNames, openTheDocumentSaid } from '../lib/the-document-a-report-names'
import { workIsWith } from '../lib/where-the-work-is'
import WorkFacts from './WorkFacts.vue'
import OutsideCard from './OutsideCard.vue'
import MarkdownWords from './MarkdownWords.vue'
import { fromOutside, inACard, THIS_CONVERSATION } from '../lib/from-outside'
import { relayedSender } from '../lib/relayed-turn'
import { namedBy, type FilesOnScreen } from '../lib/files-kept'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import FileRows from './FileRows.vue'

/** Its own component, not UserMessage, so a worker's report is never drawn as "You". */
const props = defineProps<{
  item: WorkReportItem & Pick<TranscriptItem, 'at' | 'ordinal'>
  /** Conversations this window is running. Absent or null: no press to open the conversation. */
  held?: ReadonlySet<string> | null
  /** Whether this surface can fetch a kept file. Absent means no, so no file press. */
  canOpenDocument?: boolean
  /** The roster, so a reply's sender shows the name a person gave it. */
  identities?: readonly AgentIdentity[] | null
  /** The recipient's name, or null for THIS_CONVERSATION. */
  ownAgent: string | null
  /** Files this conversation's tree has read; a handed-back file found here is drawn as a row. */
  kept?: FilesOnScreen | null
}>()

const emit = defineEmits<{
  /** Emitted, not performed: the containing screen does the opening. */
  openConversation: [sessionId: string]
  openDocument: [resourceId: string]
}>()

const reading = computed(() => workReading(props.item.report))

const outside = computed(() => fromOutside(props.item))
const carded = computed(() => inACard(props.item))
const sender = computed(() => relayedSender(outside.value?.sender, props.identities ?? null))

const where = computed(() => workIsWith(props.item.report, props.held ?? null))

const resources = computed(() =>
  theResourcesAReportNames(props.item.report, props.canOpenDocument ?? false),
)

/** Asked with true so a read file still draws as a row where this surface cannot open it. */
const handedBack = computed(() =>
  namedBy(theResourcesAReportNames(props.item.report, true), props.kept ?? null),
)
const presses = computed(() =>
  resources.value.filter((resource) => handedBack.value.unread.includes(resource)),
)

const exchange = computed(() => {
  // The head already names the piece, so a report's own leading "<label> · " is not said twice on
  // the line; the opened body keeps it.
  const lead = `${props.item.report.label} · `
  const words = props.item.text.startsWith(lead)
    ? props.item.text.slice(lead.length)
    : props.item.text
  const shared = {
    text: words,
    at: props.item.at,
    where: where.value,
    outcome: reading.value.outcome,
    state: workSummary(reading.value),
    attention: reading.value.mark,
  }
  return outside.value
    ? {
        ...shared,
        from: sender.value,
        to: props.ownAgent ?? THIS_CONVERSATION,
        kind: 'reply',
        label: props.item.report.label,
      }
    : { ...shared, heading: `${reading.value.heading} · ${WORK_REPORT_MARK}` }
})
</script>

<template>
  <!-- 🔴 **658 · the card and the shift are `from-outside.ts`' answers**, asked here rather than
       assumed: `inACard` says a report is carded (every one is — a report is about a piece), and
       `fromOutside` says whether it came from another conversation. -->
  <component
    :is="carded ? OutsideCard : 'div'"
    v-bind="carded ? { shifted: outside !== null } : {}"
    :exchange="carded ? exchange : undefined"
    @open-conversation="(id: string) => emit('openConversation', id)"
    class="work"
    data-cy="work-report"
    :data-state="props.item.report.state"
  >
    <!-- The recipient is already in the card's heading. -->
    <div v-if="outside" class="from-line">
      <strong class="from" data-cy="work-report-from"
        ><span data-cy="work-report-sender">{{ sender }}</span></strong
      >
    </div>
    <div class="msg-column">
      <div class="msg-meta">
        <!-- Never "You". The whole entry exists because this was "You" and should not have been. -->
        <strong data-cy="work-report-heading">{{ reading.heading }}</strong>
        <!-- ⛔ **The author AND the subject, in the meta row, said once** (406, from the
             photograph). ⚠️ This used to be *"work you gave out"* with a `.why` paragraph under
             the body naming BroBot — and with three reports on one screen that paragraph was three
             identical grey sentences competing with the words they explain. ⚑ `ContinuationEntry`
             can afford its own `.why` because a go-ahead happens once; reports arrive in runs. -->
        <span class="about" data-cy="work-report-about">{{ WORK_REPORT_MARK }}</span>
        <!-- 🔴 **506 · the row names a conversation, so it can take you there.** ⛔ In the META row
             and NOT on the facts line: `WorkFacts` carries *"No control, no count, no live region"*
             as its own ruling and is shared with the queued twin. ⚠️ And not a second prose line
             under the body either — `406`'s photograph settled that, and the words here are the
             gesture rather than a restatement of the sentence. -->
        <button
          v-if="where"
          class="press"
          type="button"
          data-cy="work-report-where"
          :data-held="String(where.held)"
          @click="emit('openConversation', where.conversation)"
        >
          {{ where.action }}
        </button>
        <!-- 🔴 **510 · the row names the files kept with the reply, so it can open them.** ⛔ The
             META row again, for `506`'s reason and `WorkFacts`' own: that line carries *"No
             control, no count, no live region"* and is shared with the queued twin. ⚠️ **And not a
             second prose line under the body** — `406`'s photograph settled that, and the ids are
             already IN the body, in a sentence addressed to an agent. ⚑ One press per file the
             report carries, and none on a report that carries none. -->
        <button
          v-for="(resource, index) in presses"
          :key="resource"
          class="press"
          type="button"
          data-cy="work-report-document"
          :data-document="resource"
          @click="emit('openDocument', resource)"
        >
          {{ openTheDocumentSaid(index, presses.length) }}
        </button>
        <!-- In the META row, never inside the body — 001's rule: the message's `textContent` has to
             be exactly what went to the provider. -->
        <span class="time">{{ clockTime(item.at) }}</span>
      </div>
      <!-- ⛔ **The facts line, and it is the whole of "at a glance"** — see `WorkFacts.vue`. Its
           own component because the QUEUED row carries the same line, and a fact that appears only
           once the parent's turn ends is invisible in the window a person is watching. -->
      <WorkFacts :reading="reading" />
      <div
        class="msg-body"
        data-cy="work-report-message"
        :data-at="clockTime(item.at)"
        :title="fullTime(item.at)"
      >
        <MarkdownWords :text="item.text" />
      </div>
      <FileRows
        :files="handedBack.rows"
        :can-open="props.canOpenDocument ?? false"
        @open-document="(resourceId) => emit('openDocument', resourceId)"
      />
      <ModelGotSwitch
        :words="item.text"
        :sent="item.sent"
        :together="item.sentWithOthers === true"
        :ordinal="item.ordinal"
      />
    </div>
  </component>
</template>

<style scoped src="./transcript-entry-presentation.css"></style>

<style scoped>
/* ⛔ **658 · no `.msg` grid and no avatar** — the frame is `OutsideCard`'s. It used to be
   `ContinuationEntry`'s, *"deliberately"*, and that shared frame is what drew a child's reply at a
   participant's weight. */
.msg-column {
  min-width: 0;
}

.from-line {
  padding-bottom: var(--space-2);
}

/* ⚑ Discreet, and the same weight as a relayed card's heading. */
.from {
  color: var(--muted);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
}

.msg-meta {
  height: 22px;
}

.msg-meta strong {
  color: var(--text-soft);
  font-size: var(--type-small);
  font-weight: var(--fw-bold);
}

.work:hover .time {
  opacity: 1;
}
</style>
