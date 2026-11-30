<script lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'

import type { SendIntent } from '../lib/session-store'
import {
  MAX_HANDED_PATHS,
  hasSomethingToSend,
  nothingToSendYet,
  type DroppedPathVerdict,
} from '../../../shared/runtime-ipc'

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
 * breaks the line, because a message is multi-line prose now (015) and losing half-typed
 * paragraphs to a reflexive Enter is the exact bug this replaced. Sending is deliberate: the
 * button, or Enter with ⌘/Ctrl held. An Enter that commits an IME composition is neither.
 */
export function isSendShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'isComposing'>,
): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing
}

/** The label for the interrupting chord, in the modifier this platform actually has (077). */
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
  // ⛔ **An attachment is content too** (216, found in review). With an empty box and a folder
  // staged, the Send button was lit and pressing it did nothing at all — no message, no error,
  // nothing — because this required text and the button's `:disabled` never reflected that. ⚑ The
  // fix is the permissive one, because *"here, look at this"* is a real thing to mean and
  // `messageWithHandedPaths` already composes it: with no words it sends the block alone.
  //
  // ⛔ **`hasSomethingToSend` rather than the predicate written out here** (221 §1). It was written
  // out here, and the wire held `text: z.string().min(1)` — one rule in two places, disagreeing,
  // for two dispatches: the button was lit, the press was legal at every other layer, and the
  // schema between them answered with raw zod. The wire calls this same function now.
  return (
    blocked === null && (state === 'idle' || state === 'busy') && hasSomethingToSend(text, attached)
  )
}

/**
 * What pressing send MEANS, from the state and whether Shift was held (077).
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
import { createAttachmentBook, type DraftHanding } from '../lib/drafts'
import { A_STOP_ASKS_THE_TURN } from '../lib/stop-unanswered'
import { A_STOP_THEN_THIS_IS_SENT } from '../lib/stop-unanswered'
import { isOnlyAStopWord } from '../lib/a-stop-word'
import { useVoiceInput } from '../lib/voice-input'
import { useClientApi } from '../client-provider/injection'
import type { SendBlock } from '../lib/composer-notice'
import AttachmentChips from './AttachmentChips.vue'
import { useComposerHanding } from '../composables/useComposerHanding'

/** The one place a conversation is spoken to — and the place that says why you cannot speak. */
const props = withDefaults(
  defineProps<{
    state: ComposerState
    /**
     * What is typed here — owned by the CALLER, keyed by conversation (019). This component is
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
    /**
     * Whether a running TURN can be taken back.
     *
     * ⚠️ **It is about a turn, and 103 gave the other case its own state.** This prop read *"false
     * while a session is still being STARTED: there is no turn to interrupt yet, and a stop button
     * that did nothing would be the one control on this surface that lies"*; 102 made the launch
     * stoppable and flipped it to `true`, which lit `interrupt-session` and the Esc hint on a
     * surface that has neither. `starting` says what is actually true, so this prop is back to
     * meaning one thing.
     */
    interruptible?: boolean
    /**
     * Whether a send can also stop the turn. False where the message goes in by another path that
     * cannot stop anything, so Stop and send, and its chord, would be a stop in disguise.
     */
    stopAndSend?: boolean
    /**
     * Whether a message is ALREADY waiting to be sent (077). One at a time: the host refuses a
     * second rather than overwriting the first, and this is what lets the control say so before the
     * press instead of after it.
     */
    hasQueued?: boolean
    /**
     * 🔴 **730 · R83 — an ask to stop the provider has not answered, and what Stop does now** — the
     * caller's sentence (`stopJoinsThatAsk`), or `null`.
     *
     * ⚑ **Drawn only while `busy`.** There the host joins a press to the standing ask and asks the
     * provider nothing new (`RuntimeHost.interrupt`); while a card is up (`frozen`) a press is a NEW
     * ask that settles the card, so the frozen words stay. ⚠️ Interrupt-and-send asks again too
     * (`723` F-5), so the draft's two outcomes are left as they are.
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
    // ⚠️ A FACTORY, so each mount that owns no book gets its own — a shared one would be `019`'s
    // bug in the one place this component is allowed to keep state at all.
    handing: () => createAttachmentBook().handing('composer'),
    cwd: '',
    canAttach: false,
  },
)

const emit = defineEmits<{
  /**
   * The text, which of the three things the press meant (077), and ⛔ **what was attached** (216).
   *
   * ⚠️ **The paths travel WITH the send, not beside it.** They were a separate `update:attachments`
   * and a frame that read the book at send time — and the frame did not read it, so every
   * attachment a person made was cleared from the chip and dropped on the floor. An adversarial
   * review of `216`'s own diff found it, confirmed by four independent angles; nothing in the suite
   * crossed that seam because nothing mounts `RuntimeScreen`. Carried on the event, the send and its
   * attachments cannot come apart.
   */
  send: [text: string, intent: SendIntent, attachments: HandedPath[]]
  /**
   * Stop what is running: the turn while `busy`/`frozen`, the LAUNCH while `starting` (102/103).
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
 * than in this component (292 §2). See {@link DraftHanding.acquire}.
 */
async function acquire(work: () => Promise<readonly DroppedPathVerdict[] | null>): Promise<void> {
  await props.handing.acquire(work)
}

/** Wait until this draft has no operations left open. See {@link DraftHanding.settle}. */
async function settle(): Promise<void> {
  await props.handing.settle()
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
 * ⛔ **Whether the composer WEARS the frozen register** (234 §2, from an adversarial pass over this
 * dispatch's own diff).
 *
 * ⚠️ **The paint and the sentence had come apart.** `tokens.css` reserves this amber for *"an
 * in-flight run is frozen on YOU"*, and §2 made `blocked` outrank the frozen hint on a closing
 * conversation — so the foot read *"this conversation is closing — nothing more can be sent to
 * it"* in the colour that means the opposite. ⚑ One predicate, read by the form and by the hint,
 * so the two cannot disagree again: the register belongs to the sentence that is actually shown.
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
  // its words once the earlier Queue settles (785).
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
  // 🔴 **Nothing is emitted while this draft still has an attachment on the way** (262 §1). See
  // {@link acquiringNow}: an empty `staged` is not the same fact as nothing having been attached,
  // and this is the line that tells the two apart. ⚠️ ABOVE `canSend` on purpose — an empty box
  // with a screenshot mid-write has nothing for it to say yes to yet.
  if (acquiringNow.value) await settle()
  // ⚠️ **Asked AFTER the wait, because the wait is a window**: a permission card, a close or an
  // interrupt can all land inside it, and the answer from before it would be a fact about a
  // composer that no longer exists. ⚑ A refusal here costs nothing — the words and the chips are
  // still in the box, which is what `019` means by not losing typing.
  if (
    !mounted ||
    voiceActive.value ||
    latch.voiceVersion !== voice.version.value ||
    !canSend(text.value, props.state, blockedWords.value, staged.value.length)
  )
    return
  // ⚠️ **Read AFTER the wait too.** A turn that started while the picture was being written turns
  // this press into a QUEUE, which is what pressing Send a beat later would have meant — reading it
  // before would send into a session that is now busy. ⚑ …and `latch.interrupting` rather than the
  // argument, so a ⇧⌘↵ that arrived DURING the wait is the meaning this send carries (292 §1).
  const intent = sendIntentFor(
    props.state,
    latch.interrupting && props.interruptible && props.stopAndSend,
  )
  latch.chosen = intent
  // ⚑ **D-010 · no refusal here**: several messages may wait — and since D-027 they go together, in
  // one turn, oldest first, a command alone.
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
  // ⛔ **Cleared WITH the text, because they were one message** (216 §2). An attachment that
  // outlived its send would ride along on the next one — silently, since the chip looks the same —
  // which is the shape `211` §1 spent a dispatch on for the launch draft.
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
          words: attachRefusal.value,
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
 * The box itself — held for {@link focus} and for nothing else (435).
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
    // ⚠️ `void`, because {@link send} may now WAIT for this draft's attachments (262 §1) — the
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
    <!-- ⚠️ `@submit` calls `send()`, not `send` — the handler takes an argument now. Bound bare, Vue
         would pass the SubmitEvent as `interrupting`, and an object is truthy: every press of the
         QUEUE button would have interrupted the turn instead of waiting for it. The typechecker
         caught it, which is the only reason it is not in this commit. -->
    <!-- ⛔ **The drop target is the WHOLE composer** (218 §2), not a separate well. The thing you
         are attaching to is the message, and the message is this box — a strip you have to aim at
         would be a second place to put a file, which is `216`'s chip strip problem in reverse.
         ⚠️ The handlers are inert unless `canStage`: a mount without the paperclip does not
         silently accept drops, which is the same opt-in the button has. -->
    <!-- ⛔ **`frozenLook`, not `state === 'frozen'`** (234 §2, found in review). The amber is
         `tokens.css`'s *"an in-flight run is frozen on YOU"* colour, and a closing conversation now
         reads the CLOSING sentence in the foot — so the paint has to follow the sentence, or the
         composer says one thing in words and the opposite in colour. -->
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
      <!-- ⛔ **The beat a Send now waits for, said out loud** (262 §1). {@link send} holds the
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
            <span class="notice-words">{{ notice.words }}</span>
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
      <!-- ⛔ **Say what letting go will do, WHILE you are still holding it** (218 §2). A border that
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
                ? // It used to read `${who} is working…`, which was the right thing to say about a
                  // field you could not type in. Now you can, so it says what typing here will do.
                  // ⚑ **D-010** — and whatever already waits: a second is queued behind it.
                  `${who} is working — type to queue a message…`
                : placeholder
        "
        data-cy="prompt-input"
        @keydown.enter="onEnter"
      ></textarea>

      <!-- Keep Stop independent of the draft actions. Queue stays visible while working and
           becomes available when there is something to send. -->
      <div class="actions">
        <!-- ⛔ **The control `213` was missing** (216 §2). OUTSIDE the send/interrupt v-if chain —
             it is not one of the three things the primary button can be, it is a second control that
             is always there while you can type. (Put inside the chain it silently broke it: the Vue
             compiler caught what `vue-tsc` did not.) Disabled at the ceiling with the reason on it,
             never silently ignoring the press (106). -->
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
                  ? // ⛔ Found in 216's review: this control has TWO disabled causes and the tooltip
                    // described only the ceiling, so a greyed paperclip explained what it would do
                    // if it worked (106, 118). ⚠️ Worded for BOTH mounts since 217 — the launcher
                    // greys it while a launch is in flight, and there is no conversation there to
                    // talk about.
                    'Not right now — this is busy'
                  : // ⚑ **The paste has no control of its own, so the one control there IS names it**
                    // (254 §2). A gesture nothing on screen mentions is a gesture only the person who
                    // built it knows about — `213` is the dispatch about exactly that, from the other
                    // end. ⚠️ The two existing assertions match on the prefix, deliberately left
                    // intact so this reads as an addition rather than a replacement.
                    'Attach a file or folder for the agent to read — or paste a picture'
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
          title="Your voice stays on this Mac. Review the text before sending."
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
            :title="`Stop and send — ${A_STOP_THEN_THIS_IS_SENT} (${interruptKey})`"
            data-cy="interrupt-send-prompt"
            @click="send(true)"
          >
            Stop and send
          </button>
        </template>
        <!-- ⚠️ `canInterrupt`, not `state === 'busy'` (094). A turn frozen on a card is the one a
             user most needs to be able to abandon, and it was the one they could not.
             🔴 **737 · `730` F-3 — each title says what the press does, in R43's words**
             (`A_STOP_ASKS_THE_TURN`): it read *"Interrupt the running turn"* and *"Stop the turn
             instead of answering"*, claims a provider that finishes the turn anyway makes false. -->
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
        <!-- ⛔ **`blocked` disables it, and 169 is the dispatch that says why in one line**: the
             PM typed `../../escape` as a profile name, and Send sat there enabled over a rule the
             app had already printed and would already have enforced. The reason is in the foot
             below AND on the control, because a `title` is the one explanation that is where the
             pointer already is. -->
        <!-- ⛔ **223 · `!canSendNow`, so the button asks what the send paths ask.** It read
             `!canType || blocked !== null` and had never asked about CONTENT — lit and inert on an
             empty box, which is the state the app is in most of the time. See {@link canSendNow}.

             ⛔ **And the tooltip is DERIVED from that same answer** — {@link sendRefusal}, which
             returns null while the button is lit and the reason while it is dark. The first version
             of 223 wrote the reason as a second ternary here, and the two chains disagreed on the
             first state neither of them enumerated: an `ended` conversation read *"Type a message"*
             over a locked box. One evaluation, so a dark button always has a sentence and a lit one
             never does. -->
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

    <!-- ⚠️ **The foot is a ROW now, and the hint is still the only thing in it most of the time**
         (103). 101 put the launcher's Cancel here — *"in the composer foot, where the launch action
         lives and where its 'Starting the session…' feedback appears — one clear place, right where
         you're looking, with a way out"* — and specified ONE slot rather than a second in the
         header. The row carries the measure and the centring the hint used to carry itself, so with
         no button beside it the rendered result is what it was before. -->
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
      <!-- ⛔ **A reason outranks the state's own sentence** (169 §1). Every branch here answers
           *"what does pressing send mean from this state"*; a reason answers *"it will not happen,
           and here is what to fix"*. The notice in the box says it, so the hint says nothing then:
           its sentence would describe a press that can't happen.

           ⚠️ **BOTH callers set it now, and both withhold it in the states whose own sentence is
           the better one** (219 §1). The launcher withholds it while a launch is in flight, so the
           launch keeps its own feedback; the pane withholds it while the composer is `frozen` or
           `ended`, because a card waiting to be answered and a conversation that is over are each
           more actionable than the reason the caller has — and `canSend` refuses both anyway, so
           nothing is left un-gated by the silence. Reachable from `idle` and `busy`. -->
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
        <!-- The frozen hint names BOTH ways forward now (094). It used to name only one, and the
           other one did not exist. 🔴 **737 · `730` F-3** — and the second says what Esc does in
           R43's words: it said *"Esc stops the turn"*. -->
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
        <!-- 🔴 **730 · R83** — see `stopUnanswered`: a press here joins the standing ask. ⚠️ **730
             review** — ⚑ since D-010 *type to queue* whatever already waits. -->
        <template
          v-else-if="state === 'busy' && props.interruptible && props.stopUnanswered !== null"
        >
          {{ props.stopUnanswered }}. <strong>Esc</strong> is Stop; type to queue a message.
        </template>
        <!-- 🔴 **737 · `730` F-3** — R83's foot's shape, one fact over: what is happening, then what
             Esc does in R43's words. It said *"…or press Esc to interrupt the turn"*. ⚑ And *type to
             queue*, whatever already waits (D-010). -->
        <template v-else-if="state === 'busy' && props.interruptible">
          {{ who }} is working — type to queue a message. <strong>Esc</strong> is Stop:
          {{ A_STOP_ASKS_THE_TURN }}.
        </template>
        <template v-else-if="state === 'busy'">{{ who }} is working…</template>
        <!-- The launch's own feedback, beside its own way out (101 §8). -->
        <template v-else-if="state === 'starting'">
          {{ who }} is starting this conversation…
        </template>
        <template v-else
          ><strong>{{ sendKey }}</strong> to send · <strong>Enter</strong> for a new line</template
        >
      </p>

      <!-- ⚠️ **`cancel-launch`, deliberately NOT `interrupt-session`** (102). `startSession` in
           `ui-live-smoke.mjs` *"keeps returning while the app is still on the launcher — 25 steps
           are written against that"*, and a quarter of that smoke waits on `interrupt-session` to
           mean "a turn is running". A launcher rendering that name would answer those waits
           instantly, on a surface with no turn on it. It is labelled rather than a glyph because it
           is the only control in this row and 101 asked for one that reads as a way out. -->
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
