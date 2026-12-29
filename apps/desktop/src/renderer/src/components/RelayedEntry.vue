<script setup lang="ts">
import { computed, ref } from 'vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { pieceSays, RELAYED_MARK, relayedSender } from '../lib/relayed-turn'
import { fromOutside, THIS_CONVERSATION } from '../lib/from-outside'
import { MESSAGE_KIND_WORD } from '../lib/outgoing-card'
import { jsonInWords, WORDS_VIEWS } from '../lib/words-with-json'
import OutsideCard from './OutsideCard.vue'
import MarkdownWords from './MarkdownWords.vue'
import { workIsWith } from '../lib/where-the-work-is'
import SegmentedControl from './SegmentedControl.vue'
import ReadableWords from './ReadableWords.vue'
import type { AgentIdentity } from '../../../shared/runtime-ipc'
import type { RelayedItem, TranscriptItem } from '../lib/transcript'
import type { FilesOnScreen } from '../lib/files-kept'
import type { PathsHere } from '../composables/useMessagePaths'
import { wordsAndTheirFiles } from '../lib/words-and-their-files'
import type { WorkEdge } from '../../../shared/who-called-whom'
import FileRows from './FileRows.vue'
import ModelGotSwitch from './ModelGotSwitch.vue'

/**
 * Words another conversation sent, shown as theirs, never as the person's own.
 */
const props = defineProps<{
  withinAnswer?: boolean
  item: RelayedItem & Pick<TranscriptItem, 'at' | 'ordinal'>
  /** Null while the roster read is pending or failed. */
  identities?: readonly AgentIdentity[] | null
  /**
   * The pane's ownAgent, the same value its `who` heading derives from, so both name the agent
   * alike.
   */
  ownAgent: string | null
  /** Files kept on this tree's pieces. */
  kept?: FilesOnScreen | null
  canOpenDocument?: boolean
  paths?: PathsHere | null
  takenIn?: readonly WorkEdge[] | null
  held?: ReadonlySet<string> | null
}>()

const emit = defineEmits<{
  openDocument: [resourceId: string]
  openConversation: [sessionId: string]
}>()

const sender = computed(() =>
  relayedSender(props.item.relayedFromProfile, props.identities ?? null),
)
const outside = computed(() => fromOutside(props.item))
const recipient = computed(() => props.ownAgent ?? THIS_CONVERSATION)
const opened = computed(() => pieceSays(props.item.opened))

const inputs = computed(() => {
  const label = props.item.opened?.label
  if (label === undefined) return []
  // So a brief lists the inputs kept by then, not ones added to the piece later.
  const edge = props.takenIn?.find((one) => one.label === label)
  const until = edge === undefined ? undefined : Math.max(edge.givenAt, props.item.at ?? 0)
  return props.kept?.inputsOn(label, until) ?? []
})

const said = computed(() => wordsAndTheirFiles(props.item.text, props.kept ?? null, inputs.value))
const jsonParts = computed(() => jsonInWords(said.value.text))
const view = ref<'readable' | 'raw'>('readable')
</script>

<template>
  <component
    :is="withinAnswer ? 'div' : OutsideCard"
    class="relayed"
    :shifted="outside !== null"
    data-cy="relayed"
    :exchange="
      withinAnswer
        ? undefined
        : {
            from: sender,
            to: recipient,
            kind: item.opened ? 'work' : item.says ? MESSAGE_KIND_WORD[item.says] : 'message',
            label: item.opened?.label,
            text: said.text,
            hidePreviewWhenExpanded: opened !== null,
            at: item.at,
            where: workIsWith({ owner: item.relayedFrom }, props.held ?? null),
          }
    "
    @open-conversation="(id: string) => emit('openConversation', id)"
  >
    <div class="msg-meta">
      <!-- The recipient is already in the card's heading. -->
      <strong class="heading" data-cy="relayed-heading"
        ><span data-cy="relayed-sender">{{ sender }}</span></strong
      >
      <!-- 🔴 **678 · the words arrived as WORK** — the piece they give, or give a new brief, in the
           position and the ink the outgoing reply card draws its piece in, so both ends of an
           exchange read alike. -->
      <strong v-if="opened !== null" class="task" data-cy="relayed-task">{{ opened }}</strong>
      <!-- 🔴 **688 · what the SENDER said these words are** (`687` H1) — the word the sender's own
           card draws in its mark position, so both ends of one exchange read alike. ⛔ Nothing when
           it is not recorded: never *question* by default. -->
      <span v-if="item.says" class="about" data-cy="relayed-says">{{
        MESSAGE_KIND_WORD[item.says]
      }}</span>
      <span class="about" data-cy="relayed-mark">{{ RELAYED_MARK }}</span>
      <!-- In the META row, never inside the body — 001's rule: the message's `textContent` has to
           be exactly what went to the provider, which is what a copy, a search or an assertion
           gets. Putting the clock in the body once turned "PINGPONG" into "PINGPONG00:55". -->
      <SegmentedControl
        v-if="jsonParts"
        v-model="view"
        :options="WORDS_VIEWS"
        size="meta"
        class="views"
        aria-label="How the words are shown"
        data-cy="words-views"
      />
      <span class="time" :class="{ beside: jsonParts }">{{ clockTime(item.at) }}</span>
    </div>
    <ReadableWords
      v-if="jsonParts && view === 'readable'"
      class="msg-body"
      data-cy="relayed-readable"
      :parts="jsonParts"
      :title="fullTime(item.at)"
    />
    <div
      v-else
      class="msg-body"
      data-cy="relayed-message"
      :data-at="clockTime(item.at)"
      :title="fullTime(item.at)"
    >
      <MarkdownWords v-if="view === 'readable'" :text="said.text" />
      <template v-else>{{ said.text }}</template>
    </div>
    <FileRows
      :files="said.files"
      :can-open="props.canOpenDocument ?? false"
      :paths="props.paths"
      @open-document="(resourceId) => emit('openDocument', resourceId)"
    />
    <ModelGotSwitch
      :words="item.text"
      :sent="item.sent"
      :together="item.sentWithOthers === true"
      :ordinal="item.ordinal"
    />
  </component>
</template>

<style scoped src="./transcript-entry-presentation.css"></style>

<style scoped>
/* ⛔ **658 · no `.msg` grid and no avatar any more** — the frame is `OutsideCard`'s, a card shifted
   right, because the person's frame is what made another agent look like a participant. */
.msg-meta {
  min-height: 20px;
}

/* ⚑ The views ride the meta row's right edge, just before the clock. */
.views {
  margin-left: auto;
}

.relayed:hover .time {
  opacity: 1;
}
</style>
