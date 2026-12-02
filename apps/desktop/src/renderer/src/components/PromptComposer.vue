<script lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'

import type { SendIntent } from '../lib/session-store'
import { hasSomethingToSend, nothingToSendYet } from '../../../shared/runtime-ipc'

/**
 * The composer's state is DERIVED from the session, never set by hand: a composer that could be
 * told it was idle while a permission was pending would let you type a message that answers
 * nothing, which is precisely the confusion the frozen state exists to prevent.
 */
export type ComposerState =
  /** Ready. Enter breaks the line; the button or ⌘/Ctrl-Enter sends. */
  | 'idle'
  /**
   * The provider is running, including provider-initiated background turns.
   * Typing queues behind it; interrupt-and-send waits for it to stop or returns the words
   * at the host bound. The stop button also joins an unanswered stop request.
   * The placeholder describes queueing, regardless of who started the turn.
   */
  | 'busy'
  /**
   * The conversation is being opened and nothing runs yet: not busy, since there is no turn to queue
   * behind or stop. The box locks, and Cancel in the foot is the way out.
   */
  | 'starting'
  /** A permission or a question is waiting on you — a message will not answer it. */
  | 'frozen'

/**
 * Whether a composer keydown means SEND — the WHOLE decision, IME clause included, so a future
 * caller cannot get a version of it that fires mid-composition. Enter alone does not send — it
 * breaks the line, because a message is multi-line prose now and losing half-typed
 * paragraphs to a reflexive Enter is the exact bug this replaced. Sending is deliberate: the
 * button, or Enter with ⌘/Ctrl held. An Enter that commits an IME composition is neither.
 */
export function isSendShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'isComposing'>,
): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing
}

/** The label for the interrupting chord, in the modifier this platform actually has. */
export function interruptKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? '⇧⌘↵' : 'Shift+Ctrl↵'
}

/**
 * Whether this text may be sent from this state; both send paths (the button and the shortcut) ask
 * this. A message may go while the agent works. A card waiting on an answer, a launch still
 * opening, and a block the caller names all refuse it.
 */
export function canSend(
  text: string,
  state: ComposerState,
  blocked: string | null = null,
  attached = 0,
): boolean {
  // An attachment alone is content. The UI and wire share the same content predicate.
  return (
    blocked === null && (state === 'idle' || state === 'busy') && hasSomethingToSend(text, attached)
  )
}

/**
 * What pressing send MEANS, from the state and whether Shift was held.
 *
 * The ordinary shortcut queues; Shift interrupts. Queueing preserves the running turn and sends afterward. An interruption can discard in-flight thinking if honored, though the provider may finish first, so require the deliberate modifier.
 *
 * Both are offered as BUTTONS as well, so neither outcome is reachable only by knowing a shortcut —
 * the dispatch's *"make the choice obvious at the moment of pressing, not a setting buried
 * elsewhere"*.
 */
export function sendIntentFor(state: ComposerState, interrupting: boolean): SendIntent {
  if (state !== 'busy') return 'now'
  return interrupting ? 'interrupt' : 'queue'
}

/** The shortcut as the hint spells it — the modifier this platform actually has. */
export function sendKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? '⌘↵' : 'Ctrl↵'
}

export { MISSING_ON_RESTORE } from './AttachmentChips.vue'
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { createAttachmentBook, type DraftHanding, type DraftAttachmentVerdict } from '../lib/drafts'
import ErrorDetails from './ErrorDetails.vue'
import { A_STOP_ASKS_THE_TURN } from '../lib/stop-unanswered'
import { A_STOP_THEN_THIS_IS_SENT } from '../lib/stop-unanswered'
import { isOnlyAStopWord } from '../lib/a-stop-word'
import { useVoiceInput } from '../lib/voice-input'
import { attachedForSend } from '../lib/send-after-attaching'
import { useClientApi } from '../client-provider/injection'
import type { SendBlock } from '../lib/composer-notice'
import AttachmentChips from './AttachmentChips.vue'
import { useComposerHanding } from '../composables/useComposerHanding'
import { MAX_HANDED_PATHS } from '../../../shared/text-budgets'

/** The one place a conversation is spoken to — and the place that says why you cannot speak. */
const props = withDefaults(
  defineProps<{
    state: ComposerState
    /**
     * What is typed here — owned by the CALLER, keyed by conversation. This component is
     * handed a different conversation rather than being rebuilt for each one, so text it owned
     * itself followed you between threads and could be sent to the wrong agent.
     *
     * REQUIRED on purpose. Optional, it was the one-line path back to that bug: a call site that
     * forgot `:draft` still compiled and still rendered a normal-looking field, whose displayed
     * text was then whatever the DOM happened to be holding — the previous conversation's.
     */
    draft: string
    awaitingSend?: boolean
    /** The draft owner clears only after runtime acceptance. */
    submit?: (text: string, intent: SendIntent, attachments: HandedPath[]) => Promise<void>
    /**
     * Takes over a press still waiting for a file when this composer closes, bound to the
     * conversation it was made in. Absent: the press ends with the composer.
     */
    sendAway?: (intent: SendIntent) => void
    /** What the box invites you to type — a new thread asks a different question. */
    placeholder?: string
    /** Who is working, when a turn is running. */
    who?: string
    /** Whether a running turn can be stopped. Starting a conversation has its own cancel state. */
    interruptible?: boolean
    /**
     * Whether a send can also stop the turn. False where the message goes in by another path that
     * cannot stop anything, so Stop and send, and its chord, would be a stop in disguise.
     */
    stopAndSend?: boolean
    /** Whether a message is already waiting to be sent. */
    hasQueued?: boolean
    /**
     * R83: while busy, the stop press joins an unanswered ask. A press on a frozen turn settles
     * the card, and Stop and send asks again, so neither uses the standing-ask words.
     */
    stopUnanswered?: string | null
    /**
     * Why a send can't happen now, in the caller's words, most important first. Typing stays open;
     * the reason is shown where the press would have been.
     */
    blocked?: readonly SendBlock[]
    /**
     * The draft's attachments and the work that adds to them, owned by the caller and kept per
     * conversation, so an answer that arrives after a switch still lands in its own draft. Mounts
     * without a draft book get a private one.
     */
    handing?: DraftHanding
    /** This conversation's working directory, so the picker can say when a path is outside it. */
    cwd?: string
    /** Whether this mount offers the paperclip; off unless the caller can keep what is staged. */
    canAttach?: boolean
  }>(),
  {
    placeholder: 'Message this conversation…',
    who: 'The agent',
    interruptible: true,
    stopAndSend: true,
    hasQueued: false,
    stopUnanswered: null,
    blocked: () => [],
    // A factory gives each mount its own attachment book when the caller provides none.
    handing: () => createAttachmentBook().handing('composer'),
    cwd: '',
    canAttach: false,
  },
)

const emit = defineEmits<{
  /** Text, send intent and attachments travel together so a send cannot drop the paths. */
  send: [text: string, intent: SendIntent, attachments: HandedPath[]]
  /**
   * Stop what is running: the turn while `busy`/`frozen`, the LAUNCH while `starting`.
   *
   * One event for both because the caller is the only thing that knows which it has — and it does,
   * because it is the caller that put this composer in that state.
   */
  interrupt: []
  'update:draft': [text: string]
}>()

/** Reads the caller's draft, writes straight back to it — no second copy to drift out of sync. */
const text = computed({
  // `?? ''` for the runtime only: the prop is required, but a missing prop is a dev warning rather
  // than a stop, and a field bound to `undefined` is worse than one bound to empty.
  get: () => props.draft ?? '',
  set: (value: string) => emit('update:draft', value),
})
/**
 * Typing is open while the agent works, so a next message can be ready. A card waiting on an answer
 * and a launch still opening lock the box: there is nothing to type into yet.
 */
const canType = computed(() => props.state === 'idle' || props.state === 'busy')
const composer = useClientApi().composer
const voiceBridge = composer?.voice
const voice = useVoiceInput({
  bridge: voiceBridge,
  draft: text,
  identity: () => props.handing,
  allowed: () => canType.value,
})
const voiceActive = voice.active
const voicePhase = voice.phase
const voiceError = voice.error
const voiceSettingsPane = voice.settingsPane
/** The reason Send can't go, the first of the caller's, or `null` when it can. */
const blockedWords = computed(() => props.blocked[0]?.words ?? null)

/** The staged list: the draft's own, read synchronously, so two drops never overwrite each other. */
const staged = computed<readonly HandedPath[]>(() => props.handing.staged)

/**
 * Work in flight that will add attachments to this draft (a picker open, a drop or paste being
 * classified). A send waits for it, so a message never leaves without the file it refers to and a
 * late file never lands in the next one.
 */
const acquiringNow = computed(() => props.handing.acquiring)

/**
 * ⛔ **Reserve the slot BEFORE the first await, then stage what comes back** — in the DRAFT rather
 * than in this component. See {@link DraftHanding.acquire}.
 */
async function acquire(
  work: () => Promise<readonly DraftAttachmentVerdict[] | null>,
): Promise<void> {
  await props.handing.acquire(work)
}

/**
 * Whether the send button is lit: the same canSend both send paths ask, so an empty box with
 * nothing attached is dark and an attachment alone is enough.
 */
const canSendNow = computed(
  () =>
    !voiceActive.value && canSend(text.value, props.state, blockedWords.value, staged.value.length),
)

/**
 * Why the send button is dark, or null while it is lit: derived from {@link canSendNow}, so a dark
 * button always says why. The order is canSend's own: what blocks the send, then the state, then
 * the empty box.
 */
const sendRefusal = computed<string | null>(() => {
  if (voiceActive.value) return 'Finish dictating and review the text before sending'
  if (canSendNow.value) return null
  if (blockedWords.value !== null) return blockedWords.value
  if (props.state === 'starting') return 'This conversation is still opening — one at a time'
  if (props.state === 'frozen') return 'Answer the request above — a message will not answer it'
  return nothingToSendYet(props.canAttach)
})
// SSR-safe: the render tests run in node, where there is no navigator to ask.
const platform = typeof navigator === 'undefined' ? '' : navigator.platform
const sendKey = sendKeyLabel(platform)
const interruptKey = interruptKeyLabel(platform)

/**
 * Whether Queue and Interrupt-and-send are offered while a turn runs: whenever there is something
 * to send, words or a staged file alone.
 */
const busyChoices = computed(
  () => props.state === 'busy' && !props.awaitingSend && canSendNow.value,
)

/**
 * The form and hint share the frozen colour. A blocked reason can replace that hint, so the colour
 * follows the reason shown rather than the turn state alone.
 */
const frozenLook = computed(() => props.state === 'frozen' && blockedWords.value === null)

/**
 * Whether the turn can be stopped, frozen included: a turn waiting on a card will not end on its
 * own. Stopping does not answer the card; the interrupt settles it.
 */
const canInterrupt = computed(
  () => (props.state === 'busy' || props.state === 'frozen') && props.interruptible,
)

/**
 * Whether the box holds only a word asking the agent to stop, while the turn can be stopped. Then
 * Stop now is the primary choice: it stops the turn and keeps the word in the box, unsent.
 */
const stopWordOnly = computed(
  () =>
    busyChoices.value &&
    canInterrupt.value &&
    staged.value.length === 0 &&
    isOnlyAStopWord(text.value),
)

/**
 * Coalesce presses while attachment acquisition is pending. An unmounted composer does not submit
 * after acquisition: it hands the waiting press on ({@link sendAway}). Once submitted, the draft book owns pending acceptance across remounts.
 * A later interrupting press updates the pending gesture's intent. Once that gesture has gone as a
 * Queue, the composer still offers Stop and send, so that press runs after the Queue settles (745),
 * on the words it was pressed on. A refused Queue puts its words back into the box, so then nothing
 * is sent and the person presses again on what the box now holds.
 */
let mounted = true
onBeforeUnmount(() => {
  mounted = false
  const waiting = sending.value
  // A press not yet sent is waiting for a file: Send was the person's intent, so it still goes.
  if (waiting?.chosen === null && acquiringNow.value)
    props.sendAway?.(
      sendIntentFor(props.state, waiting.interrupting && props.interruptible && props.stopAndSend),
    )
})

interface SendLatch {
  run: Promise<void>
  interrupting: boolean
  voiceVersion: number
  chosen: SendIntent | null
  after?: Promise<void>
}

const sending = shallowRef<SendLatch | null>(null)

function send(interrupting = false): Promise<void> {
  if (voiceActive.value) return Promise.resolve()
  const already = sending.value
  if (already?.chosen === 'queue' && interrupting) {
    const pressedOn = text.value
    const next = () => (text.value === pressedOn ? send(true) : undefined)
    return (already.after ??= already.run.then(next, next))
  }
  // Another Queue after one has gone is a new message: it goes to the draft book, which queues
  // its words once the earlier Queue settles.
  if (already?.chosen === 'queue') return startSending(false)
  if (already !== null) {
    // A new dictation invalidates the old gesture. Within one version, keep a deliberate interrupt.
    if (already.voiceVersion !== voice.version.value) already.interrupting = false
    if (interrupting) already.interrupting = true
    already.voiceVersion = voice.version.value
    return already.run
  }
  return startSending(interrupting)
}

function startSending(interrupting: boolean): Promise<void> {
  const latch: SendLatch = {
    run: Promise.resolve(),
    interrupting,
    voiceVersion: voice.version.value,
    chosen: null,
  }
  // ⚠️ Assigned before `emitOnce` runs, so a press that arrives inside it coalesces rather than
  // seeing an empty latch. `run` is replaced immediately below with the real promise.
  sending.value = latch
  latch.run = emitOnce(latch).finally(() => {
    if (sending.value === latch) sending.value = null
  })
  return latch.run
}

async function emitOnce(latch: SendLatch): Promise<void> {
  // Wait for pending attachments before checking content. An attachment-only send can be valid
  // once the file arrives.
  if (acquiringNow.value && !(await attachedForSend(props.handing))) return
  // Check again after waiting. A permission card, close or interrupt can land in the gap.
  // Leave the words and chips in the box if the send cannot go through.
  if (
    !mounted ||
    voiceActive.value ||
    latch.voiceVersion !== voice.version.value ||
    !canSend(text.value, props.state, blockedWords.value, staged.value.length)
  )
    return
  // Read the state and interrupt latch after the wait. A turn start can turn Send into Queue,
  // and a Stop and send press during the wait upgrades the latch.
  const intent = sendIntentFor(
    props.state,
    latch.interrupting && props.interruptible && props.stopAndSend,
  )
  latch.chosen = intent
  // D-010 and D-027: queued messages go in order, together unless a command needs its own turn.
  // trimEnd, not trim: a message that opens with indented code keeps its indentation — with a
  // multi-line field the leading whitespace is content, only the trailing newline is noise.
  // ⛔ Read BEFORE the clear below, and passed with the send — see the emit's own note.
  const handed = [...staged.value]
  if (props.submit) {
    await props.submit(text.value.trimEnd(), intent, handed)
    return
  }
  emit('send', text.value.trimEnd(), intent, handed)
  text.value = ''
  // A refusal from an earlier picker attempt does not describe the next message.
  attachRefusal.value = null
  // Clear the attachments with their message so they cannot ride along on the next one.
  if (staged.value.length > 0) props.handing.stage([])
}

const {
  attachRefusal,
  canStage,
  attach,
  dropping,
  onDragEnter,
  onDragOver,
  onDragLeave,
  onDrop,
  onPaste,
  detach,
} = useComposerHanding({
  composer,
  handing: () => props.handing,
  canAttach: () => props.canAttach,
  canType,
  cwd: () => props.cwd,
  staged,
  acquire,
})

interface ComposerNotice extends SendBlock {
  detail?: string
  key: string
  /** The answer to a press the person just made, rather than a standing reason. */
  answer: boolean
  dismiss?: () => void
}
/**
 * Every problem the composer has, in one list for one notice: the answers to the person's last
 * attach or dictation first, since they're what the person is looking for, then why Send can't go,
 * in the caller's order.
 */
const notices = computed<ComposerNotice[]>(() => [
  ...(!attachRefusal.value
    ? []
    : [
        {
          key: 'attach-refused',
          words: props.handing.refusalSummary ?? "Couldn't add the attachment.",
          ...(props.handing.refusalSummary === attachRefusal.value
            ? {}
            : { detail: attachRefusal.value }),
          answer: true,
          dismiss: () => {
            attachRefusal.value = null
          },
        },
      ]),
  ...(!voiceError.value
    ? []
    : [
        {
          key: 'voice-error',
          words: voiceError.value,
          answer: true,
          fix:
            voiceSettingsPane.value === null
              ? undefined
              : { label: 'Open System Settings', press: () => voice.openSettings() },
          dismiss: () => voice.dismiss(),
        },
      ]),
  ...props.blocked.map((block, index) => ({
    ...block,
    key: `send-blocked-${index}`,
    answer: false,
  })),
])
/** Whether the notice lists every problem, or only the first with a count of the rest. */
const noticesOpen = ref(false)
watch(
  () => notices.value.length,
  (count) => {
    if (count < 2) noticesOpen.value = false
  },
)
const shownNotices = computed(() => (noticesOpen.value ? notices.value : notices.value.slice(0, 1)))

/**
 * The box itself — held for {@link focus} and for nothing else.
 *
 * ⚠️ **Not a second channel for the text.** `v-model="text"` is still the only thing that writes
 * it; this handle exists so the surface that mounted this composer can put the CARET here without
 * reaching into another component's DOM by `data-cy`, which is what the alternative looked like.
 */
const box = ref<HTMLTextAreaElement | null>(null)

function onEnter(event: KeyboardEvent): void {
  if (isSendShortcut(event)) {
    event.preventDefault()
    // Shift picks the destructive one. Read off the same event that decided this was a send, so
    // the chord and the outcome cannot come from two different readings of the keyboard.
    // ⚠️ `void`, because {@link send} may now WAIT for this draft's attachments — the
    // keydown handler has nothing to do with the answer and returning a promise into it would make
    // Vue report an unhandled rejection for a send that was simply refused.
    void send(event.shiftKey)
  }
  // Plain Enter falls through to the textarea's default: a newline, focus kept.
}

// No `fill()` expose any more: putting text in the box is writing the conversation's draft, which
// the caller now owns. A second way in would be a second place for the text to live.

/**
 * Puts the caret in the box. Exposed rather than done on mount, because only the launcher wants it;
 * the box is absent until the first paint, hence the optional chain.
 */
defineExpose({
  focus(): void {
    box.value?.focus()
  },
})
</script>

<template>
  <!-- The BAND the composer sits in, hooked so the smoke can compare what it is painted on against
       the header at the other end of the conversation (080). The two are the top and bottom edges
       of one reading surface, and a run where they disagree is a theme scope that lost one of
       them — which is a thing you see instantly and no SSR test can. -->
  <div class="composer-wrap" data-cy="composer-band">
    <!-- Call send() so Vue does not pass the SubmitEvent as a truthy interrupt request. -->
    <!-- The whole composer accepts drops when canStage, matching the paperclip's opt-in. -->
    <!-- The form's frozen colour follows the visible reason. -->
    <form
      class="composer"
      :class="{
        frozen: frozenLook,
        busy: state === 'busy',
        starting: state === 'starting',
        dropping,
      }"
      @submit.prevent="send()"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop.prevent="onDrop"
      @paste="onPaste"
    >
      <!-- Show staged attachment paths above and separate from the text field. Paths appended to the provider prompt are app-supplied context and must be visible without appearing to be text the person typed. -->
      <AttachmentChips :attachments="staged" presentation="staged" :cwd="cwd" @detach="detach" />
      <!-- ⛔ **The beat a Send now waits for, said out loud**. {@link send} holds the
           message until this draft's attachments have arrived, and a press that appears to do
           nothing for a moment is `106`'s complaint whatever the reason — so the reason is on
           screen. ⚑ Not a spinner and not a disabled button: nothing here is broken and the press
           is not refused, it is queued behind a file being written.
           ⚠️ **`polite`, not `alert`.** The refusal below interrupts because something went wrong;
           this is ordinary progress and does not deserve to cut across what a screen reader is
           already saying. -->
      <p v-if="acquiringNow" class="attaching" role="status" data-cy="composer-acquiring">
        Saving what you attached — Send waits for it
      </p>
      <!-- One notice for every problem: the first one, and the rest behind "+N more". -->
      <div v-if="notices.length > 0" class="composer-notice" data-cy="composer-notice">
        <svg class="icon" aria-hidden="true"><use href="#i-alert" /></svg>
        <ul class="notice-rows">
          <li
            v-for="(notice, index) in shownNotices"
            :key="notice.key"
            :role="notice.answer ? 'alert' : undefined"
            :data-cy="notice.answer ? notice.key : 'send-blocked'"
          >
            <div class="notice-words">
              <span>{{ notice.words }}</span>
              <ErrorDetails v-if="notice.detail" :detail="notice.detail" />
            </div>
            <button
              v-if="notice.fix"
              type="button"
              class="notice-fix"
              data-cy="notice-fix"
              @click="notice.fix.press()"
            >
              {{ notice.fix.label }}
            </button>
            <button
              v-if="index === 0 && notices.length > 1"
              type="button"
              class="notice-more"
              :aria-expanded="noticesOpen"
              data-cy="notice-more"
              @click="noticesOpen = !noticesOpen"
            >
              {{ noticesOpen ? 'Show less' : `+${notices.length - 1} more` }}
            </button>
            <button
              v-if="notice.dismiss"
              type="button"
              class="notice-dismiss"
              aria-label="Dismiss"
              title="Dismiss"
              data-cy="notice-dismiss"
              @click="notice.dismiss()"
            >
              <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
            </button>
          </li>
        </ul>
      </div>
      <!-- ⛔ **Say what letting go will do, WHILE you are still holding it**. A border that
           changes colour tells you something is happening; it does not tell you what. ⚑ Painted in
           `--accent`, the app's blue for *"this is live"* — deliberately NOT amber, which
           `tokens.css` reserves for *"an in-flight run is frozen on YOU"*, and deliberately no new
           token: nothing here is a state the grammar does not already have. -->
      <p v-if="dropping" class="dropping-here" data-cy="composer-drop-target">
        Drop to attach — the agent reads it, BroCrew does not
      </p>
      <textarea
        ref="box"
        v-model="text"
        rows="1"
        :disabled="!canType"
        :placeholder="
          state === 'frozen'
            ? 'The agent is frozen — answer above to continue…'
            : state === 'starting'
              ? // Not `${who} is working` — nothing is working yet. The message that was typed here
                // is already in flight; the foot says so, and offers the way out.
                'Opening the conversation…'
              : state === 'busy'
                ? // Typing stays open while busy. D-010 queues behind anything already waiting.
                  `${who} is working — type to queue a message…`
                : placeholder
        "
        data-cy="prompt-input"
        @keydown.enter="onEnter"
      ></textarea>

      <!-- Keep Stop independent of the draft actions. Queue stays visible while working and
           becomes available when there is something to send. -->
      <div class="actions">
        <!-- Attachment is independent of send and stop. A disabled control gives its reason. -->
        <button
          v-if="canAttach"
          type="button"
          class="attach-button"
          :disabled="!canStage"
          :title="
            !composer
              ? 'Attachments are unavailable in this view'
              : staged.length >= MAX_HANDED_PATHS
                ? `One message can carry ${MAX_HANDED_PATHS} attachments`
                : !canType
                  ? // This reason also applies to the launcher, where no conversation exists yet.
                    'Not right now — this is busy'
                  : // ⚑ **The paste has no control of its own, so the one control there IS names it**
                    // (254 §2). A gesture nothing on screen mentions is a gesture only the person who
                    // built it knows about — `213` is the dispatch about exactly that, from the other
                    // end. ⚠️ The two existing assertions match on the prefix, deliberately left
                    // intact so this reads as an addition rather than a replacement.
                    'Attach files'
          "
          data-cy="attach-path"
          @click="attach"
        >
          <svg class="icon"><use href="#i-paperclip" /></svg>
        </button>
        <button
          v-if="voiceActive"
          type="button"
          class="voice-cancel"
          title="Stop and discard what was heard"
          data-cy="voice-cancel"
          @click="voice.cancel()"
        >
          Cancel
        </button>
        <button
          v-if="voiceBridge?.supported"
          type="button"
          class="voice-button"
          :class="{ listening: voicePhase === 'listening' }"
          :disabled="!canType || (voiceActive && voicePhase !== 'listening')"
          :aria-label="voicePhase === 'listening' ? 'Stop recording' : 'Dictate'"
          :aria-pressed="voicePhase === 'listening'"
          title="Voice stays on this Mac."
          data-cy="voice-mic"
          @click="voicePhase === 'listening' ? voice.stop() : voice.start()"
        >
          <svg
            class="icon"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
          >
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" />
          </svg>
        </button>
        <template v-if="state === 'busy' && !props.awaitingSend">
          <button
            class="queue-button"
            :disabled="!canSendNow"
            :class="{ secondary: stopWordOnly }"
            type="submit"
            :title="
              sendRefusal ??
              (props.hasQueued
                ? `Let ${who} finish, then send this with what is already waiting — a command goes alone (${sendKey})`
                : `Let ${who} finish, then send this (${sendKey})`)
            "
            data-cy="queue-prompt"
          >
            <svg class="icon"><use href="#i-clock" /></svg>
            Queue <kbd>{{ sendKey }}</kbd>
          </button>
          <!-- A box holding only "stop" means stop the turn, not queue the word or send it. -->
          <button
            v-if="stopWordOnly"
            class="stop-now-button"
            type="button"
            :title="`Stop — ${A_STOP_ASKS_THE_TURN} (Esc)`"
            data-cy="stop-now"
            @click="emit('interrupt')"
          >
            <svg class="icon"><use href="#i-square" /></svg>
            Stop now
          </button>
          <button
            v-else-if="busyChoices && canInterrupt && props.stopAndSend"
            class="interrupt-send-button"
            type="button"
            :title="`${A_STOP_THEN_THIS_IS_SENT} (${interruptKey})`"
            data-cy="interrupt-send-prompt"
            @click="send(true)"
          >
            Stop and send
          </button>
        </template>
        <!-- A turn frozen on a card is the one a person most needs to be able to abandon.
             canInterrupt covers that case. The title says what is asked of the provider. -->
        <button
          v-if="canInterrupt && !stopWordOnly"
          class="interrupt-button"
          type="button"
          :title="
            state === 'frozen'
              ? `Stop instead of answering — ${A_STOP_ASKS_THE_TURN} (Esc)`
              : props.stopUnanswered !== null
                ? `${props.stopUnanswered} (Esc)`
                : `Stop — ${A_STOP_ASKS_THE_TURN} (Esc)`
          "
          data-cy="interrupt-session"
          @click="emit('interrupt')"
        >
          <svg class="icon"><use href="#i-square" /></svg>
        </button>
        <!-- The button and tooltip share the sendability check, including content and blocking.
             The disabled reason is also available on the control where the pointer is. -->
        <button
          v-else-if="state !== 'busy' && !props.awaitingSend"
          class="send-button"
          type="submit"
          :disabled="!canSendNow"
          :title="sendRefusal ?? `Send (${sendKey})`"
          data-cy="send-prompt"
        >
          <svg class="icon"><use href="#i-send" /></svg>
        </button>
      </div>
    </form>

    <!-- The foot keeps launch feedback and its cancel control together. -->
    <div class="composer-foot">
      <!-- While listening the lit mic and its countdown say it; the words stay for a screen reader. -->
      <p
        v-if="voiceActive"
        class="voice-status"
        :class="{ 'only-for-a-reader': voicePhase === 'listening' }"
        role="status"
        data-cy="voice-status"
      >
        {{
          voicePhase === 'permission'
            ? 'Waiting for permission…'
            : voicePhase === 'listening'
              ? 'Listening…'
              : 'Transcribing…'
        }}
      </p>
      <!-- A blocking reason replaces the send hint. The launcher keeps its in-flight feedback,
           and a frozen or ended conversation keeps its more actionable state. -->
      <p
        v-if="props.awaitingSend || blockedWords === null"
        class="composer-hint"
        :class="{ frozen: frozenLook }"
        :role="props.awaitingSend ? 'status' : undefined"
        data-cy="composer-hint"
      >
        <template v-if="props.awaitingSend">Sending…</template>
        <template v-else-if="voiceActive"
          >Finish dictating and review the text before sending.</template
        >
        <!-- The frozen hint names answering and, when available, Stop. -->
        <template v-else-if="state === 'frozen'">
          Answer the request above to continue. A message won't answer it<template
            v-if="canInterrupt"
            >, but <strong>Esc</strong> is Stop: {{ A_STOP_ASKS_THE_TURN }}</template
          >.
        </template>
        <!-- Words typed during a turn stay in the box until Queue or Stop and send; the keys and
             what each press does are in the buttons' titles. -->
        <template v-else-if="busyChoices"
          >Not sent yet · Queue sends it when {{ who }} finishes</template
        >
        <!-- ⚠️ **Both halves of this sentence are about a TURN** — Escape is bound by
             `ConversationPane` and nowhere else, and there has to be a turn to queue behind. 102
             found it lit on the launcher and gated it on a descriptor; `starting` is now a state of
             its own and cannot reach this branch at all. -->
        <!-- R83: the Stop press joins the standing ask. -->
        <template
          v-else-if="state === 'busy' && props.interruptible && props.stopUnanswered !== null"
        >
          {{ props.stopUnanswered }}. <strong>Esc</strong> is Stop; type to queue a message.
        </template>
        <!-- R43's words describe Stop and D-010's words describe queueing. -->
        <template v-else-if="state === 'busy' && props.interruptible">
          {{ who }} is working — type to queue a message. <strong>Esc</strong> is Stop:
          {{ A_STOP_ASKS_THE_TURN }}.
        </template>
        <template v-else-if="state === 'busy'">{{ who }} is working…</template>
        <!-- The launch's own feedback, beside its own way out. -->
        <template v-else-if="state === 'starting'">
          {{ who }} is starting this conversation…
        </template>
        <template v-else
          ><strong>{{ sendKey }}</strong> to send · <strong>Enter</strong> for a new line</template
        >
      </p>

      <!-- Keep cancel-launch distinct from interrupt-session. The latter is the smoke test's
           signal that a turn is running. -->
      <button
        v-if="state === 'starting'"
        class="cancel-launch"
        type="button"
        title="Stop opening this conversation"
        data-cy="cancel-launch"
        @click="emit('interrupt')"
      >
        <svg class="icon"><use href="#i-x" /></svg>Cancel
      </button>
    </div>
  </div>
</template>

<style scoped src="./PromptComposer.css"></style>
