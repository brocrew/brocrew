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

import { computed, onMounted, onUnmounted, provide, ref, shallowRef, watch, watchEffect } from 'vue'
import { PHONE_CLIENT, phoneClient } from '../client-provider/phone'
import NewConversation from '../components/NewConversation.vue'
import SessionHeader from '../components/SessionHeader.vue'
import { LAUNCHER_FACETS } from '../lib/new-conversation-props'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import type { ConversationStartChoice, CreateSessionInput } from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'
import ConversationPane from '../components/ConversationPane.vue'
import IconSprite from '../components/IconSprite.vue'
import MessageLinks from '../components/MessageLinks.vue'
import { createMessageLinkResolver } from '../lib/runtime-message-links'
import type { ResolvedMessageLink } from '../lib/message-links'
import WaitingOnYou from '../components/WaitingOnYou.vue'
import { listedNowhereElse, waitingOnYouCards, type CardPress } from '../lib/attention'
import { conversationList } from '../lib/conversation-list'
import { owedSummary } from '../lib/owed-here'
import { agentsOpen } from '../lib/agents-open'
import { railFacts, screenFacts } from '../composables/useWhoCalledWhom'
import { sharedAtWork } from '../composables/useUsageDoors'
import { useQueueAnswers } from '../composables/useQueueAnswers'
import { useQueueReading } from '../composables/useQueueReading'
import { provideConversationStars } from '../composables/useConversationStars'
import { libraryConversationTitle } from '../lib/conversation-row'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { applyReading } from '../lib/window-theme'
import { usePersonsQueue, type PersonsQueueDoors } from '../lib/persons-queue'
import { listedConversationRow } from '../lib/conversation-row-view'
import { providerLimitDisplay } from '../lib/provider-limit-status'
import { useMinuteClock } from '../composables/useMinuteClock'
import {
  followSavedTitles,
  useConversationIdentities,
} from '../composables/useConversationIdentities'
import type { ListingAnswer } from '../../../shared/listing-published'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { createSessionStore, type SendIntent, type SessionStore } from '../lib/session-store'
import { readableError } from '../lib/session-record'
import { createDraftBook, draftSlot, joiningTheBox } from '../lib/drafts'
import { createSendAfterAttaching } from '../lib/send-after-attaching'
import { sendFromConversation } from '../lib/send-from-conversation'
import PhoneCompanion from './PhoneCompanion.vue'

const wire = phoneClient()
provide(PHONE_CLIENT, wire.client)
const { sessions } = wire.client
const { recordRows: starredEntries, refresh: refreshStars } = provideConversationStars(sessions)
const persons = usePersonsQueue()
const listError = ref<string | null>(null)
const connected = ref(false)
const listing = shallowRef<Exclude<ListingAnswer, { refused: string }> | null>(null)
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
      const listed = rows.value?.find((row) => row.sessionId === record.sessionId)?.state
      return heldStandingWord(record, listed, conversationWaits.value)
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

function newConversation(): void {
  choices.value = { ...NO_LAUNCH_CHOICES }
  void readChoices()
}
async function start(
  input: CreateSessionInput,
  text: string,
  attachments: HandedPath[],
): Promise<void> {
  const store = conversationStore.value
  if (!store || !connected.value) return
  starting.value = true
  try {
    await drafts.send(newDraft, async () => {
      return startConversation(store, input, text, attachments, {
        door: 'front-door',
        approvalChosen: identities.value?.defaultApprovalModeChosen,
        saveApproval: (mode) => agentStore.setApprovalDefault(mode),
        opened(id) {
          selected.value = id
          companion.value?.showConversation(id)
          choices.value = { ...NO_LAUNCH_CHOICES }
          void refreshIdentities()
          void modelLists.reread(input.provider)
        },
        restore(id, returned, paths) {
          drafts.write(draftSlot(id), joiningTheBox(drafts.read(draftSlot(id)), returned))
          drafts.paths.handing(draftSlot(id)).stage(paths)
        },
      })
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
let previouslyConnected = false
let retry = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
// The last delay repeats while the page is open, so the phone finds the Mac when it is back.
const retryDelays = [0, 500, 1_000, 2_000, 5_000]

const rows = computed(() => (listing.value === null ? null : conversationList(listing.value)))
const minute = useMinuteClock()
const views = computed(
  () =>
    rows.value?.map((row) =>
      listedConversationRow(
        row,
        active.value?.sessionId === row.sessionId ? active.value.opening : null,
        providerLimitDisplay(row, row.state, minute.value),
      ),
    ) ?? null,
)
/**
 * The phone's list is the one the Mac's rail draws, so Status counts and names the agents open as
 * the Mac's usage panel does: the same rows, the same function, and the same way to read what
 * each agent is doing.
 */
const lists = railFacts()
watchEffect(() => {
  const read = listing.value
  lists.update({
    listedConversations: rows.value,
    runningConversations:
      read === null || rows.value === null
        ? null
        : agentsOpen(rows.value, [...read.resumable, ...read.unresumable]),
  })
})
onUnmounted(() => {
  lists.clear()
  screenFacts().release()
})
screenFacts().update({
  goTo: (conversation) => void open(conversation),
  readAtWork: () => {
    const store = conversationStore.value
    if (store) void sharedAtWork(store, screenFacts())()
  },
})
const activeListed = computed(() => rows.value?.find((row) => row.sessionId === selected.value))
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
  if (!sessionId || !store || !connected.value) return
  await drafts.send(
    draftSlot(sessionId),
    () =>
      sendFromConversation(store, sessionId, text, intent, attachments, {
        firstChoice,
        choice,
        async continueIt(pair) {
          const came = await store.startAndSend(sessionId, text, attachments, pair)
          if (selected.value === sessionId && came?.tookItsPlace && came.openHere)
            selected.value = came.tookItsPlace
          return came?.sent ?? false
        },
      }),
    intent === 'queue',
  )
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

const refreshListing = oneReadAtATime(async () => {
  const readingFrom = socket
  if (!isCurrentOpen(readingFrom)) return
  const conversations = await sessions
    .listConversations()
    .catch((error: unknown) => ({ refused: readableError(error) }))
  if (!isCurrentOpen(readingFrom)) return
  listError.value = 'refused' in conversations ? conversations.refused : null
  if (!('refused' in conversations)) listing.value = conversations
})

const doors: PersonsQueueDoors = {
  travel: (row) => open(row.sessionId),
  takeOver: (row) => open(row.sessionId),
  open,
  settle: settleFromTheQueue,
  answer: answerFromTheQueue,
  answerTodo: (sessionId, request, done, note) =>
    answerTodoFromTheQueue(() => sessions.answerAction({ sessionId, request, done, note })),
  async move(row, decision) {
    const result = await sessions.decideMoveRequest({
      sessionId: row.sessionId,
      requestId: row.requestId,
      decision,
    })
    void refresh()
    return result.outcome === 'refused' ? result.reason : null
  },
  decideMcpServerRequest: wire.decideMcpServerRequest,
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
  void refreshListing()
  return refreshQueue()
}
watchEffect(() => {
  if (!queueLooked.value) return
  persons.supply(
    escalated.value,
    decided.value,
    { ...queueFacts.value, now: Date.now(), looked: true },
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
      previouslyConnected = true
      retry = 0
      for (const [key, press] of pressed.value) if (press.sent) pressed.value.delete(key)
      const showing = selected.value
      // One the phone held is taken back, as his tap took it: a new window lets go of it.
      const held = showing !== null && conversationStore.value?.isLive(showing) === true
      conversationStore.value?.dispose()
      const freshStore = createSessionStore(sessions as ClientSessionApi)
      conversationStore.value = freshStore
      if (showing !== null)
        void freshStore.look(showing, held ? 'press' : 'again').then((restored) => {
          if (socket === next && selected.value === showing) selected.value = restored
        })
      void refresh()
      void refreshWork()
      void refreshStars()
      void refreshIdentities()
      savedTitles.connectedAgain()
      void readChoices()
      void followTheme()
    },
    theme: () => void followTheme(),
    isCurrent: () => socket === next,
    moved: (message) => {
      savedTitles.heardChange(message.what)
      if (message.what === 'work') void refreshWork()
      if (message.what === 'persons' || message.what === 'conversations') void refresh()
      if (message.what === 'conversations' || message.what === 'starred-conversations')
        void refreshStars()
      if (message.what === 'agents') {
        void refreshIdentities()
        void modelLists.reread()
      }
    },
    states: (message) => conversationStore.value?.hearProviderStates(message),
    closed: () => {
      if (socket !== next) return
      connected.value = false
      listError.value = 'Connection lost.'
      if (!previouslyConnected) return
      retryTimer = setTimeout(connect, retryDelays[Math.min(retry, retryDelays.length - 1)])
      retry += 1
    },
  })
  socket = next
}
function wake(): void {
  retry = 0
  connect()
}
const onVisible = (): void => {
  if (document.visibilityState === 'visible') wake()
}
onMounted(async () => {
  try {
    if (await wire.scan()) connect()
    else listError.value = 'Could not pair with the Mac.'
  } catch (error) {
    listError.value = readableError(error)
  }
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => {
  stopped = true
  stopLaunchChanges()
  stopHearingIdentityEvents()
  clearTimeout(retryTimer)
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
      mac="Mac"
      :connected="connected"
      :coverage-complete="listing?.published.covers.complete ?? false"
      :minute="minute"
      :conversations="views"
      :conversation-error="listError"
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
          :needs-you="waitingHere"
          :attention="homeNeedsYou"
          :agents="agentStore.identities.value"
          @decide="decideFromOverview"
          @open-request="(request) => open(request.sessionId)"
          @open-agent="say('Set up a provider on the Mac.')"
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
          :busy="starting || resolving || choiceError !== null"
          :error="conversationStore?.launchError.value ?? null"
          :refused-as="conversationStore?.launchRefusal.value ?? null"
          :draft="drafts.read(newDraft)"
          :handing="drafts.paths.handing(newDraft)"
          :default-provider="defaultProvider"
          :provider-readiness="readiness"
          :lists="modelLists"
          :default-approval-mode="identities?.defaultApprovalMode ?? null"
          :approval-default-chosen="identities?.defaultApprovalModeChosen"
          :capabilities="null"
          :choices="choices"
          :submit="start"
          @update:choices="choices = $event"
          @update:draft="drafts.write(newDraft, $event)"
          @cancel="conversationStore?.cancelLaunch()"
          @open-providers="say('Set up a provider on the Mac.')"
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
          :awaiting-send="drafts.awaitingSend(draftKey)"
          :cwd="active.meta.cwd"
          :launching="conversationStore.isLaunching(active.sessionId)"
          :first-model-picker="firstChoice.picker.value"
          :on-load-older="loadOlderForActive"
          :on-jump-to-latest="jumpToLatestForActive"
          :submit="send"
          :send-away="sendAfterAttaching"
          @update:draft="(text) => drafts.write(draftKey, text)"
          @interrupt="
            conversationStore.isLaunching(active.sessionId)
              ? conversationStore.cancelLaunch(active.sessionId)
              : conversationStore.interrupt(active.sessionId)
          "
          @open-conversation="(id) => open(id)"
          @decide="
            (id, permission, ordinal) =>
              conversationStore!.respondPermission(active!.sessionId, id, permission, ordinal)
          "
          @respond="
            (id, userInput, ordinal) =>
              conversationStore!.respondUserInput(active!.sessionId, id, userInput, ordinal)
          "
          @move="
            (id, decision) => conversationStore!.decideMoveRequest(active!.sessionId, id, decision)
          "
        />
      </template>
    </PhoneCompanion>
  </MessageLinks>
</template>
