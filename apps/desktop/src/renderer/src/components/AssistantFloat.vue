<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import type { PermissionDecision, UserInputResponse } from '../../../shared/runtime-ipc'
import { appendDictation } from '../../../shared/voice'
import type { AssistantConversation } from '../composables/useAssistantConversation'
import { useDraggedPlace } from '../composables/useDraggedPlace'
import { useEscapeClosesFirst } from '../composables/useEscapeClosesFirst'
import { useHoldToSpeak } from '../composables/useHoldToSpeak'
import { isReadingAloud } from '../composables/useReadAloud'
import { useClientMessagePaths } from '../composables/useMessagePaths'
import { requestDraft } from '../lib/session-record'
import { chordHeld, chordSaid, platformHere } from '../lib/this-computer'
import AssistantMessage from './AssistantMessage.vue'
import { leaveEverySheet } from './OverlayHost.vue'
import PermissionCard from './PermissionCard.vue'
import PromptComposer from './PromptComposer.vue'
import QuestionCard from './QuestionCard.vue'

/**
 * The person's assistant over every page: a button to press for the window above it, or to hold and
 * speak. It reads nothing in what is said; every sentence goes to the assistant's conversation. A
 * glow is always a voice, red is the open microphone, and grey is work, or a hold that letting go
 * would cancel.
 */
const props = defineProps<{ assistant: AssistantConversation; who: string }>()
const emit = defineEmits<{
  decide: [requestId: string, decision: PermissionDecision, cardOrdinal?: number]
  respond: [requestId: string, response: UserInputResponse, cardOrdinal?: number]
  openDocument: [resourceId: string]
  openConversation: []
  openProviders: []
}>()

const isOpen = ref(false)
const root = ref<HTMLElement | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const popup = ref<HTMLElement | null>(null)
const above = ref<HTMLElement | null>(null)
const box = ref<InstanceType<typeof PromptComposer> | null>(null)
function room(): { top: number; gap: number } {
  const style = getComputedStyle(root.value!)
  const length = (name: string): number => parseFloat(style.getPropertyValue(name)) || 0
  return { top: length('--titlebar-h'), gap: length('--space-9') }
}
const { place, grip, letBe, isMoving, endsADrag } = useDraggedPlace(
  root,
  'brobot2.assistantPlace',
  room,
)

const hearing = computed(() => box.value?.hearing ?? null)
/** It records already, and doesn't say so: the press can still become a click or a drag. */
const isEarly = ref(false)
/** When the button was let go, for the words being written down now. */
let letGoAt: number | undefined
const { isHeld, isAway, press, release, endsAHold } = useHoldToSpeak({
  // The first word is often said with the press. While something is read aloud, a recording would
  // have to end that first, and only a hold may.
  press() {
    if (!hearing.value?.ready || hearing.value.active || isReadingAloud.value) return
    isEarly.value = true
    void box.value?.dictateEarly(() => isEarly.value || isHeld.value)
  },
  noHold() {
    if (isEarly.value) box.value?.cancelEarly()
    isEarly.value = false
  },
  begin() {
    isEarly.value = false
    letBe()
    // The keyboard stays where it is: the person may be in the middle of a sentence there.
    isOpen.value = true
    void props.assistant.getReady()
    if (hearing.value?.ready && !hearing.value.active) void box.value?.dictate()
  },
  end() {
    letGoAt = performance.now()
    // Let go before it listened: nothing was said yet.
    if (hearing.value?.phase === 'listening') box.value?.stopDictating()
    else shutMicrophone()
  },
  drop: shutMicrophone,
})
const phase = computed(() => (isEarly.value ? 'idle' : (hearing.value?.phase ?? 'idle')))
const paths = useClientMessagePaths(() => props.assistant.sessionId.value)
const {
  draft,
  handing,
  isHearing: isSpokenTo,
  record,
  said,
  doing: itsWork,
  answer,
  passedOn,
  cards,
  trouble,
  waitsForResume,
  hasStopped,
  isNew,
  needsProvider,
  documents,
} = props.assistant

type Look = 'rest' | 'opening' | 'listening' | 'cancelling' | 'writing' | 'working'
const LOOK = { permission: 'opening', listening: 'listening', transcribing: 'writing' } as const
const look = computed<Look>(() => {
  const now = phase.value
  if (isAway.value && (now === 'permission' || now === 'listening')) return 'cancelling'
  if (now === 'permission' || now === 'listening' || now === 'transcribing') return LOOK[now]
  return itsWork.value === null ? 'rest' : 'working'
})
const isHearing = computed(() => look.value !== 'rest' && look.value !== 'working')

const DOING = {
  opening: 'Opening the microphone…',
  listening: 'Listening…',
  cancelling: 'Let go to cancel.',
  writing: 'Writing it down…',
} as const
const doing = computed(() => {
  if (look.value === 'rest') {
    const ends = [
      waitsForResume.value && 'Everyone is paused. Resume at the top.',
      hasStopped.value && 'Stopped.',
      hearing.value?.nothing && 'I heard nothing.',
    ]
    return ends.filter(Boolean).join(' ') || null
  }
  return look.value === 'working' ? itsWork.value : DOING[look.value]
})
/** What the person says now, or said last. */
const heard = computed(() => (isHearing.value ? hearing.value!.heard : (said.value ?? '')))
/** While the person speaks, the answer to what they said before makes room. */
const shown = computed(() => (isHearing.value ? null : answer.value))
/** An open card needs the room more. */
const went = computed(() => (isHearing.value || cards.value.length > 0 ? [] : passedOn.value))
const isBare = computed(
  () =>
    heard.value === '' &&
    doing.value === null &&
    shown.value === null &&
    went.value.length === 0 &&
    cards.value.length === 0 &&
    trouble.value === null,
)

/** A room is never quite silent; a voice begins here. */
const A_VOICE = 0.4
/** The outer glow ends short of the window's edge and of the popup. */
const glow = computed(() => {
  const voice = Math.min(1, Math.max(0, ((hearing.value?.level ?? 0) - A_VOICE) / 0.4))
  return { '--inner': 1.09 + voice * 0.42, '--outer': 1.09 + voice * 0.51 }
})

/** Where the keyboard was on the page before it came into the window. */
let cameFrom: HTMLElement | null = null
function keyboardComes({ relatedTarget }: FocusEvent): void {
  // Coming back from another program it comes from nowhere, and the place on the page still counts.
  if (relatedTarget && !popup.value?.contains(relatedTarget as Node))
    cameFrom = relatedTarget as HTMLElement
}

async function openUp(): Promise<void> {
  isOpen.value = true
  void props.assistant.getReady()
  await nextTick()
  box.value?.focus()
}

/** Shuts the microphone and forgets what it heard. What is being written down already was said to the end. */
function shutMicrophone(): void {
  if (look.value !== 'writing') box.value?.dropDictation()
}

async function close(byMouse: boolean): Promise<void> {
  const hadKeyboard = popup.value?.contains(document.activeElement)
  shutMicrophone()
  isOpen.value = false
  await nextTick()
  if (!hadKeyboard) return
  const back = cameFrom
  cameFrom = null
  if (back?.isConnected && back.checkVisibility()) back.focus()
  // A hand at the mouse needs no ring around the button.
  else if (!byMouse) button.value?.focus()
}
useEscapeClosesFirst(isOpen, popup, () => void close(false))

/** It comes out of its button, wherever that stands. */
function fromItsButton(): void {
  const [from, to] = [button.value!.getBoundingClientRect(), popup.value!]
  const [x, y] = [from.left + from.width / 2, from.top + from.height / 2]
  to.style.transformOrigin = `${x - to.offsetLeft}px ${y - to.offsetTop}px`
}

watch(isMoving, (moving) => moving && release())
/** The microphone in the window is held the same way; a short press there starts and stops. */
const isMicrophone = (event: MouseEvent): boolean =>
  (event.target as Element).closest('[data-cy="voice-mic"]') !== null
function pressIn(event: PointerEvent): void {
  if (!isHearing.value && isMicrophone(event)) press(event)
}
function keepKeyboard(event: MouseEvent): void {
  if (isMicrophone(event)) event.preventDefault()
}
function clickIn(event: MouseEvent): void {
  if (!endsAHold(event)) return
  event.stopPropagation()
  event.preventDefault()
}
// Whoever speaks to it is heard now, not after what it was doing.
watch(isHearing, (now) => {
  if (!now) return
  letGoAt = undefined
  void props.assistant.stop()
})

// It stays with whom the person speaks to until that is written down.
watch(
  () => hearing.value?.active ?? false,
  (active) => (isSpokenTo.value = active),
  { flush: 'sync' },
)

// The window can stand open longer than a program waits for words.
watch(draft, (_, before) => before === '' && void props.assistant.getReady())

/** Send goes away with the words, so the keyboard returns to the field. */
function sendTyped(words: string): Promise<void> {
  box.value?.focus()
  return props.assistant.send(words)
}
/** What the box held after the last sentence, if every word of it was spoken. */
let spokenOnly = ''
/**
 * Spoken words go by themselves, with spoken ones that still stand in the box. Beside anything
 * typed, or while a card waits, they stay there.
 */
function spoken(words: string): void {
  const all = draft.value.trim()
  if (all !== words && all !== appendDictation(spokenOnly, words)) return
  spokenOnly = all
  if (cards.value.length === 0) void props.assistant.send(all, letGoAt)
}
/** Whoever begins to type has stopped speaking, and sends what is in the box themselves. */
function typed(event: Event): void {
  if (!(event.target as Element).matches('[data-cy="prompt-input"]')) return
  spokenOnly = ''
  if (isHearing.value) shutMicrophone()
}
// The first card begins at its top: as it comes, as the window opens, and as the one before it
// goes, unless the person has read on into it already.
watch(
  () => (isOpen.value ? cards.value.map(({ id }) => id) : []),
  async ([first], before) => {
    if (first === undefined || first === before[0]) return
    const cardAt = (at: number) =>
      above.value?.querySelectorAll<HTMLElement>('[data-request-id]')[at]
    const next = cardAt(before.indexOf(first))
    if (next && next.offsetTop < above.value!.scrollTop) return
    await nextTick()
    const card = cardAt(0)
    if (card) above.value!.scrollTop = card.offsetTop - 8
  },
)
/** The pressed button goes away with its card, so the keyboard returns to the field. */
function answered(tell: () => void): void {
  tell()
  box.value?.focus()
}
/** What the answer leads to opens on the page, so nothing may stand in front of that. */
function pressedInAnswer(event: MouseEvent): void {
  if ((event.target as Element).closest('a, button')) void leaveEverySheet()
}

function onKey(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== 'j' || event.shiftKey || event.altKey) return
  if (!chordHeld(event, platformHere())) return
  event.preventDefault()
  void openUp()
}
/** The room the page leaves at its end, while the button stands over it. */
const ROOM = '--assistant-room'
onMounted(() => {
  window.addEventListener('keydown', onKey)
  watchEffect(() => document.documentElement.style.setProperty(ROOM, place.value ? '0px' : '56px'))
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.documentElement.style.removeProperty(ROOM)
})
const chord = chordSaid(platformHere(), 'J')
</script>

<template>
  <div ref="root" class="stand" :class="[look, { 'by-hand': place }]" :style="place ?? {}">
    <span class="glow outer" :style="glow" aria-hidden="true"></span>
    <span class="glow inner" :style="glow" aria-hidden="true"></span>
    <button
      ref="button"
      type="button"
      class="round-button"
      aria-label="Assistant"
      :aria-expanded="isOpen"
      :title="`Hold to speak, press to open (${chord})`"
      data-cy="assistant-button"
      :data-look="look"
      v-bind="grip"
      @pointerdown="press"
      @mousedown.prevent
      @click="
        endsADrag($event) || endsAHold($event) || (isOpen ? close($event.detail > 0) : openUp())
      "
    >
      <svg class="sign" viewBox="-28 -28 56 56" aria-hidden="true">
        <rect x="-3.6" y="-12.5" width="7.2" height="14.5" rx="3.6" />
        <path d="M7.9-.5A8 8 0 0 1-7.9-.5M0 6.7V11M-4.5 11.3h9" />
      </svg>
    </button>
  </div>
  <Transition name="out-of-it" @before-enter="nextTick(fromItsButton)">
    <section
      v-show="isOpen"
      ref="popup"
      class="popup"
      :class="[look, { bare: isBare && !isNew }]"
      aria-label="Assistant"
      data-cy="assistant"
      data-chat-theme="light"
      @focusin="keyboardComes"
      @pointerdown="pressIn"
      @mousedown="keepKeyboard"
      @click.capture="clickIn"
      @input="typed"
    >
      <div ref="above" class="above">
        <button
          type="button"
          class="close"
          aria-label="Close"
          title="Close (Esc)"
          data-cy="assistant-close"
          @click="close($event.detail > 0)"
        >
          <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
        </button>
        <button
          v-if="!isNew"
          type="button"
          class="close whole"
          aria-label="Open the conversation"
          title="Open the conversation"
          data-cy="assistant-whole"
          @click="emit('openConversation')"
        >
          <svg class="icon" aria-hidden="true"><use href="#i-chat" /></svg>
        </button>
        <p v-if="needsProvider" class="doing" data-cy="assistant-needs-provider">
          Set up a provider to use your assistant.
          <button type="button" class="bb-button" @click="emit('openProviders')">
            Set up a provider
          </button>
        </p>
        <p v-else-if="isNew && isBare" class="doing" data-cy="assistant-first">
          Hold the button and speak, or type.
        </p>
        <p
          v-if="heard"
          class="heard"
          :class="{ now: look === 'listening' }"
          data-cy="assistant-heard"
        >
          “{{ heard }}{{ look === 'listening' || look === 'cancelling' ? '' : '”' }}
        </p>
        <p class="doing" role="status" data-cy="assistant-doing">{{ doing }}</p>
        <div
          v-if="shown || went.length > 0"
          class="answer"
          data-cy="assistant-answer"
          @click.capture="pressedInAnswer"
        >
          <AssistantMessage
            v-if="shown"
            :item="shown"
            :who="who"
            :documents="documents"
            :paths="paths"
            @open-document="(id) => emit('openDocument', id)"
          />
          <p v-for="(one, at) in went" :key="at" class="went" data-cy="assistant-went">
            To {{ one.to }}: “{{ one.words }}”
          </p>
        </div>
        <p v-if="trouble" class="trouble" role="alert" data-cy="assistant-trouble">
          {{ trouble }}
          <button
            v-if="assistant.sessionId.value !== null"
            type="button"
            class="bb-link"
            @click="emit('openConversation')"
          >
            Open the conversation
          </button>
        </p>
        <template v-for="card in cards" :key="card.id">
          <PermissionCard
            v-if="card.kind === 'permission'"
            :item="card"
            :draft="requestDraft(record!, card.request.id)"
            :own-agent="who"
            :provider="record?.meta?.provider ?? null"
            :paths="paths"
            @decide="
              (id, decision) =>
                answered(() => {
                  assistant.decided(card, decision)
                  emit('decide', id, decision, card.ordinal)
                })
            "
          />
          <QuestionCard
            v-else
            compact
            :item="card"
            :draft="requestDraft(record!, card.request.id)"
            :own-agent="who"
            :paths="paths"
            @respond="(id, response) => answered(() => emit('respond', id, response, card.ordinal))"
          />
        </template>
      </div>
      <PromptComposer
        ref="box"
        v-model:draft="draft"
        :handing="handing"
        :state="cards.length > 0 ? 'frozen' : 'idle'"
        :placeholder="hearing?.ready ? 'Hold and speak, or type' : 'Type here'"
        aside
        hears-along
        :submit="sendTyped"
        @dictated="spoken"
        @interrupt="answered(() => void assistant.stopTurn())"
      />
    </section>
  </Transition>
</template>

<style scoped>
/* Colours by name, so that the button fades from one to the next. */
@property --high {
  syntax: '<color>';
  inherits: true;
  initial-value: transparent;
}

@property --low {
  syntax: '<color>';
  inherits: true;
  initial-value: transparent;
}

.stand {
  position: relative;
  /* Its glow lies over the window that comes out of it. */
  z-index: 1;
  width: 56px;
  height: 56px;
  flex: none;
  align-self: flex-end;
  anchor-name: --assistant;
  pointer-events: auto;
  transition:
    --high 0.2s ease-out,
    --low 0.2s ease-out;
  --high: var(--assistant-rest-high);
  --low: var(--assistant-rest);
}

.stand.listening {
  --high: var(--assistant-live-high);
  --low: var(--assistant-live);
}

.stand:is(.opening, .cancelling, .writing, .working) {
  --high: var(--assistant-busy-high);
  --low: var(--assistant-busy);
}

/* A share of the room left, across and down: whole in the window, whatever its size. */
.stand.by-hand {
  position: fixed;
  top: calc(
    var(--titlebar-h) + var(--space-9) + var(--down) *
      (100vh - var(--titlebar-h) - 56px - 2 * var(--space-9))
  );
  left: calc(var(--space-9) + var(--across) * (100vw - 56px - 2 * var(--space-9)));
}

.round-button {
  position: absolute;
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: linear-gradient(165deg, var(--high), var(--low));
  box-shadow: var(--assistant-button-shadow);
  color: var(--assistant-sign);
  cursor: pointer;
  inset: 0;
  touch-action: none;
  transition: transform 0.1s ease-out;
}

.round-button:active {
  transform: scale(0.94);
}

/* Placed on the window, so that the scrolling column the button stands in doesn't cut it off. */
.glow {
  position: fixed;
  top: anchor(top);
  left: anchor(left);
  width: 56px;
  height: 56px;
  border-radius: var(--radius-pill);
  background: var(--assistant-live);
  position-anchor: --assistant;
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.1s linear,
    opacity 0.2s ease-out;
}

.listening .glow.inner {
  opacity: 0.42;
  transform: scale(var(--inner));
}

/* It follows the inner one. */
.glow.outer {
  transition-duration: 0.3s, 0.2s;
}

.listening .glow.outer {
  opacity: 0.22;
  transform: scale(var(--outer));
}

.sign {
  width: 56px;
  height: 56px;
  fill: none;
  stroke: currentcolor;
  stroke-linecap: round;
  stroke-width: 2.3;
}

.sign rect {
  fill: currentcolor;
  stroke: none;
}

.stand:is(.writing, .working) .sign {
  animation: fade 1.25s ease-in-out infinite;
}

@keyframes fade {
  50% {
    opacity: 0.24;
  }
}

.popup {
  position: fixed;
  display: flex;
  /* Never less for want of room on one side of the button: it opens to the other. */
  width: min(380px, 100vw - 2 * var(--space-9));
  /*
   * Clear of its button and of the title bar. Never less than the larger side of the button always
   * has: where its button moves and leaves less, it doesn't fit there and changes sides.
   */
  max-height: calc(max(100%, 50vh - 28px) - 2 * var(--space-9) - var(--titlebar-h));
  box-sizing: border-box;
  flex-direction: column;
  flex-shrink: 0;
  padding: 16px 18px 14px;
  border: var(--border-width) solid var(--line-strong);
  border-radius: var(--radius-lg);
  margin-block: var(--space-9);
  background: var(--assistant-window);
  box-shadow: var(--assistant-window-shadow);
  color: var(--text);
  inset: auto;
  overflow-y: auto;
  pointer-events: auto;
  position-anchor: --assistant;
  position-area: block-start span-inline-start;
  position-try-fallbacks:
    flip-block,
    flip-inline,
    flip-block flip-inline;
  position-try-order: most-height;
}

/* It reaches to the window's edges, so that nothing is cut off before them. */
.above {
  position: relative;
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding: 16px 18px 0;
  margin: -16px -18px 0;
  overflow-y: auto;
}

/* Beside the message box alone there is nothing to scroll, only the button to close it. */
.popup.bare .above {
  position: static;
}

.out-of-it-enter-active,
.out-of-it-leave-active {
  transition:
    transform 0.16s cubic-bezier(0.2, 0.9, 0.3, 1),
    opacity 0.08s linear;
}

.out-of-it-enter-from,
.out-of-it-leave-to {
  opacity: 0;
  transform: scale(0.55);
}

.close {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--muted);
  cursor: pointer;
  place-items: center;
}

.whole {
  right: 42px;
}

.close:hover {
  background: var(--wash-3);
}

.close .icon {
  width: 18px;
  height: 18px;
}

.heard,
.doing,
.trouble {
  margin: 0;
  font-size: var(--type-reading);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.heard {
  padding-right: 72px;
  color: var(--muted);
}

.heard.now {
  color: var(--text);
}

.doing {
  padding-right: 40px;
  font-weight: var(--fw-semibold);
}

.doing:empty {
  display: none;
}

.doing > button {
  display: block;
  margin-top: 8px;
}

.heard + .doing:not(:empty) {
  margin-top: 6px;
}

.answer,
.trouble,
.above > :deep([data-request-id]) {
  margin-top: 8px;
  margin-bottom: 0;
}

/* With none of the person's words above it, it begins under the buttons in the corner. */
.above:not(:has(> .heard)) > .doing:empty + :is(.answer, .trouble),
.above:not(:has(> .heard)) > .doing:empty + :deep([data-request-id]) {
  margin-top: 26px;
}

/* A long answer, and the words passed on below it, scroll between the words it answers and the message box. */
.answer {
  --transcript-message-display: block;
  --transcript-avatar-display: none;
  overflow-y: auto;
  /* Fades out at its end while there is more below. */
  animation: more-below linear both;
  animation-timeline: scroll(self);
  mask-image: linear-gradient(currentcolor calc(100% - var(--more, 0px)), transparent);
}

@keyframes more-below {
  0%,
  98% {
    --more: 40px;
  }

  100% {
    --more: 0px;
  }
}

.answer:has(~ [data-request-id]),
.above > :not(.answer),
.popup > :not(.above) {
  flex-shrink: 0;
}

/* Its button and the person's own words above it say already whose answer this is, and when. */
.answer :deep(.msg-meta) {
  display: none;
}

.answer :deep(.msg) {
  margin: 0;
}

.popup .answer :deep(.msg-column) {
  padding: 0;
  background: none;
}

.answer :deep(.msg-body) {
  color: var(--text);
}

.went {
  display: -webkit-box;
  overflow: hidden;
  margin: 8px 0 0;
  -webkit-box-orient: vertical;
  color: var(--muted);
  font-size: var(--type-small);
  -webkit-line-clamp: 3;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

/* With no answer above it, the part's own margin is enough. */
.went:first-child {
  margin-top: 0;
}

.trouble {
  color: var(--danger-text);
}

.popup > :deep(.composer-wrap) {
  margin-top: 12px;
}

/* The words above it say already that it opens or writes down. */
.popup:is(.opening, .writing) :deep(.microphone:disabled) {
  opacity: 1;
}

.popup.cancelling :deep(.round.listening .microphone) {
  background: var(--assistant-busy);
}

.popup.bare > :deep(.composer-wrap) {
  margin: 0 66px 0 0;
}

.popup.bare .close {
  top: 20px;
}

/* A numbered list in an answer stands as cards. */
.answer :deep(ol) {
  padding: 0;
  margin: 0;
  counter-reset: row;
  list-style: none;
}

.answer :deep(ol > li) {
  position: relative;
  padding: 9px 12px;
  padding-inline-start: 34px;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  margin-top: 8px;
  background: var(--assistant-field);
  counter-increment: row;
}

/* What stands under a row's title is less than the title. */
.answer :deep(ol > li:has(br)) {
  color: var(--muted);
  font-size: var(--type-small);
}

.answer :deep(ol > li strong) {
  color: var(--text);
  font-size: var(--type-reading);
}

.answer :deep(ol > li)::before {
  position: absolute;
  inset-inline-start: 12px;
  color: var(--assistant-number);
  content: counter(row);
  font-size: var(--type-reading);
  font-weight: var(--fw-semibold);
}

@media (prefers-reduced-motion: reduce) {
  .stand,
  .answer,
  .sign,
  .glow,
  .out-of-it-enter-active,
  .out-of-it-leave-active {
    animation: none;
    transition: none;
  }
}
</style>
