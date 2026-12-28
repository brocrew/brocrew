<script setup lang="ts">
import { followLaunchChanges } from './follow-launch-changes'
import { createAgentStore } from '../lib/agent-store'
import type { WhatEachConversationIsWaitingOn } from '../../../shared/task-contracts'
import { heldStandingWord, theWorkIn } from '../lib/conversation-waits'
import type { ClientAgentApi } from '../../../shared/client-agent-api'
import { startConversation } from '../lib/start-conversation'
import { useLaunchProvider } from '../composables/useLaunchProvider'
import { useFirstConversationChoice } from '../composables/useFirstConversationChoice'
import { useModelLists } from '../composables/useModelLists'
import ErrorDetails from '../components/ErrorDetails.vue'
import LaunchChoicesStatus from '../components/LaunchChoicesStatus.vue'

import {
  computed,
  onMounted,
  onUnmounted,
  provide,
  ref,
  shallowReactive,
  shallowRef,
  watch,
  watchEffect,
} from 'vue'
import { PHONE_CLIENT, phoneClient, type PhoneMessageOnItsWay } from '../client-provider/phone'
import type { SavedDrafts } from '../../../shared/saved-drafts'
import NewConversation from '../components/NewConversation.vue'
import SessionHeader from '../components/SessionHeader.vue'
import { LAUNCHER_FACETS } from '../lib/new-conversation-props'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import type {
  ConversationStartChoice,
  CreateSessionInput,
  ProviderCapabilityMap,
} from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'
import ConversationPane from '../components/ConversationPane.vue'
import IconSprite from '../components/IconSprite.vue'
import MessageLinks from '../components/MessageLinks.vue'
import { createMessageLinkResolver } from '../lib/runtime-message-links'
import type { ResolvedMessageLink } from '../lib/message-links'
import WaitingOnYou from '../components/WaitingOnYou.vue'
import { couldNotCheck } from '../lib/taking-over'
import { listedNowhereElse, waitingOnYouCards, type CardPress } from '../lib/attention'
import { owedSummary } from '../lib/owed-here'
import { screenFacts } from '../composables/useWhoCalledWhom'
import { useRailRows } from '../composables/useRailRows'
import { sharedAtWork } from '../composables/useUsageDoors'
import { useQueueAnswers } from '../composables/useQueueAnswers'
import { useQueueReading } from '../composables/useQueueReading'
import { provideConversationStars } from '../composables/useConversationStars'
import { libraryConversationTitle } from '../lib/conversation-row'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { applyReading } from '../lib/window-theme'
import { OPENS_BESIDE } from '../lib/shown-files'
import { SENT_PICTURE_URL } from '../lib/sent-pictures'
import { usePersonsQueue, type PersonsQueueDoors } from '../lib/persons-queue'
import { useMinuteClock } from '../composables/useMinuteClock'
import {
  followSavedTitles,
  useConversationIdentities,
} from '../composables/useConversationIdentities'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { createSessionStore, type SendIntent, type SessionStore } from '../lib/session-store'
import type { SessionSnapshot } from '../lib/session-store-contract'
import { drawnWhileNothingRanIt, readableError } from '../lib/session-record'
import {
  createDraftBook,
  draftSlot,
  joiningTheBox,
  sendPastTheBox,
  takenOutOfTheBox,
} from '../lib/drafts'
import { draftsToSave, restoreDrafts, withCardDrafts } from '../lib/kept-drafts'
import { createSendAfterAttaching } from '../lib/send-after-attaching'
import { sendFromConversation } from '../lib/send-from-conversation'
import { closeWorkThrough } from '../lib/close-work'
import { takeBackThrough } from '../lib/take-back'
import PhoneCompanion from './PhoneCompanion.vue'

const wire = phoneClient()
provide(PHONE_CLIENT, wire.client)
const { sessions } = wire.client
const { recordRows: starredEntries, refresh: refreshStars } = provideConversationStars(sessions)
const persons = usePersonsQueue()
/** Why the phone has no link to the Mac, or null while it has one. */
const linkError = ref<string | null>(null)
const connected = ref(false)
/**
 * No link for longer than a computer that is there takes, so scanning again may be what helps. The
 * page can't tell a BroCrew that was restarted from one that is asleep.
 */
const staysAway = ref(false)
const conversationWaits = shallowRef<WhatEachConversationIsWaitingOn | null>(null)
const pressed = ref(new Map<string, CardPress>())
const nameOf = (slug: string) => agentName(slug, agentStore.identities.value?.identities ?? null)
// A part a read leaves out keeps its last answer, as on the desktop.
const queueReading = useQueueReading()
const { pendingCards, decided, escalated, lastLookAnswered, queueLooked } = queueReading
const selected = ref<string | null>(null)
const companion = ref<InstanceType<typeof PhoneCompanion> | null>(null)
const conversationStore = shallowRef<SessionStore | null>(null)
const live = computed(() => conversationStore.value?.live.value ?? [])
const needsYou = computed(() =>
  waitingOnYouCards(
    live.value,
    (record) => {
      const state = listed.value.find((row) => row.sessionId === record.sessionId)?.state
      return heldStandingWord(record, state, conversationWaits.value)
    },
    pendingCards.value,
    (sessionId) => conversationStore.value?.get(sessionId),
    pressed.value,
    nameOf,
  ),
)
const waitingHere = computed(() => listedNowhereElse(needsYou.value))
// The same summary the desktop hands Waiting on you, so the bottom tab counts what the page shows.
const homeNeedsYou = computed(() =>
  owedSummary(persons, agentStore.identities.value, waitingHere.value, null),
)
const notice = ref<string | null>(null)
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string): void {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = null), 2600)
}
const active = computed(() =>
  selected.value ? conversationStore.value?.get(selected.value) : null,
)
/**
 * Why a press made before the phone linked again did not go, by conversation. Each link starts a
 * fresh store, so the record that sent it is gone; the one drawn in its place says it.
 */
const saidLate = shallowReactive(new Map<string, string>())
watchEffect(() => {
  const record = active.value
  const said = connected.value && record?.meta ? saidLate.get(record.sessionId) : undefined
  if (!record || said === undefined) return
  saidLate.delete(record.sessionId)
  conversationStore.value?.noteSessionFailure(record.sessionId, said)
})
async function pressIn<T>(
  sessionId: string,
  press: (store: SessionStore) => Promise<T>,
  refusal: (result: T, record: SessionSnapshot | null) => string | null = (_, record) =>
    record?.error ?? null,
): Promise<T | undefined> {
  const store = conversationStore.value
  if (!store) return undefined
  const record = store.get(sessionId)
  const result = await press(store)
  const said = refusal(result, record)
  if (conversationStore.value !== store && said !== null) saidLate.set(sessionId, said)
  return result
}
provide(OPENS_BESIDE, wire.openNamed)
provide(SENT_PICTURE_URL, (...place) => wire.sentPictureUrl(active.value!.sessionId, ...place))
const savedTitles = followSavedTitles()
const identityRevision = savedTitles.revision
const selectedIdentityIds = computed(() => (selected.value ? [selected.value] : []))
const conversationIdentities = useConversationIdentities(
  selectedIdentityIds,
  () => wire.client.screen.readConversationIdentities,
  () => identityRevision.value,
)
const selectedIdentity = computed(() =>
  selected.value ? conversationIdentities.value.get(selected.value) : null,
)
const stopHearingIdentityEvents = sessions.onEvent(savedTitles.heardEvent)
// The listing carries every listed conversation's saved title, so it is read again too.
watch(identityRevision, () => void refresh())
const drafts = createDraftBook()
const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
const agentStore = createAgentStore(wire.client.agents as ClientAgentApi)
const identities = agentStore.identities
const starting = ref(false)
const newDraft = draftSlot(null)
/**
 * What is typed and not sent, kept by this tab for when the phone's browser loads the page again.
 * The tab's own storage is not shared with another workspace's page or another tab.
 */
interface KeptWords extends SavedDrafts {
  messages: PhoneMessageOnItsWay[]
}
const KEPT_WORDS = 'brocrew.phone.words'
const typed = withCardDrafts(drafts, persons)
bringBackTheWords(sessionStorage.getItem(KEPT_WORDS))
watch(
  () =>
    JSON.stringify({
      drafts: draftsToSave(typed).drafts,
      messages: wire.messagesOnTheirWay(),
    } satisfies KeptWords),
  (words) => sessionStorage.setItem(KEPT_WORDS, words),
)
function bringBackTheWords(words: string | null): void {
  if (words === null) return
  const kept = JSON.parse(words) as KeptWords
  restoreDrafts(typed, kept)
  // One that was on its way is still being sent until the Mac says what became of it.
  for (const sessionId of new Set(kept.messages.map((message) => message.sessionId))) {
    const messages = kept.messages.filter((message) => message.sessionId === sessionId)
    void drafts.send(draftSlot(sessionId), async () => {
      await Promise.all(messages.map(settle))
      // Each that went has left the box already.
      return false
    })
  }
}
async function settle(message: PhoneMessageOnItsWay): Promise<void> {
  const { went, said } = await wire.whatBecameOf(message)
  if (said !== null) saidLate.set(message.sessionId, said)
  if (!went) return
  const slot = draftSlot(message.sessionId)
  drafts.write(slot, takenOutOfTheBox(drafts.read(slot), message.text))
  const sent = new Set(message.attachments.map((file) => file.path))
  drafts.paths.write(
    slot,
    drafts.paths.read(slot).filter((file) => !sent.has(file.path)),
  )
}
const modelLists = useModelLists(wire.client)
const firstChoice = useFirstConversationChoice(active, modelLists)
const stopLaunchChanges = followLaunchChanges(wire.client, modelLists)
const programs = ref(null)
const settingsError = agentStore.loadError
const {
  provider: defaultProvider,
  readiness,
  resolving,
  error: choiceError,
  retry: readChoices,
} = useLaunchProvider(modelLists, choices, programs, { enabled: () => connected.value })
const refreshIdentities = (): Promise<void> => agentStore.load()
const capabilities = shallowRef<ProviderCapabilityMap | null>(null)
async function readCapabilities(): Promise<void> {
  // The start page works without them; the next link asks again.
  capabilities.value = await wire.client.screen.capabilities().catch(() => capabilities.value)
}

/** How often New was pressed: the page is the same one when it is pressed there again. */
let newPressed = 0
function newConversation(): void {
  newPressed += 1
  choices.value = { ...NO_LAUNCH_CHOICES }
  void readChoices()
}
async function start(
  input: CreateSessionInput,
  text: string,
  attachments: HandedPath[],
): Promise<void> {
  const store = conversationStore.value
  if (!store) return
  starting.value = true
  const pressed = newPressed
  const chosen = choices.value
  let went = null as SessionSnapshot | null
  try {
    await drafts.sendFromPage(newDraft, async (opened) => {
      const accepted = await startConversation(store, input, text, attachments, {
        door: 'front-door',
        approvalChosen: identities.value?.defaultApprovalModeChosen,
        saveApproval: (mode) => agentStore.setApprovalDefault(mode),
        opened(id) {
          opened(id)
          starting.value = false
          went = store.get(id)
          // Somebody who has gone elsewhere meanwhile stays there.
          if (companion.value?.screen === 'new' && pressed === newPressed) {
            selected.value = id
            if (conversationStore.value !== store) void conversationStore.value?.look(id)
            companion.value.showConversation(id)
          }
          // What was picked since is for the next conversation.
          if (choices.value === chosen) choices.value = { ...NO_LAUNCH_CHOICES }
          void refreshIdentities()
          void modelLists.reread(input.provider)
        },
        restore(id, returned, paths) {
          drafts.write(draftSlot(id), joiningTheBox(drafts.read(draftSlot(id)), returned))
          drafts.paths.handing(draftSlot(id)).stage(paths)
        },
      })
      // The phone linked again meanwhile: what this store has to say, the fresh one says.
      const now = conversationStore.value
      if (now === null || now === store) return accepted
      const said = went === null ? store.launchError.value : went.error
      if (said === null) return accepted
      if (went === null) now.noteLaunchFailure(said)
      else saidLate.set(went.sessionId, said)
      return accepted
    })
  } finally {
    starting.value = false
  }
}
const draftKey = computed(() => draftSlot(selected.value))
let socket: WebSocket | undefined
const isCurrentOpen = (readingFrom: WebSocket | undefined): readingFrom is WebSocket =>
  readingFrom === socket && readingFrom?.readyState === WebSocket.OPEN
let stopped = false
/** The computer took this phone's code, now or before this page was loaded. */
let paired = false
/** An attempt given up because the phone is back, until its end is heard and the next begins. */
let dropped: WebSocket | null = null
let retry = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
const STAYS_AWAY_AFTER_MS = 20_000
let awayTimer: ReturnType<typeof setTimeout> | undefined
/** Counts from the moment the link is lost, and anew each time the phone is looked at again. */
function countTheWait(): void {
  staysAway.value = false
  clearTimeout(awayTimer)
  awayTimer = setTimeout(() => (staysAway.value = true), STAYS_AWAY_AFTER_MS)
}
// The last delay repeats while the page is open, so the phone finds the Mac when it is back.
const retryDelays = [0, 500, 1_000, 2_000, 5_000]

const minute = useMinuteClock()
/** The time now, for what says how long ago something was; whatever reads it is drawn again each minute. */
const now = (): number => Math.max(minute.value, Date.now())
/**
 * The Mac's rail's own list, read and drawn the way the rail reads and draws it: its rows, its
 * order and its words, and the agents open that Status counts. The phone speaks as the Mac's
 * window, so what that window holds is held here.
 */
const {
  listed,
  rows: railRows,
  coverageComplete,
  initialRecent,
  looked,
  listError,
  hearStates,
  refreshListed,
} = useRailRows(
  {
    get open() {
      return live.value
    },
    get providerBlocks() {
      return conversationStore.value?.providerBlocks
    },
    get onScreen() {
      return active.value ?? null
    },
    get agents() {
      return identities.value
    },
    workspaceFolder: null,
    get waiting() {
      return conversationWaits.value
    },
    speaksAsTheWindow: true,
  },
  () => (connected.value ? sessions : null),
  minute,
)
onUnmounted(() => screenFacts().release())
screenFacts().update({
  goTo: (conversation) => void open(conversation),
  readAtWork: () => {
    const store = conversationStore.value
    if (store) void sharedAtWork(store, screenFacts())()
  },
})
const activeListed = computed(() => listed.value.find((row) => row.sessionId === selected.value))
const starredTitle = computed(() => {
  const entry = selected.value === null ? undefined : starredEntries.value?.get(selected.value)
  return entry && !activeListed.value ? libraryConversationTitle(entry) : undefined
})

const resolveFromTheMac = createMessageLinkResolver(wire.client.sessions)
/** A destination the phone has no place for, such as an agent's page, reads as unavailable here. */
async function resolveMessageLink(target: string): Promise<ResolvedMessageLink> {
  const answer = await resolveFromTheMac(target)
  return answer.opens === null || 'sessionId' in answer.opens
    ? answer
    : { ...answer, state: 'unavailable', opens: null }
}
const placeHere = () => `${companion.value?.screen}|${selected.value}`
/** A link opens the conversation it names, as a row does; the phone has no other place to open. */
function pressMessageLink(): (answer: ResolvedMessageLink) => Promise<boolean> {
  const from = placeHere()
  return async (answer) =>
    answer.opens !== null && 'sessionId' in answer.opens && open(answer.opens.sessionId, from)
}

/**
 * Opens a conversation; whether the Mac handed it over. A row shows it at once. A link keeps what
 * is on screen, its own button included, until the conversation is handed over. Once the person
 * has moved on from where they pressed it, it neither claims the conversation nor opens it.
 */
async function open(id: string, pressedAt?: string): Promise<boolean> {
  const store = conversationStore.value
  if (!store || (pressedAt !== undefined && placeHere() !== pressedAt)) return false
  if (pressedAt === undefined) {
    selected.value = id
    companion.value?.showConversation(id)
  }
  const opened = await store.look(id)
  if (pressedAt === undefined) {
    if (selected.value === id) selected.value = opened
    return opened !== null
  }
  if (opened === null || placeHere() !== pressedAt) return false
  selected.value = opened
  companion.value?.showConversation(opened)
  return true
}

async function loadOlderForActive(): Promise<void> {
  const id = active.value?.sessionId
  if (id) await conversationStore.value?.loadOlder(id)
}

async function jumpToLatestForActive(): Promise<void> {
  const id = active.value?.sessionId
  if (id) await conversationStore.value?.jumpToLatest(id)
}

async function send(
  text: string,
  intent: SendIntent,
  attachments: HandedPath[],
  sessionId = selected.value,
  choice?: ConversationStartChoice,
): Promise<void> {
  const store = conversationStore.value
  if (!sessionId || !store) return
  // A queued message stays in the box until the Mac has it: a lost connection can hold the answer.
  await drafts.send(draftSlot(sessionId), () =>
    submitTo(store, sessionId, text, intent, attachments, choice),
  )
}

async function submitTo(
  store: SessionStore,
  sessionId: string,
  text: string,
  intent: SendIntent,
  attachments: HandedPath[],
  choice?: ConversationStartChoice,
): Promise<boolean> {
  const sent = await pressIn(sessionId, () =>
    sendFromConversation(store, sessionId, text, intent, attachments, {
      firstChoice,
      choice,
      async continueIt(pair) {
        const came = await store.startAndSend(sessionId, text, attachments, pair)
        if (selected.value === sessionId && came?.tookItsPlace && came.openHere) {
          selected.value = came.tookItsPlace
          if (conversationStore.value !== store)
            void conversationStore.value?.look(came.tookItsPlace)
        }
        return came?.sent ?? false
      },
    }),
  )
  return sent ?? false
}

/** A suggested answer pressed under a message. */
async function sendAnswer(text: string, intent: SendIntent): Promise<void> {
  const store = conversationStore.value
  const id = selected.value
  if (!id || !store) return
  await sendPastTheBox(drafts, draftSlot(id), text, () => submitTo(store, id, text, intent, []))
}

async function checkStatus(sessionId: string): Promise<void> {
  const store = conversationStore.value
  if (store && (await store.look(sessionId, 'check-status')) === null)
    say(couldNotCheck(store.lookError.value))
}

function stop(sessionId: string): Promise<void> {
  return pressIn(sessionId, async (store) => {
    if (store.isLaunching(sessionId)) await store.cancelLaunch(sessionId)
    else await store.interrupt(sessionId)
  })
}

/** Waiting messages on their way back: a second tap meanwhile asks for nothing more. */
const takingBack = new Set<string>()
async function takeBack(
  sessionId: string,
  messageId: string,
  how: 'cancelQueuedMessage' | 'takeBackAndStop',
): Promise<void> {
  if (takingBack.has(messageId)) return
  takingBack.add(messageId)
  await pressIn(sessionId, (store) => store[how](sessionId, messageId))
  takingBack.delete(messageId)
}

const sendAfterAttaching = computed(() =>
  createSendAfterAttaching(drafts, () => firstChoice.choiceFor(active.value ?? null), send),
)

const {
  queueFacts,
  settleFromTheQueue,
  answerFromTheQueue,
  decideFromOverview,
  answerTodoFromTheQueue,
} = useQueueAnswers({
  store: () => conversationStore.value,
  needsYou,
  pendingCards,
  decided,
  escalated,
  pressed,
  lastLookAnswered,
  nameOf,
  look: () => refresh(),
  say,
})

/** Every door. Required, so a press the queue gains is not drawn here with nothing behind it. */
const doors: Required<PersonsQueueDoors> = {
  openFile(kept) {
    const why = wire.openFile({ kept })
    if (why !== null) say(why)
  },
  travel: (row) => open(row.sessionId),
  takeOver: (row) => open(row.sessionId),
  open,
  settle: settleFromTheQueue,
  answer: answerFromTheQueue,
  answerTodo: (sessionId, request, done, note) =>
    answerTodoFromTheQueue(() => sessions.answerAction({ sessionId, request, done, note })).catch(
      readableError,
    ),
  async move(row, decision) {
    const store = conversationStore.value
    const result = await store?.decideMoveRequest(row.sessionId, row.requestId, decision)
    void refresh()
    return result?.outcome === 'refused' ? result.reason : null
  },
  async decideInstruction(askId, approve) {
    const ack = await agentStore.decideInstruction(askId, approve)
    if (ack.outcome === 'refused') say(ack.reason)
    void refresh()
  },
  async handBack(piece) {
    const said = await takeBackThrough(() => wire.client.screen.takeBackWork({ piece }))
    void refresh()
    return said
  },
  async closeWork(piece) {
    const said = await closeWorkThrough(() => wire.client.screen.closeWork({ piece }))
    void refresh()
    return said
  },
  decideMcpServerRequest: (requestId, approve) =>
    wire
      .decideMcpServerRequest(requestId, approve)
      .catch((cause) => ({ outcome: 'refused', reason: readableError(cause), stillOpen: true })),
}

const refreshWork = oneReadAtATime(async () => {
  const readingFrom = socket
  const store = conversationStore.value
  if (!isCurrentOpen(readingFrom) || !store) return
  const waits = await store.whatEachConversationIsWaitingOn()
  if (!isCurrentOpen(readingFrom)) return
  if (waits !== null) conversationWaits.value = waits
})

const refreshQueue = oneReadAtATime(async () => {
  const readingFrom = socket
  const store = conversationStore.value
  if (!isCurrentOpen(readingFrom) || !store) return
  const queue = await store.personsQueue()
  if (!isCurrentOpen(readingFrom)) return
  queueReading.take(queue !== null && !('refused' in queue) ? queue : null)
  queueLooked.value = true
})

function refresh(): Promise<void> {
  void refreshListed()
  return refreshQueue()
}
watchEffect(() => {
  if (!queueLooked.value) return
  persons.supply(
    escalated.value,
    decided.value,
    { ...queueFacts.value, now: now(), looked: true },
    doors,
    undefined,
    ...queueReading.lists(nameOf),
  )
})
// The phone wears the Mac's theme. Its pictures load through the link, so each new link reads it
// again; an unreadable answer keeps what is on.
const followTheme = oneReadAtATime(async () => {
  const reading = await wire.readTheme().catch(() => null)
  if (reading) applyReading(reading, undefined, wire.themeFileUrl)
})
function connect(): void {
  if (stopped || (socket && socket.readyState < WebSocket.CLOSING)) return
  clearTimeout(retryTimer)
  connected.value = false
  const next = wire.subscribe({
    ready: () => {
      connected.value = true
      linkError.value = null
      staysAway.value = false
      clearTimeout(awayTimer)
      paired = true
      retry = 0
      const showing = selected.value
      // One the phone held is taken back, as his tap took it: a new window lets go of it. So is one
      // drawn while nothing ran it, which may have started while the phone was away.
      const shown = showing === null ? null : (conversationStore.value?.get(showing) ?? null)
      const takes = shown !== null && (shown.phase === 'open' || drawnWhileNothingRanIt(shown))
      conversationStore.value?.dispose()
      const freshStore = createSessionStore(sessions as ClientSessionApi)
      conversationStore.value = freshStore
      screenFacts().update({ heldMessages: freshStore.heldMessages })
      if (showing !== null)
        void freshStore.look(showing, takes ? 'press' : 'again').then((restored) => {
          if (socket === next && selected.value === showing) selected.value = restored
        })
      void refresh()
      void refreshWork()
      void refreshStars()
      void refreshIdentities()
      void readCapabilities()
      savedTitles.connectedAgain()
      void readChoices()
      void followTheme()
    },
    theme: () => void followTheme(),
    isCurrent: () => socket === next,
    moved: (message) => {
      savedTitles.heardChange(message.what)
      if (message.what === 'work') void refreshWork()
      // The list names each conversation's work and agent, so the rail reads it again for both.
      if (message.what === 'work' || message.what === 'agents') void refreshListed()
      if (message.what === 'persons' || message.what === 'conversations') void refresh()
      if (message.what === 'persons') conversationStore.value?.heldMessages.mayHaveMoved()
      if (message.what === 'conversations' || message.what === 'starred-conversations')
        void refreshStars()
      if (message.what === 'agents') void refreshIdentities()
    },
    states: (message) => {
      conversationStore.value?.hearProviderStates(message)
      hearStates(message)
    },
    closed: () => {
      if (socket !== next) return
      dropped = null
      if (connected.value) countTheWait()
      connected.value = false
      linkError.value = 'Connection lost.'
      if (!paired) {
        staysAway.value = true
        return
      }
      retryTimer = setTimeout(connect, retryDelays[Math.min(retry, retryDelays.length - 1)])
      retry += 1
    },
  })
  socket = next
}
function wake(): void {
  wire.wentOn()
  retry = 0
  // One still opening began while the phone was away and may hang until it is given up. The next
  // begins once it is closed: a browser lets a second one to the same place wait for the first.
  if (paired && socket?.readyState === WebSocket.CONNECTING) {
    dropped = socket
    socket.close()
  }
  if (!connected.value && paired) countTheWait()
  if (dropped === null) connect()
}
const onVisible = (): void => {
  if (document.visibilityState === 'visible') wake()
}
onMounted(async () => {
  try {
    if (await wire.scan()) {
      paired = true
      countTheWait()
      connect()
    } else linkError.value = 'Could not pair with your computer.'
  } catch (error) {
    linkError.value = readableError(error)
  }
  staysAway.value = linkError.value !== null
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => {
  stopped = true
  stopLaunchChanges()
  stopHearingIdentityEvents()
  clearTimeout(retryTimer)
  clearTimeout(awayTimer)
  window.removeEventListener('online', wake)
  document.removeEventListener('visibilitychange', onVisible)
  socket?.close()
  conversationStore.value?.dispose()
  clearTimeout(noticeTimer)
  persons.forget()
})
</script>

<template>
  <MessageLinks :resolve="resolveMessageLink" :press="pressMessageLink" :scope="selected ?? ''">
    <IconSprite />
    <PhoneCompanion
      ref="companion"
      mac="Computer"
      :connected="connected"
      :stays-away="staysAway"
      :coverage-complete="coverageComplete"
      :minute="minute"
      :conversations="looked || initialRecent.length > 0 ? railRows : null"
      :initial-recent="initialRecent"
      :conversation-error="linkError ?? listError"
      :starred-entries="starredEntries"
      :conversation="selected"
      :conversation-ready="!!active?.meta"
      :waiting-count="homeNeedsYou.total"
      :waiting-partial="homeNeedsYou.unread"
      :agents="identities"
      :read-identities="wire.client.screen.readConversationIdentities"
      :identity-revision="identityRevision"
      :notice="notice"
      @open="(id) => open(id)"
      @new="newConversation"
    >
      <template #waiting>
        <WaitingOnYou
          stack
          :clock="now()"
          :needs-you="waitingHere"
          :attention="homeNeedsYou"
          :agents="agentStore.identities.value"
          @decide="decideFromOverview"
          @open-request="(request) => open(request.sessionId)"
          @open-agent="say('Set up a provider on your computer.')"
        />
      </template>
      <template #heading="{ back }">
        <!-- The conversation's light zone, which the form and every conversation header sit in. -->
        <div data-chat-theme="light">
          <SessionHeader
            compact
            :go-back="back"
            :session="null"
            :status="null"
            :facets="LAUNCHER_FACETS"
            :starting="starting || resolving"
          />
        </div>
      </template>
      <template #new>
        <LaunchChoicesStatus
          class="phone-empty"
          :loading="
            (defaultProvider === null || identities === null) && !choiceError && !settingsError
          "
          :error="choiceError ? 'Could not read launch choices.' : null"
          @retry="readChoices"
        >
          <ErrorDetails v-if="choiceError" :detail="choiceError" />
        </LaunchChoicesStatus>
        <p v-if="settingsError" class="phone-empty" role="alert">
          Could not read launch settings.
          <button type="button" @click="refreshIdentities">Try again</button>
          <ErrorDetails :detail="settingsError" />
        </p>
        <NewConversation
          v-if="defaultProvider !== null && identities !== null"
          touch
          :busy="(connected && (starting || resolving)) || choiceError !== null"
          :error="conversationStore?.launchError.value ?? null"
          :refused-as="conversationStore?.launchRefusal.value ?? null"
          :error-detail="conversationStore?.launchDetail.value ?? null"
          :draft="drafts.read(newDraft)"
          :handing="drafts.paths.handing(newDraft)"
          :default-provider="defaultProvider"
          :provider-readiness="readiness"
          :lists="modelLists"
          :default-approval-mode="identities?.defaultApprovalMode ?? null"
          :approval-default-chosen="identities?.defaultApprovalModeChosen"
          :capabilities="capabilities"
          :choices="choices"
          :submit="start"
          @update:choices="choices = $event"
          @update:draft="drafts.write(newDraft, $event)"
          @cancel="conversationStore?.cancelLaunch()"
          @open-providers="say('Set up a provider on your computer.')"
        />
      </template>
      <template #conversation="{ back }">
        <ConversationPane
          v-if="active?.meta && conversationStore"
          :record="active"
          :desktop-actions="false"
          :go-back="back"
          :inactive="!connected"
          :named="activeListed?.named"
          :identity="selectedIdentity"
          :fallback-title="starredTitle"
          :listed-state="activeListed?.state"
          :held-work="theWorkIn(conversationWaits, active.sessionId)"
          :identities="identities?.identities"
          touch
          :drawer-open="false"
          drawer-tab="info"
          :capabilities="null"
          :draft="drafts.read(draftKey)"
          :handing="drafts.paths.handing(draftKey)"
          :awaiting-send="connected && drafts.awaitingSend(draftKey)"
          :first-message="drafts.firstMessage(draftKey)"
          :cwd="active.meta.cwd"
          :launching="conversationStore.isLaunching(active.sessionId)"
          :first-model-picker="firstChoice.picker.value"
          :on-load-older="loadOlderForActive"
          :on-jump-to-latest="jumpToLatestForActive"
          :submit="send"
          :send-away="sendAfterAttaching"
          @send="sendAnswer"
          @update:draft="(text) => drafts.write(draftKey, text)"
          @interrupt="stop(active.sessionId)"
          @check-status="checkStatus(active.sessionId)"
          @cancel-queued="(id) => takeBack(active!.sessionId, id, 'cancelQueuedMessage')"
          @stop-queued="(id) => takeBack(active!.sessionId, id, 'takeBackAndStop')"
          @open-conversation="(id) => open(id)"
          @take-it-over="open(active.sessionId)"
          @decide="
            (id, permission, ordinal) =>
              pressIn(active!.sessionId, (store) =>
                store.respondPermission(active!.sessionId, id, permission, ordinal),
              )
          "
          @respond="
            (id, userInput, ordinal) =>
              pressIn(active!.sessionId, (store) =>
                store.respondUserInput(active!.sessionId, id, userInput, ordinal),
              )
          "
          @move="
            (id, decision) =>
              pressIn(
                active!.sessionId,
                (store) => store.decideMoveRequest(active!.sessionId, id, decision),
                (ack) => (ack.outcome === 'refused' ? ack.reason : null),
              )
          "
        />
      </template>
    </PhoneCompanion>
  </MessageLinks>
</template>
