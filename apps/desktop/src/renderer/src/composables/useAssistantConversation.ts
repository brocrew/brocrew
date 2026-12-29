import { computed, inject, onMounted, provide, ref, watch, type InjectionKey, type Ref } from 'vue'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { PermissionDecision } from '../../../shared/runtime-ipc'
import { assistantDraftSlot, assistantOfSlot } from '../../../shared/saved-drafts'
import { activityLine, activityWords } from '../lib/agent-state'
import { draftKey, joiningTheBox, type DraftBook } from '../lib/drafts'
import type { SendIntent, SessionStore } from '../lib/session-store'
import { everyResourceAReportNames } from '../lib/the-document-a-report-names'
import {
  isAwaitingAnswer,
  type AssistantItem,
  type PermissionItem,
  type TranscriptItem,
  type UserInputItem,
} from '../lib/transcript'
import { useAssistantTimes } from './useAssistantTimes'

/** Which conversation is the person's assistant, for the menu a person chooses it in. */
interface AssistantChoice {
  readonly sessionId: Readonly<Ref<string | null>>
  choose(sessionId: string | null): Promise<void>
}
const ASSISTANT: InjectionKey<AssistantChoice> = Symbol("the person's assistant")
export const useAssistantChoice = (): AssistantChoice | null => inject(ASSISTANT, null)

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}…`

type Card = (PermissionItem | UserInputItem) & Pick<TranscriptItem, 'ordinal'>
/** A card open for the person here, not one another conversation answers. */
const isOpenCard = (item: TranscriptItem): item is Card =>
  (item.kind === 'permission' || item.kind === 'userInput') &&
  isAwaitingAnswer(item) &&
  item.routedTo === undefined

/** Begins a turn that the person did not: another agent's message or report, or the app's own. */
const comesFromOthers = (item: TranscriptItem): boolean =>
  item.kind === 'relayed' ||
  item.kind === 'workReport' ||
  item.kind === 'appNotice' ||
  item.kind === 'continuation'

/**
 * The conversation the person chose as their assistant, as the floating window shows it: what they
 * said to it there last, what it does now, its answer and its cards. Its program starts with the
 * window, and again as the person turns to it, so that their words don't wait for it.
 */
export function useAssistantConversation(options: {
  runtime: () => Pick<ClientScreenApi, 'assistantConversation' | 'chooseAssistant'>
  store: SessionStore
  drafts: DraftBook
  submitTo: (
    sessionId: string,
    text: string,
    intent: SendIntent,
    onScreen: string,
  ) => Promise<boolean>
  stopIt: (sessionId: string) => Promise<void>
  /** What the person sees now, in words. */
  onScreen: () => string
}) {
  const { runtime, store, drafts } = options
  /** Whom the person chose. */
  const chosen = ref<string | null>(null)
  /** Whom the window speaks to: the chosen one, once what was said to the one before is written down. */
  const sessionId = ref<string | null>(null)
  const isHearing = ref(false)
  const record = computed(() => (sessionId.value === null ? null : store.get(sessionId.value)))
  const items = computed(() => record.value?.control.items ?? [])

  /** Whether main has said which conversation it is. */
  const isKnown = ref(false)
  /** The conversations that took another's place as it started, by the one they replaced. */
  const tookThePlaceOf = new Map<string, string>()
  /** Its own, beside the page's draft: spoken words go by themselves only from an empty box. */
  const draft = computed({
    get: () => (sessionId.value === null ? '' : drafts.read(assistantDraftSlot(sessionId.value))),
    set: (words) => {
      if (sessionId.value !== null) drafts.write(assistantDraftSlot(sessionId.value), words)
    },
  })
  /** Where what is said into it is kept until it is text. */
  const handing = computed(() => drafts.paths.handing(assistantDraftSlot(sessionId.value ?? '')))
  // Words for a conversation that is no longer the assistant wait on that conversation's own page,
  // and so does a recording that did not become words.
  watch(
    () =>
      isKnown.value
        ? [...drafts.keys(), ...drafts.paths.recorded()].filter((slot) => {
            const id = assistantOfSlot(slot)
            return id !== null && id !== sessionId.value
          })
        : [],
    (left) => {
      for (const slot of left) {
        const id = assistantOfSlot(slot)!
        const next = tookThePlaceOf.get(id)
        const to = next === undefined ? draftKey(id) : assistantDraftSlot(next)
        drafts.paths.moveRecording(slot, to)
        if (drafts.read(slot) === '') continue
        drafts.write(to, joiningTheBox(drafts.read(to), drafts.read(slot)))
        drafts.write(slot, '')
      }
    },
  )

  let start: Promise<unknown> = Promise.resolve()
  /** Has its program running; one that can't start says why once there are words for it. */
  function getReady(): Promise<unknown> {
    const id = sessionId.value
    if (id !== null && !store.isLive(id) && !store.isLaunching(id)) start = store.resume(id)
    return start
  }

  /** Takes over what main says stands, and has its program running. */
  async function standsNow(now: string | null, words: string | null): Promise<void> {
    chosen.value = now
    if (isHearing.value)
      await new Promise<void>((done) => watch(isHearing, () => done(), { once: true }))
    if (chosen.value !== now) return
    isKnown.value = true
    if (now === sessionId.value) return
    sessionId.value = now
    said.value = words
    isRead.value = false
    await getReady()
  }
  async function readWhatStands(words: string | null = null): Promise<void> {
    try {
      const now = await runtime().assistantConversation()
      const before = chosen.value
      if (before !== null && now !== null && now !== before) tookThePlaceOf.set(before, now)
      await standsNow(now, words)
    } catch (cause) {
      console.warn('The assistant could not be read.', cause)
    }
  }
  onMounted(() => void readWhatStands())
  provide(ASSISTANT, {
    sessionId: chosen,
    async choose(id) {
      const now = await runtime().chooseAssistant({ sessionId: id })
      tookThePlaceOf.clear()
      await standsNow(now, null)
    },
  })
  /** A conversation that can't be read is not asked for again until the person speaks to it. */
  let cannotBeRead: string | null = null
  // A conversation that doesn't run is let go when the person leaves its page, or when it is deleted.
  watch(
    () => sessionId.value !== null && record.value === null,
    async (gone) => {
      if (!gone) return
      await readWhatStands()
      const id = sessionId.value
      if (id === null || record.value !== null || id === cannotBeRead) return
      cannotBeRead = id
      if ((await store.look(id, 'again')) !== null) cannotBeRead = null
    },
  )

  /** The last words sent from the window; the conversation's own line of them comes later. */
  const said = ref<string | null>(null)
  /** What the conversation ended with before them, or as the window started: all of that is old. */
  const after = ref<string | undefined>()
  /** Whether that is known: a conversation whose program couldn't start is read later. */
  const isRead = ref(false)
  const sending = ref(false)
  /** The person ended its work here and has said nothing to it since. */
  const isStopped = ref(false)
  /** The last time the person began to speak, it was at work. */
  const wasAtWork = ref(false)

  watch(
    () => !isRead.value && (record.value?.meta ?? null) !== null,
    (comes) => {
      if (!comes) return
      const last = items.value.reduce((at, item, now) => (item.kind === 'user' ? now : at), 0)
      const theirs = items.value[last]
      // The words that started its program are in what is read first, and are not old.
      const isNew = theirs?.kind === 'user' && theirs.text === said.value
      after.value = (isNew ? items.value.slice(0, last) : items.value).at(-1)?.id
      isRead.value = true
    },
  )

  const news = computed(() =>
    isRead.value
      ? items.value.slice(items.value.findIndex((item) => item.id === after.value) + 1)
      : [],
  )
  /** Where the person's last words stand in the news; -1 where there are none. */
  const heardAt = computed(() =>
    news.value.reduce((last, item, now) => (item.kind === 'user' ? now : last), -1),
  )
  /** What came since the person spoke; nothing while their words are still on the way. */
  const since = computed(() =>
    said.value !== null && heardAt.value === -1 ? [] : news.value.slice(heardAt.value + 1),
  )

  const answer = computed(
    () =>
      since.value
        .filter(
          (item): item is Extract<TranscriptItem, AssistantItem> =>
            item.kind === 'assistant' &&
            item.parentToolCallId === undefined &&
            (item.text !== '' || (item.shown?.length ?? 0) > 0),
        )
        .at(-1) ?? null,
  )
  const cards = computed(() => items.value.filter(isOpenCard))
  const starting = computed(
    () =>
      sessionId.value !== null &&
      (record.value?.phase === 'opening' || store.isLaunching(sessionId.value)),
  )
  const working = computed(() => record.value?.control.status === 'working')
  // A turn stopped while a card waited works on for a moment, until it ends.
  watch(
    () => record.value?.control.status,
    (now, before) => {
      if (now === 'working' && before !== 'waiting_permission') isStopped.value = false
    },
  )

  const askedNow = useAssistantTimes({
    isTaken: () => heardAt.value !== -1,
    isAnswering: () => heardAt.value !== -1 && since.value.some(({ kind }) => kind !== 'notice'),
    isAtRest: () =>
      !record.value || record.value.control.ended || record.value.control.status === 'idle',
  })

  async function stopTurn(): Promise<void> {
    if (sessionId.value === null) return
    wasAtWork.value = true
    isStopped.value = true
    await options.stopIt(sessionId.value)
    if (record.value?.error) isStopped.value = false
  }

  /** What it does now, or null while it waits for words or is already answering in them. */
  const doing = computed(() => {
    if (cards.value.length > 0) return null
    if (sending.value) return starting.value ? 'Starting…' : 'Sending…'
    if (!working.value || !record.value) return null
    const { control, phase } = record.value
    if (control.streamingId !== null) return null
    const line = activityLine({
      phase,
      status: control.status,
      activity: control.activity,
      streaming: false,
      liveness: record.value.meta?.liveness.state ?? null,
    })
    return sentence(line === null ? 'working' : activityWords(line))
  })

  /** Why the last words didn't go, or got no answer. */
  const trouble = computed(() => {
    if (sending.value || working.value || isStopped.value) return null
    if (record.value?.error) return record.value.error
    const last = since.value
      .filter((item) => item.kind === 'notice' || item === answer.value)
      .at(-1)
    return last?.kind === 'notice' && last.level !== 'info' ? last.text : null
  })

  async function sendTo(id: string, words: string, letGoAt?: number): Promise<boolean> {
    askedNow(letGoAt)
    said.value = words
    after.value = items.value.at(-1)?.id
    isRead.value = record.value !== null && record.value.meta !== null
    cannotBeRead = null
    sending.value = true
    isStopped.value = false
    let went = false
    try {
      await start.catch(() => null)
      // It hears them now, not after what it was doing.
      const intent = working.value ? 'interrupt' : 'now'
      went = await options.submitTo(id, words, intent, options.onScreen())
      // Another conversation may have taken its place as it started.
      if (went && record.value?.phase !== 'open') await readWhatStands(words)
      return went
    } finally {
      if (!went) said.value = null
      sending.value = false
    }
  }

  return {
    sessionId,
    record,
    /** The person's last words, until it wrote something that answers someone else. */
    said: computed(() => {
      const at = since.value.findIndex((item) => item === answer.value)
      if (since.value.slice(0, Math.max(at, 0)).some(comesFromOthers)) return null
      const item = news.value[heardAt.value]
      return item?.kind === 'user' ? item.text : said.value
    }),
    doing,
    answer,
    cards,
    trouble,
    /** What the person says now, or said last, ended its work. */
    hasStopped: computed(
      () => isStopped.value && wasAtWork.value && !working.value && cards.value.length === 0,
    ),
    /** The documents its links may open, as in the conversation itself. */
    documents: computed(() => everyResourceAReportNames(items.value, true)),

    getReady,
    draft,
    handing,
    isHearing,
    /**
     * The words leave the box at once and come back if they didn't go. Spoken ones say when the
     * person let go of the button.
     */
    async send(words: string, letGoAt?: number): Promise<void> {
      const id = sessionId.value
      if (id === null) return
      draft.value = ''
      await drafts.sendPastTheBox(assistantDraftSlot(id), words, () => sendTo(id, words, letGoAt))
    },
    /** Ends its turn, so that it hears what comes next at once; a card that waits stays. */
    async stop(): Promise<void> {
      wasAtWork.value = working.value
      if (working.value) await stopTurn()
    },
    /** Ends its turn also while a card waits, and the card with it. */
    stopTurn,
    /** One of the answers on a card ends its turn too. */
    decided(card: PermissionItem, decision: PermissionDecision): void {
      const stops = decision.outcome === 'cancel' && card.request.cancelStopsNothing !== true
      isStopped.value = wasAtWork.value = stops
    },
  }
}

export type AssistantConversation = ReturnType<typeof useAssistantConversation>
