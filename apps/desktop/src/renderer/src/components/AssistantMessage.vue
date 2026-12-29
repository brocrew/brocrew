<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { clockTime } from '../../../shared/clock'
import { fullTime } from '../lib/clock'
import { shownKey, SHOWN_FILES } from '../lib/shown-files'
import FileRows from './FileRows.vue'
import MarkdownWords from './MarkdownWords.vue'
import QuestionCard from './QuestionCard.vue'
import type { UserInputResponse } from '../../../shared/runtime-ipc'
import type { QuestionCardReading } from '../lib/question-card'
import {
  answerFor,
  questionsWithChoices,
  goesAsAMessage,
  SENT_AS_A_MESSAGE,
  type AskedWithoutWaiting,
} from '../lib/asked-without-waiting'
import type { PathsHere } from '../composables/useMessagePaths'
import { useReadAloud } from '../composables/useReadAloud'
import type { AssistantItem, TranscriptItem } from '../lib/transcript'

/** Growing and settled replies share the conversation formatter. */
const props = defineProps<{
  item: AssistantItem & Pick<TranscriptItem, 'at' | 'ordinal'>
  /** Who is speaking, as the header shows it. */
  who?: string
  /** App-provided document ids for links; absent rosters draw no document controls. */
  documents?: readonly string[]
  /** Draw question choices only when the conversation can take a message. */
  canAnswer?: boolean
  /** The person has replied after this message, so its choices are spent. */
  replied?: boolean
  /** This conversation's paths. Absent: a path in the reply stays plain text. */
  paths?: PathsHere | null
}>()

const emit = defineEmits<{
  /** The pane owns document reads; forward through the transcript's existing event. */
  openDocument: [resourceId: string]
  /** Raise the chosen words; the pane owns sending and holding them while busy. */
  answer: [text: string]
}>()

const canChoose = computed(() => props.canAnswer === true && props.replied !== true)
const choices = computed(() =>
  props.item.streaming ? [] : questionsWithChoices(props.item.questions),
)
const questionsWithoutProse = computed(() =>
  !props.item.streaming && props.item.text.trim() === '' ? (props.item.questions ?? []) : [],
)
/** Block repeated presses until the transcript records the reply and disables the choices. */
const pressed = ref<string | null>(null)
// The reply was taken back while it waited: every choice is open again.
watch(
  () => props.replied === true,
  (replied) => {
    if (!replied) pressed.value = null
  },
)

function choose(question: AskedWithoutWaiting, option: string): void {
  if (pressed.value !== null) return
  const text = answerFor(choices.value, question, option)
  pressed.value = text
  emit('answer', text)
}

const displayedQuestions = computed(() =>
  questionsWithoutProse.value.length > 0
    ? questionsWithoutProse.value
    : canChoose.value
      ? choices.value
      : [],
)
const showChoices = computed(() => canChoose.value && choices.value.length > 0)

function choicesReading(question: AskedWithoutWaiting): QuestionCardReading {
  const choices = showChoices.value ? (question.options ?? []) : []
  return {
    requestId: null,
    asker: props.who ?? '',
    verb: 'asked',
    askedOf: '',
    piece: null,
    via: null,
    at: null,
    atTitle: null,
    words:
      questionsWithoutProse.value.length > 0 || displayedQuestions.value.length > 1
        ? question.title
        : null,
    wordsAreCut: false,
    wordsMissing: false,
    context: null,
    parts:
      choices.length === 0
        ? []
        : [
            {
              id: 'choice',
              header: null,
              prompt: null,
              multiSelect: false,
              typed: false,
              options: choices.map((label) => ({ label, description: null })),
            },
          ],
    state: pressed.value === null ? 'open' : 'answered',
    answeredBy: null,
    answerable: showChoices.value && pressed.value === null,
    refused: null,
    note: null,
    receipt: null,
    where: null,
  }
}

function answer(question: AskedWithoutWaiting, response: UserInputResponse): void {
  if (response.kind !== 'answer') return
  const value = response.answers.choice
  const first = Array.isArray(value) ? value[0] : value
  if (typeof first === 'string') choose(question, first)
}

/** What a press on a file shown in this answer does; absent on a surface that opens none. */
const shownHere = inject(SHOWN_FILES, null)
function openShown(key: string): void {
  const file = props.item.shown?.find((one) => shownKey(one) === key)
  if (file) void shownHere?.open({ id: key, title: file.title, opens: file.opens, path: file.path })
}

const aloud = useReadAloud(() => props.item)
const stops = computed(() => aloud.value?.now && aloud.value.now !== 'failed')

/** Distinct per message, so each choice group names the note that explains it. */
const noteId = computed(() => `asked-note-${props.item.id}`)
</script>

<template>
  <article
    class="msg assistant"
    :class="{ 'human-final': item.humanFinal }"
    :data-human-final="item.humanFinal ? 'true' : undefined"
  >
    <div class="msg-avatar">
      <svg class="icon"><use href="#i-bot" /></svg>
    </div>
    <div class="msg-column">
      <div class="msg-meta">
        <strong data-cy="assistant-author">{{ who || 'Assistant' }}</strong>
        <span v-if="item.humanFinal" class="final-label">Answer to you</span>
        <span v-if="item.streaming" class="live-tag" data-cy="streaming-tag">
          <span class="dot"></span>streaming
        </span>
        <!-- No clock while it is still being written: a time on an unfinished block reads as if
             the message had already landed. -->
        <span v-else class="time">{{ clockTime(item.at) }}</span>
        <span v-if="aloud" class="aloud">
          <span v-if="aloud.now === 'waiting'" data-cy="read-aloud-waits"
            >Waiting for an agent to finish speaking</span
          >
          <button
            type="button"
            class="bb-button"
            :class="{ sounding: aloud.now === 'playing' }"
            data-cy="read-aloud"
            :disabled="!aloud.canPress"
            @click="aloud.press()"
          >
            <svg class="icon" aria-hidden="true">
              <use :href="stops ? '#i-square' : '#i-play'" />
            </svg>
            {{ stops ? 'Stop' : 'Read aloud' }}
          </button>
        </span>
      </div>
      <div
        v-if="item.streaming || item.text !== '' || !item.shown"
        class="msg-body"
        data-cy="assistant-message"
        :data-streaming="item.streaming ? 'true' : 'false'"
        :data-at="item.streaming ? '' : clockTime(item.at)"
        :title="item.streaming ? '' : fullTime(item.at)"
      >
        <MarkdownWords
          data-cy="assistant-markdown"
          :text="item.text"
          own-words
          :streaming="item.streaming"
          :paths="props.paths"
          :documents="props.documents"
          @open-document="(resourceId) => emit('openDocument', resourceId)"
        />
        <span v-if="item.streaming" class="stream-caret" aria-hidden="true"></span>
      </div>
      <p
        v-if="aloud?.why"
        class="bb-notice bb-notice--waiting"
        role="alert"
        data-cy="read-aloud-why"
      >
        {{ aloud.why }}
      </p>
      <FileRows
        v-if="item.shown"
        collection="answer"
        :files="item.shown"
        :can-open="shownHere?.canOpen ?? false"
        :beside="shownHere?.beside"
        :can-reveal="shownHere?.canReveal ?? false"
        :failures="shownHere?.failures"
        :opening="shownHere?.opening"
        @open-document="openShown"
        @reveal-document="(document) => void shownHere?.reveal(document)"
      />
      <div
        v-if="displayedQuestions.length > 0"
        class="asked"
        :data-cy="showChoices ? 'asked-without-waiting' : undefined"
      >
        <p v-if="showChoices" :id="noteId" class="asked-note" data-cy="asked-note">
          {{ SENT_AS_A_MESSAGE }}
        </p>
        <QuestionCard
          v-for="(question, index) in displayedQuestions"
          :key="index"
          :reading="choicesReading(question)"
          :aria-label="question.title"
          :aria-describedby="showChoices ? noteId : undefined"
          role="group"
          compact
          choices-only
          @answer="(response) => answer(question, response)"
        />
        <p v-if="pressed !== null" class="asked-sent" data-cy="asked-pressed" aria-live="polite">
          {{ goesAsAMessage(pressed) }}
        </p>
      </div>
    </div>
  </article>
</template>

<style scoped src="./message-presentation.css"></style>

<style scoped>
.msg-body :deep(.open-the-document) {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.msg-body :deep(.open-the-document:hover),
.msg-body :deep(.open-the-document:focus-visible) {
  color: var(--accent-text-soft);
}

.aloud {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  gap: var(--space-4);
}
.aloud .sounding {
  background: var(--accent-solid-bg);
  color: var(--accent-ink);
}

.asked {
  margin-top: var(--space-5);
}
.asked-note,
.asked-sent {
  color: var(--muted);
  font-size: var(--type-caption);
}
.live-tag {
  display: inline-flex;
  align-items: center;
  color: var(--accent-text-soft);
  font-size: var(--type-caption);
  font-weight: var(--fw-bold);
  gap: var(--space-2);
  letter-spacing: var(--tracking-label);
  text-transform: uppercase;
}

.live-tag .dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  animation: bb-activity-pulse 1.4s ease-in-out infinite;
  background: var(--accent);
  box-shadow: var(--accent-glow);
}

.msg-body {
  padding-top: 0;
  color: var(--text-soft);
  font-size: var(--type-reading);
  line-height: var(--leading-reading);
  overflow-wrap: anywhere;
}

.human-final .msg-column {
  background: var(--accent-2-mix-7);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
}

.final-label {
  color: var(--text);
  font-size: var(--type-small);
}

/* Preserve streamed newlines without adding whitespace to rendered Markdown. */
.msg-body[data-streaming='true'] {
  white-space: pre-wrap;
}

.stream-caret {
  display: inline-block;
  width: 2px;
  height: 1.05em;
  margin-left: 1px;
  animation: blink 1s steps(1) infinite;
  background: var(--accent);
  vertical-align: -2px;
}

@keyframes blink {
  50% {
    opacity: 0;
  }
}
</style>
