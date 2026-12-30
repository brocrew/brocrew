<script lang="ts">
import type { HandedPath } from '../../../shared/attachment-contracts'

import type { SendIntent } from '../lib/session-store'
import { hasSomethingToSend, nothingToSendYet } from '../../../shared/something-to-send'
import {
  aTurnIsRunning,
  takesAMessage,
  takesWriting,
  type ComposerState,
} from '../lib/composer-state'

/**
 * Plain Enter breaks the line because messages are multi-line.
 * An Enter that commits an IME composition does not send.
 */
export function isSendShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'isComposing'>,
): boolean {
  return event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing
}

export function interruptKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? '⇧⌘↵' : 'Shift+Ctrl↵'
}

/** One rule for the button, the shortcut and whether the button is lit. */
export function canSend(
  text: string,
  state: ComposerState,
  blocked: string | null = null,
  attached = 0,
): boolean {
  // An attachment alone is content. The UI and wire share the same content predicate.
  return blocked === null && takesAMessage(state) && hasSomethingToSend(text, attached)
}

/**
 * Outside a running turn a send goes now. Interrupting needs a deliberate
 * press because it can discard the running turn's work.
 */
export function sendIntentFor(state: ComposerState, interrupting: boolean): SendIntent {
  if (state !== 'busy') return 'now'
  return interrupting ? 'interrupt' : 'queue'
}

export function sendKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? '⌘↵' : 'Ctrl↵'
}

export { MISSING_ON_RESTORE } from './AttachmentChips.vue'
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useMessageBoxOnScreen } from '../composables/useMessageBoxOnScreen'
import { everyoneIsPaused } from '../composables/usePause'
import { createAttachmentBook, type DraftHanding, type DraftAttachmentVerdict } from '../lib/drafts'
import ErrorDetails from './ErrorDetails.vue'
import { A_STOP_ASKS_THE_TURN } from '../lib/stop-unanswered'
import { A_STOP_THEN_THIS_IS_SENT } from '../lib/stop-unanswered'
import { isOnlyAStopWord } from '../lib/a-stop-word'
import { useVoiceInput } from '../lib/voice-input'
import { asSoundFile, voiceRecorder } from '../lib/voice-recorder'
import { wordsSoFar } from '../lib/kept-recording'
import { appendDictation, VOICE_ERRORS } from '../../../shared/voice'
import { useDictationChoice } from '../composables/useSpeechChoice'
import { attachedForSend } from '../lib/send-after-attaching'
import { useClientApi } from '../client-provider/injection'
import type { SendBlock } from '../lib/composer-notice'
import AttachmentChips from './AttachmentChips.vue'
import DictationControl from './DictationControl.vue'
import { DROP_TO_ATTACH, useComposerHanding } from '../composables/useComposerHanding'
import { MAX_HANDED_PATHS } from '../../../shared/text-budgets'

const props = withDefaults(
  defineProps<{
    state: ComposerState
    /** Owned by the caller's draft book, keyed by conversation. */
    draft: string
    awaitingSend?: boolean
    /** When given, clearing the box and chips is left to the caller. */
    submit?: (text: string, intent: SendIntent, attachments: HandedPath[]) => Promise<void>
    /**
     * Takes over a press still waiting for a file when this composer closes, bound to the
     * conversation it was made in. Absent: the press ends with the composer.
     */
    sendAway?: (intent: SendIntent) => void
    placeholder?: string
    /** The conversation's server is away: nobody knows whether its turn still runs. */
    serverAway?: boolean
    who?: string
    /** Whether a running turn can be stopped. Starting a conversation has its own cancel state. */
    interruptible?: boolean
    /**
     * Whether a send can also stop the turn. False where the message goes in by another path that
     * cannot stop anything, so Stop and send, and its chord, would be a stop in disguise.
     */
    stopAndSend?: boolean
    hasQueued?: boolean
    /** Words for the busy Stop button and hint when a stop joins an unanswered ask. */
    stopUnanswered?: string | null
    /** Why a send can't go now, most important first. Typing stays open. */
    blocked?: readonly SendBlock[]
    /**
     * The draft's attachments and the work that adds to them, owned by the caller and kept per
     * conversation, so an answer that arrives after a switch still lands in its own draft. Mounts
     * without a draft book keep them themselves, and a recording's words with them.
     */
    handing?: DraftHanding
    cwd?: string
    /** Whether this mount offers the paperclip; off unless the caller can keep what is staged. */
    canAttach?: boolean
    /** A touch screen: Send and Stop say their word, and no line names a key. */
    touch?: boolean
    /** The low box of an opened conversation: its buttons stand beside the text. */
    compact?: boolean
    /** Another box than the page's own, in a narrow window over it: one line, and nothing around it. */
    aside?: boolean
    /**
     * Whether a plugin also hears the words while one speaks: then the recording so far goes to it
     * before Stop, as its sentence at the microphone says.
     */
    hearsAlong?: boolean
    sendLabel?: string
    reserveNotice?: boolean
    /** The drop look is shown elsewhere (over the conversation), so the box keeps its own plain. */
    quietDrop?: boolean
  }>(),
  {
    placeholder: 'Message this conversation…',
    who: 'The agent',
    interruptible: true,
    stopAndSend: true,
    hasQueued: false,
    stopUnanswered: null,
    blocked: () => [],
    cwd: '',
    canAttach: false,
    touch: false,
    compact: false,
    aside: false,
    hearsAlong: false,
    sendLabel: 'Send',
    reserveNotice: false,
  },
)

const emit = defineEmits<{
  /** Text, send intent and attachments travel together so a send cannot drop the paths. */
  send: [text: string, intent: SendIntent, attachments: HandedPath[]]
  /** Stops the turn when busy or frozen, the launch when starting. */
  interrupt: []
  'update:draft': [text: string]
  /** Spoken words now stand in the draft. */
  dictated: [words: string]
}>()

const text = computed({
  // `?? ''` for the runtime only: the prop is required, but a missing prop is a dev warning rather
  // than a stop, and a field bound to `undefined` is worse than one bound to empty.
  get: () => props.draft ?? '',
  set: (value: string) => emit('update:draft', value),
})
/** The box's own, where its caller keeps no draft book: words that come later go into this box. */
const ownHanding = createAttachmentBook((_, words) => {
  text.value = appendDictation(text.value, words)
}).handing('composer')
const handing = computed(() => props.handing ?? ownHanding)
// A draft book outlives its box, and so does a recording kept in it; the box's own goes with it.
onBeforeUnmount(() => ownHanding.recording.discard())
const canType = computed(() => takesWriting(props.state))
const composer = useClientApi().composer
/** The plugin that turns speech into text here, or null for this computer's own way. */
const dictation = useDictationChoice(composer.dictation)
const speechPlugin = computed(() => dictation.state.value.chosen)
const recording = computed(() => handing.value.recording)
const isDictated = (words: string): void => emit('dictated', words)
const recorder = voiceRecorder(
  () => {
    const [kept, plugin, client] = [recording.value, speechPlugin.value, composer.dictation]
    return {
      take: (sound) => plugin && client && kept.take(sound, plugin, client, isDictated),
      soFar:
        props.hearsAlong && plugin && client
          ? (sound, signal) => wordsSoFar(sound, plugin, client, signal)
          : undefined,
    }
  },
  async (ask) => (await composer.dictation?.microphone(ask)) ?? false,
  (pane) => composer.voice.openSettings(pane),
)
const voice = useVoiceInput({
  bridge: () => (speechPlugin.value ? recorder : composer.voice),
  draft: text,
  identity: () => handing.value,
  allowed: () => canType.value,
  heard: isDictated,
})
/** Counts the presses, so that one taken back while it still reads the choice starts nothing. */
let presses = 0
async function dictate(): Promise<void> {
  const began = handing.value
  const press = ++presses
  // Another BroCrew on this computer may have changed the choice, and doesn't tell this one.
  await dictation.read()
  // Meanwhile the person may have left this message box, or it holds another draft.
  if (mounted && press === presses && handing.value === began) await voice.start()
}
const control = ref<InstanceType<typeof DictationControl> | null>(null)
/**
 * The kept recording goes to whoever the person sees chosen as they press. What another BroCrew on
 * this computer chose meanwhile is asked for only beside it, and counts for the next press.
 */
function tryAgain(): void {
  if (!speechPlugin.value && !composer.voice.supported) return control.value?.openMenu()
  recording.value.again(speechPlugin.value, asSoundFile, isDictated)
  void dictation.read()
}
const voiceActive = computed(() => voice.active.value || recording.value.sending)
const voicePhase = computed(() => (recording.value.sending ? 'transcribing' : voice.phase.value))
function cancelVoice(): void {
  presses++
  if (recording.value.sending) recording.value.discard()
  else voice.cancel()
}
const voiceError = voice.error
const heardNothing = computed(() => voiceError.value === VOICE_ERRORS.empty)
// The window around a box aside says so itself, and a recording without a word isn't worth keeping.
// Unless only this computer heard it: it may not know the language, and the plugin never had it.
watch(
  () =>
    props.aside && recording.value.failure === VOICE_ERRORS.empty && recording.value.by !== null,
  (isEmpty) => {
    if (!isEmpty) return
    recording.value.discard()
    voice.heardNothing()
  },
)
const voiceSettingsPane = voice.settingsPane
const blockedWords = computed(() => props.blocked[0]?.words ?? null)

const staged = computed<readonly HandedPath[]>(() => handing.value.staged)

/** Attachment work in flight (picker, drop or paste); a send waits for it. */
const acquiringNow = computed(() => handing.value.acquiring)

async function acquire(
  work: () => Promise<readonly DraftAttachmentVerdict[] | null>,
): Promise<void> {
  await handing.value.acquire(work)
}

const canSendNow = computed(
  () =>
    !voiceActive.value && canSend(text.value, props.state, blockedWords.value, staged.value.length),
)

/** Non-null exactly when the button is dark, so a dark button says why. */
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
const openSettingsWords = /win/i.test(platform) ? 'Open Windows Settings' : 'Open System Settings'
const sendKey = sendKeyLabel(platform)
const interruptKey = interruptKeyLabel(platform)

/** On a touch screen the idle line only names keys, so it is left out. */
const onlyKeys = computed(
  () =>
    props.touch &&
    !props.awaitingSend &&
    !voiceActive.value &&
    props.state !== 'frozen' &&
    props.state !== 'starting' &&
    props.state !== 'busy',
)

const busyChoices = computed(
  () => props.state === 'busy' && !props.awaitingSend && canSendNow.value,
)

const wideWindow =
  typeof window === 'undefined' || typeof window.matchMedia !== 'function'
    ? undefined
    : window.matchMedia('(min-width: 800px)')
const desktopRoom = ref(wideWindow?.matches ?? false)
const readDesktopRoom = (event: MediaQueryListEvent) => (desktopRoom.value = event.matches)
wideWindow?.addEventListener('change', readDesktopRoom)
const compact = computed(() => props.aside || (props.compact && (props.touch || desktopRoom.value)))
const phoneRow = computed(() => compact.value && props.touch)

const queueHintInPlaceholder = computed(
  () =>
    phoneRow.value &&
    !props.awaitingSend &&
    !voiceActive.value &&
    props.state === 'busy' &&
    !busyChoices.value &&
    (!props.interruptible || props.stopUnanswered === null),
)

/**
 * The form and hint share the frozen colour. A blocked reason can replace that hint, so the colour
 * follows the reason shown rather than the turn state alone.
 */
const frozenLook = computed(() => props.state === 'frozen' && blockedWords.value === null)

/** Frozen included: a turn waiting on a card will not end on its own. */
const canInterrupt = computed(() => aTurnIsRunning(props.state) && props.interruptible)

/** In a box aside, Escape closes the window around it. */
const stopKey = computed(() => (props.aside ? '' : ' (Esc)'))

/** Then Stop now leads, and the word stays in the box unsent. */
const stopWordOnly = computed(
  () =>
    busyChoices.value &&
    canInterrupt.value &&
    staged.value.length === 0 &&
    isOnlyAStopWord(text.value),
)

/**
 * Presses join a pending send until it goes as a Queue; then Stop and send runs once it
 * settles, if the box still holds those words. Unmounting while a press waits for a file
 * hands it to sendAway.
 */
let mounted = true
onBeforeUnmount(() => {
  wideWindow?.removeEventListener('change', readDesktopRoom)
  mounted = false
  const waiting = sending.value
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
// A press that still waits for a file lapses when a card comes: writing goes on meanwhile, and the
// file would send a sentence half written.
watch(
  () => props.state,
  (state) => {
    if (state === 'frozen' && sending.value?.chosen === null) sending.value = null
  },
  { flush: 'sync' },
)

function send(interrupting = false): Promise<void> {
  // Refused at once while a card waits: a press kept for a file still on its way would send later.
  if (voiceActive.value || props.state === 'frozen') return Promise.resolve()
  const already = sending.value
  if (already?.chosen === 'queue' && interrupting) {
    const pressedOn = text.value
    const next = () => (text.value === pressedOn ? send(true) : undefined)
    return (already.after ??= already.run.then(next, next))
  }
  // A second Queue is a new message, not a join on the first.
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
  if (acquiringNow.value && !(await attachedForSend(handing.value))) return
  // Check again after waiting. A permission card, close or interrupt can land in the gap.
  // Leave the words and chips in the box if the send cannot go through.
  if (
    !mounted ||
    sending.value !== latch ||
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
  // trimEnd, not trim: leading whitespace can be indented code.
  // Attachments are copied before the clear below.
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
  if (staged.value.length > 0) handing.value.stage([])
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
  handing: () => handing.value,
  canAttach: () => props.canAttach,
  canType,
  cwd: () => props.cwd,
  staged,
  acquire,
})

/** The box's own drop look: off while the conversation around it shows the look. */
const showsDrop = computed(() => dropping.value && !props.quietDrop)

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
          words: handing.value.refusalSummary ?? "Couldn't add the attachment.",
          ...(handing.value.refusalSummary === attachRefusal.value
            ? {}
            : { detail: attachRefusal.value }),
          answer: true,
          dismiss: () => {
            attachRefusal.value = null
          },
        },
      ]),
  // The window around a box aside says itself that nothing was heard.
  ...(!voiceError.value || (props.aside && heardNothing.value)
    ? []
    : [
        {
          key: 'voice-error',
          words: voiceError.value,
          answer: true,
          fixes:
            voiceSettingsPane.value === null
              ? []
              : [{ label: openSettingsWords, press: () => voice.openSettings() }],
          dismiss: () => voice.dismiss(),
        },
      ]),
  ...(recording.value.failure === null
    ? []
    : [
        {
          key: 'recording-kept',
          words: recording.value.failure,
          answer: true,
          fixes: [
            ...(recording.value.failure === VOICE_ERRORS.speech
              ? [
                  {
                    label: openSettingsWords,
                    press: () => void composer.voice.openSettings('speech').catch(() => undefined),
                  },
                ]
              : []),
            { label: 'Try again', press: tryAgain },
            { label: 'Discard', press: () => recording.value.discard() },
          ],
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

const box = ref<HTMLTextAreaElement | null>(null)
// While a card waits, the first Tab stop is the card's, not the box's.
useMessageBoxOnScreen(box, () => takesAMessage(props.state) && !props.aside)

function onEnter(event: KeyboardEvent): void {
  if (isSendShortcut(event)) {
    event.preventDefault()
    // Shift asks for Stop and send, read off the event that made this a send.
    void send(event.shiftKey)
  }
  // Plain Enter falls through to the textarea's default: a newline, focus kept.
}

/** The recordings begun when the last early one was asked for. */
let beforeEarly = 0

/** Exposed rather than done on mount so the mounting view picks when the caret lands. */
defineExpose({
  focus(): void {
    box.value?.focus()
  },
  dictate,
  /** Records before it is certain that the person wants to speak, where that asks them nothing. */
  async dictateEarly(isStillWanted: () => boolean): Promise<void> {
    const bridge = speechPlugin.value ? recorder : composer.voice
    beforeEarly = voice.version.value
    if (!voiceActive.value && (await bridge.isAllowed?.()) && isStillWanted()) await dictate()
  },
  /** Ends the recording and has it written down. */
  stopDictating: () => voice.stop(),
  /** Nobody wanted to speak: forgets the early recording, and that it failed if it did. */
  cancelEarly(): void {
    cancelVoice()
    // Without a recording of its own, what the last one ended with still stands.
    if (voice.version.value !== beforeEarly) voice.dismiss()
  },
  /** Ends it and forgets what was said. */
  dropDictation(): void {
    cancelVoice()
    voice.dismiss()
  },
  /** What the microphone hears now, while a recording lasts and until its text is in. */
  hearing: reactive({
    level: voice.level,
    heard: computed(() => (voiceActive.value ? voice.heard.value : '')),
    active: voiceActive,
    phase: voicePhase,
    nothing: heardNothing,
    /**
     * Whether it can record: something is there to write it down, and no failed recording is kept,
     * which a new one would replace.
     */
    ready: computed(
      () =>
        recording.value.failure === null &&
        (composer.voice.supported || speechPlugin.value !== null),
    ),
  }),
  dropping,
  /** The conversation pane hands the drags that happen outside the box to the box's own gesture. */
  onDragEnter,
  onDragOver,
  onDragLeave,
  onDrop,
})
</script>

<template>
  <!-- The BAND the composer sits in. It and the header are the bottom and top edges of one reading
       surface, so both are painted on the same ground. -->
  <div class="composer-wrap" :class="{ touch, compact, aside }" data-cy="composer-band">
    <!-- Call send() so Vue does not pass the SubmitEvent as a truthy interrupt request. -->
    <!-- The whole composer accepts drops when canStage, matching the paperclip's opt-in. -->
    <!-- The form's frozen colour follows the visible reason. -->
    <form
      class="composer"
      :class="{
        frozen: frozenLook,
        busy: state === 'busy',
        starting: state === 'starting',
        dropping: showsDrop,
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
      <div
        v-if="notices.length > 0 || reserveNotice"
        class="composer-notice"
        :class="{ reserved: reserveNotice, empty: notices.length === 0 }"
        data-cy="composer-notice"
      >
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
              v-for="fix in notice.fixes"
              :key="fix.label"
              type="button"
              class="notice-fix"
              data-cy="notice-fix"
              @click="fix.press()"
            >
              {{ fix.label }}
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
      <p v-if="showsDrop" class="dropping-here" data-cy="composer-drop-target">
        {{ DROP_TO_ATTACH }}
      </p>
      <textarea
        ref="box"
        v-model="text"
        rows="1"
        :disabled="!canType"
        :placeholder="
          state === 'frozen'
            ? 'Answer above to go on.'
            : state === 'starting'
              ? // Not `${who} is working` — nothing is working yet. The message that was typed here
                // is already in flight; the foot says so, and offers the way out.
                'Opening the conversation…'
              : state === 'busy' && !serverAway
                ? compact
                  ? 'Queue a message…'
                  : `${who} is working — type to queue a message…`
                : compact && touch
                  ? // One line beside the buttons, in the letters a phone needs.
                    'Message…'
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
            staged.length >= MAX_HANDED_PATHS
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
          v-if="voiceActive && !aside"
          type="button"
          class="voice-cancel"
          title="Stop and discard what was heard"
          data-cy="voice-cancel"
          @click="cancelVoice()"
        >
          Cancel
        </button>
        <DictationControl
          v-if="composer.voice.supported || composer.dictation"
          ref="control"
          :state="dictation.state.value"
          :own="composer.voice.supported"
          :listening="voicePhase === 'listening'"
          :disabled="
            !canType || recording.failure !== null || (voiceActive && voicePhase !== 'listening')
          "
          :locked="voiceActive"
          :round="aside"
          @press="voicePhase === 'listening' ? voice.stop() : dictate()"
          @look="dictation.read()"
          @choose="(plugin) => dictation.choose(plugin)"
        />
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
            Queue <kbd v-if="!touch">{{ sendKey }}</kbd>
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
              ? `Stop instead of answering — ${A_STOP_ASKS_THE_TURN}${stopKey}`
              : props.stopUnanswered !== null
                ? `${props.stopUnanswered}${stopKey}`
                : `Stop — ${A_STOP_ASKS_THE_TURN}${stopKey}`
          "
          data-cy="interrupt-session"
          @click="emit('interrupt')"
        >
          <svg class="icon"><use href="#i-square" /></svg>
          <template v-if="touch">Stop</template>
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
          <template v-if="touch">{{ sendLabel }}</template>
        </button>
      </div>
    </form>

    <!-- The foot keeps launch feedback and its cancel control together. -->
    <div class="composer-foot">
      <!-- While listening the lit mic and its countdown say it; the words stay for a screen reader. -->
      <p
        v-if="voiceActive && !aside"
        class="voice-status"
        :class="{ 'bb-only-for-a-reader': voicePhase === 'listening' }"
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
        v-if="
          (props.awaitingSend || blockedWords === null) &&
          !aside &&
          !onlyKeys &&
          !queueHintInPlaceholder
        "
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
          <template v-if="text.trim()">Not sent yet · Answer above first. </template>
          <template v-if="canInterrupt && !touch"><strong>Esc</strong> stops the agent.</template>
        </template>
        <!-- Words typed during a turn stay in the box until Queue or Stop and send; the keys and
             what each press does are in the buttons' titles. -->
        <template v-else-if="busyChoices"
          >Not sent yet · Queue sends it
          {{ everyoneIsPaused ? 'after Resume' : `when ${who} finishes` }}</template
        >
        <!-- ⚠️ **Both halves of this sentence are about a TURN** — Escape is bound by
             `ConversationPane` and nowhere else, and there has to be a turn to queue behind. 102
             found it lit on the launcher and gated it on a descriptor; `starting` is now a state of
             its own and cannot reach this branch at all. -->
        <!-- R83: the Stop press joins the standing ask. -->
        <template
          v-else-if="state === 'busy' && props.interruptible && props.stopUnanswered !== null"
        >
          <template v-if="phoneRow">{{ props.stopUnanswered }}.</template>
          <template v-else-if="touch"
            >{{ props.stopUnanswered }}. Type to queue a message.</template
          >
          <template v-else>
            {{ props.stopUnanswered }}. <strong>Esc</strong> is Stop; type to queue a message.
          </template>
        </template>
        <!-- R43's words describe Stop and D-010's words describe queueing. -->
        <template v-else-if="state === 'busy' && props.interruptible">
          <template v-if="touch">{{ who }} is working — type to queue a message.</template>
          <template v-else>
            {{ who }} is working — type to queue a message. <strong>Esc</strong> is Stop:
            {{ A_STOP_ASKS_THE_TURN }}.
          </template>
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

      <!-- Keep cancel-launch distinct from interrupt-session. The latter means a
           turn is running. -->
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
