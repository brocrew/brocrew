<script setup lang="ts">
import { followLaunchChanges } from './follow-launch-changes'
import { createAgentStore } from '../lib/agent-store'
import type { ClientAgentApi } from '../../../shared/client-agent-api'
import { startConversation } from '../lib/start-conversation'
import { useLaunchProvider } from '../composables/useLaunchProvider'
import { useModelLists } from '../composables/useModelLists'
import ErrorDetails from '../components/ErrorDetails.vue'

import { computed, onMounted, onUnmounted, provide, ref, shallowRef, watchEffect } from 'vue'
import { PHONE_CLIENT, phoneClient } from '../client-provider/phone'
import NewConversation from '../components/NewConversation.vue'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import type { CreateSessionInput, LibraryEntry } from '../../../shared/runtime-ipc'
import ConversationPane from '../components/ConversationPane.vue'
import IconSprite from '../components/IconSprite.vue'
import WaitingOnYou from '../components/WaitingOnYou.vue'
import {
  answeredFromHere,
  attentionQueue,
  listedNowhereElse,
  withThePendingCards,
  type CardPress,
} from '../lib/attention'
import {
  conversationList,
  conversationTitleWithoutLabel,
  type ListedConversation,
} from '../lib/conversation-list'
import { phoneGroups } from '../lib/phone-groups'
import { railSectionHeading } from '../lib/rail-sections'
import { libraryConversationTitle } from '../lib/conversation-row'
import { homeAttention } from '../lib/home-attention'
import { owedHere } from '../lib/owed-here'
import {
  facetsOfState,
  recordFacets,
  standingOf,
  standingWord,
  stateForRecord,
} from '../lib/agent-state'
import { isWorking } from '../composables/useConnectionUsage'
import { useQueueAnswers } from '../composables/useQueueAnswers'
import { useQueueReading } from '../composables/useQueueReading'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { applyReading } from '../lib/window-theme'
import { usePersonsQueue, type PersonsQueueDoors } from '../lib/persons-queue'
import type { ConversationRowView } from '../lib/conversation-row'
import type { ListingAnswer } from '../../../shared/listing-published'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { createSessionStore, type SendIntent, type SessionStore } from '../lib/session-store'
import { createDraftBook, draftSlot, joiningTheBox } from '../lib/drafts'
import { sendOnceAttached } from '../lib/send-after-attaching'
import { sendFromConversation } from '../lib/send-from-conversation'
import PhoneCompanion from './PhoneCompanion.vue'

const wire = phoneClient()
provide(PHONE_CLIENT, wire.client)
const { sessions } = wire.client
const persons = usePersonsQueue()
const connected = ref(false)
const starredEntries = shallowRef<readonly LibraryEntry[]>([])
const listing = shallowRef<Exclude<ListingAnswer, { refused: string }> | null>(null)
const pressed = ref(new Map<string, CardPress>())
const nameOf = (slug: string) => slug
// A part a read leaves out keeps its last answer, as on the desktop.
const queueReading = useQueueReading()
const { pendingCards, decided, escalated, lastLookAnswered, queueLooked } = queueReading
const selected = ref<string | null>(null)
const companion = ref<InstanceType<typeof PhoneCompanion> | null>(null)
const conversationStore = shallowRef<SessionStore | null>(null)
const live = computed(() => conversationStore.value?.live.value ?? [])
const needsYou = computed(() =>
  withThePendingCards(
    attentionQueue(
      live.value,
      (record) => standingWord(recordFacets(record), stateForRecord(record)),
      nameOf,
    ),
    pendingCards.value,
    (sessionId, requestId) =>
      conversationStore.value?.get(sessionId)?.control.requestItems.has(requestId) === true,
    (key) => pressed.value.get(key),
    nameOf,
  ),
)
const waitingHere = computed(() => listedNowhereElse(needsYou.value))
// The same summary the desktop hands Waiting on you, so the bottom tab counts what the page shows.
const homeNeedsYou = computed(() =>
  homeAttention({
    requests: waitingHere.value,
    onlyYou: owedHere(persons, null),
    unread: persons.mayBeShort.value,
    counted: null,
  }),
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
const drafts = createDraftBook()
const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
const agentStore = createAgentStore(wire.client.agents as ClientAgentApi)
const identities = agentStore.identities
const starting = ref(false)
const newDraft = draftSlot(null)
const modelLists = useModelLists(wire.client)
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
let restoring: Promise<void> | undefined
let stopped = false
let previouslyConnected = false
let retry = 0
let retryTimer: ReturnType<typeof setTimeout> | undefined
// The last delay repeats while the page is open, so the phone finds the Mac when it is back.
const retryDelays = [0, 500, 1_000, 2_000, 5_000]

const rows = computed(() => (listing.value === null ? null : conversationList(listing.value)))
// One row for a listed conversation: the work's title without its label, then who and what it is doing.
const rowView = (row: ListedConversation): ConversationRowView => {
  const facets = facetsOfState(row.state)
  return {
    id: row.sessionId,
    facets,
    plateLabel: row.label,
    head: 'plain',
    title: conversationTitleWithoutLabel(row.label, row.named),
    status: { profile: row.label, word: standingWord(facets, row.state) },
  }
}
const views = computed(() => rows.value?.map(rowView) ?? null)
// A starred conversation opens by its record, so the phone lists the ones that have one; the list
// row, when the conversation is listed, says its live state.
const starred = computed((): ConversationRowView[] =>
  starredEntries.value.flatMap((entry) => {
    if (entry.recordId === null) return []
    const listed = views.value?.find((view) => view.id === entry.recordId)
    return [
      listed ?? {
        id: entry.recordId,
        facets: null,
        plateLabel: libraryConversationTitle(entry),
        head: 'plain' as const,
        title: libraryConversationTitle(entry),
        status: {},
      },
    ]
  }),
)
const groups = computed(() => {
  const listed = rows.value
  if (listed === null) return null
  return phoneGroups(
    listed.map((row) => ({
      view: rowView(row),
      identity: row.identity,
      waiting: standingOf(facetsOfState(row.state)) === 'waiting',
    })),
    starred.value,
    railSectionHeading('brobot', identities.value?.identities ?? null),
  )
})
// Status lists each running agent by name, with the work it is on beneath.
const running = computed(
  () =>
    rows.value?.filter(isWorking).map((row): ConversationRowView => ({
      id: row.sessionId,
      facets: facetsOfState(row.state),
      plateLabel: row.label,
      head: 'plain',
      title: row.label,
      status: { word: row.named?.title ?? row.named?.label ?? null },
    })) ?? null,
)

// Beside Back: the conversation's title from the list, with its live plate and state.
const conversationHead = computed((): ConversationRowView | null => {
  const record = active.value
  const row = record && rows.value?.find((one) => one.sessionId === record.sessionId)
  if (!record) return null
  const facets = recordFacets(record)
  // A starred conversation the list does not hold still has its title.
  const kept = starred.value.find((view) => view.id === record.sessionId)
  if (!row)
    return kept
      ? { ...kept, facets, status: { word: standingWord(facets, stateForRecord(record)) } }
      : null
  return {
    id: row.sessionId,
    facets,
    plateLabel: row.label,
    head: 'plain',
    title: conversationTitleWithoutLabel(row.label, row.named),
    status: { profile: row.label, word: standingWord(facets, stateForRecord(record)) },
  }
})

function open(id: string): void {
  const store = conversationStore.value
  if (!store) return
  selected.value = id
  companion.value?.showConversation(id)
  void store.look(id).then((opened) => {
    if (selected.value === id) selected.value = opened
  })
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
): Promise<void> {
  const store = conversationStore.value
  if (!sessionId || !store || !connected.value) return
  await drafts.send(
    draftSlot(sessionId),
    () =>
      sendFromConversation(store, sessionId, text, intent, attachments, async () => {
        const came = await store.startAndSend(sessionId, text, attachments)
        if (selected.value === sessionId && came?.tookItsPlace && came.openHere)
          selected.value = came.tookItsPlace
        return came?.sent ?? false
      }),
    intent === 'queue',
  )
}

function sendAfterAttaching(sessionId: string, intent: SendIntent): void {
  void sendOnceAttached(drafts, draftSlot(sessionId), (text, attachments) =>
    send(text, intent, attachments, sessionId),
  )
}

const { nobodyHolds, settleFromTheQueue, answerFromTheQueue, decideFromOverview } = useQueueAnswers(
  {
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
  },
)

const doors: PersonsQueueDoors = {
  travel: (row) => open(row.sessionId),
  takeOver: (row) => open(row.sessionId),
  open,
  settle: settleFromTheQueue,
  answer: answerFromTheQueue,
  async answerTodo(sessionId, request, done, note) {
    const result = await sessions.answerAction({ sessionId, request, done, note })
    void refresh()
    if (result.outcome === 'refused') return result.reason
    return result.reason === undefined ? null : { kept: result.reason }
  },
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

const refresh = oneReadAtATime(async () => {
  const readingFrom = socket
  if (readingFrom?.readyState !== WebSocket.OPEN) return
  try {
    const [queue, conversations, stars] = await Promise.all([
      sessions.personsQueue(),
      sessions.listConversations(),
      sessions.listStarredConversations().catch(() => null),
      restoring,
    ])
    if (readingFrom !== socket || readingFrom.readyState !== WebSocket.OPEN) return
    if ('refused' in queue || 'refused' in conversations) {
      connected.value = false
      return
    }
    if (stars !== null) starredEntries.value = stars
    queueReading.take(queue)
    queueLooked.value = true
    listing.value = conversations
    connected.value = true
  } catch {
    if (readingFrom === socket) connected.value = false
  }
})
watchEffect(() => {
  if (!queueLooked.value) return
  persons.supply(
    escalated.value,
    decided.value,
    {
      held: new Set(live.value.map((record) => record.sessionId)),
      answerable: new Map(needsYou.value.map((request) => [request.key, request])),
      nobodyHolds: nobodyHolds.value,
      answeredFromHere: answeredFromHere(live.value),
      now: Date.now(),
      looked: true,
      lastLookAnswered: lastLookAnswered.value,
    },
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
      previouslyConnected = true
      retry = 0
      for (const [key, press] of pressed.value) if (press.sent) pressed.value.delete(key)
      const showing = selected.value
      // One the phone held is taken back, as his tap took it: a new window lets go of it.
      const held = showing !== null && conversationStore.value?.isLive(showing) === true
      conversationStore.value?.dispose()
      const freshStore = createSessionStore(sessions as ClientSessionApi)
      conversationStore.value = freshStore
      restoring =
        showing === null
          ? undefined
          : freshStore.look(showing, held ? 'press' : 'again').then((restored) => {
              if (socket === next && selected.value === showing) selected.value = restored
            })
      void refresh()
      void refreshIdentities()
      void readChoices()
      void followTheme()
    },
    theme: () => void followTheme(),
    isCurrent: () => socket === next,
    moved: (message) => {
      if (
        message.what === 'persons' ||
        message.what === 'conversations' ||
        message.what === 'starred-conversations'
      )
        void refresh()
      if (message.what === 'agents') {
        void refreshIdentities()
        void modelLists.reread()
      }
    },
    states: (message) => conversationStore.value?.hearProviderStates(message),
    closed: () => {
      if (socket !== next) return
      connected.value = false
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
  if (await wire.scan().catch(() => false)) connect()
  window.addEventListener('online', wake)
  document.addEventListener('visibilitychange', onVisible)
})
onUnmounted(() => {
  stopped = true
  stopLaunchChanges()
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
  <IconSprite />
  <PhoneCompanion
    ref="companion"
    mac="Mac"
    :connected="connected"
    :groups="groups"
    :conversation="selected"
    :running="running"
    :waiting-count="homeNeedsYou.total"
    :conversation-head="conversationHead"
    :notice="notice"
    @open="open"
    @new="newConversation"
  >
    <template #waiting>
      <WaitingOnYou
        stack
        :needs-you="waitingHere"
        :attention="homeNeedsYou"
        @decide="decideFromOverview"
        @open-request="(request) => open(request.sessionId)"
      />
    </template>
    <template #new>
      <p
        v-if="(defaultProvider === null || identities === null) && !choiceError && !settingsError"
        class="phone-empty"
        role="status"
      >
        Reading launch choices…
      </p>
      <p v-if="settingsError" class="phone-empty" role="alert">
        Could not read launch settings.
        <button type="button" @click="refreshIdentities">Try again</button>
        <ErrorDetails :detail="settingsError" />
      </p>
      <p v-if="choiceError" class="phone-empty" role="alert">
        Could not read launch choices. <button type="button" @click="readChoices">Try again</button
        ><ErrorDetails :detail="choiceError" />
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
    <template #conversation>
      <ConversationPane
        v-if="active?.meta && conversationStore"
        :record="active"
        :desktop-actions="false"
        touch
        :drawer-open="false"
        drawer-tab="info"
        :capabilities="null"
        :draft="drafts.read(draftKey)"
        :handing="drafts.paths.handing(draftKey)"
        :awaiting-send="drafts.awaitingSend(draftKey)"
        :cwd="active.meta.cwd"
        :launching="conversationStore.isLaunching(active.sessionId)"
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
        @open-conversation="open"
        @decide="
          (id, at, permission) =>
            conversationStore!.respondPermission(active!.sessionId, id, at, permission)
        "
        @respond="
          (id, at, userInput) =>
            conversationStore!.respondUserInput(active!.sessionId, id, at, userInput)
        "
        @move="
          (id, decision) => conversationStore!.decideMoveRequest(active!.sessionId, id, decision)
        "
      />
    </template>
  </PhoneCompanion>
</template>
