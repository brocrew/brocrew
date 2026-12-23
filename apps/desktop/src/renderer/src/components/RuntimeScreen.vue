<script setup lang="ts">
import { moveRequestFromWindow } from '../lib/move-request'
import { computed, nextTick, onMounted, onUnmounted, provide, ref, shallowRef } from 'vue'
import type { AppInfo } from '@brobot2/shared'
import type {
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  CommandTail,
  ToolAnswer,
  PermissionDecision,
  Provider,
  ProviderCapabilityMap,
  UserInputResponse,
  ResourceReading,
  WorkflowOutputResult,
  InstructionSourceResult,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'
import { useAgentStore } from '../composables/useAgentStore'
import { useRuntimeConversations } from '../composables/useRuntimeConversations'
import { useFirstConversationChoice } from '../composables/useFirstConversationChoice'
import { useFrontDoorResolve } from '../composables/useFrontDoorResolve'
import { useUsageDoors } from '../composables/useUsageDoors'
import { useClientApi } from '../client-provider/injection'
import type { ClientDesktopApi } from '../../../shared/client-api'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { readableError } from '../lib/session-record'
import { takeBackThrough } from '../lib/take-back'
import {
  forgetPersistentPreference,
  usePersistentChoice,
  usePersistentToggle,
} from '../composables/usePersistentToggle'
import { DEFAULT_TAB, isDrawerTab, type DrawerTab } from '../lib/drawer'
import { draftSlot } from '../lib/drafts'
import { appClosing } from '../lib/app-closing'
import WaitingOnYou from './WaitingOnYou.vue'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'
import RecentActivity from './RecentActivity.vue'
import LaunchChoicesStatus from './LaunchChoicesStatus.vue'
import ScheduledPage from './ScheduledPage.vue'
import { usePersonsQueue } from '../lib/persons-queue'
import { WAITING_CORNER } from '../lib/waiting-corner'
import { theWaitIn, theWorkIn } from '../lib/conversation-waits'
import type { ConversationIdentityBatchInput } from '../../../shared/conversation-title'
import { createFilesLibrary, provideFilesLibrary } from '../composables/useFilesLibrary'
import { createTeamProfileGraph, provideTeamProfileGraph } from '../composables/useTeamProfileGraph'
import FilesLibraryPreview from './FilesLibraryPreview.vue'
import { useOverlays, type ProfileSection } from '../lib/overlay-store'
import { useSessionStore } from '../composables/useSessionStore'
import { useSurface } from '../composables/useSurface'
import AppTitleBar from './AppTitleBar.vue'
import PausedStrip from './PausedStrip.vue'
import ConversationPane from './ConversationPane.vue'
import MessageLinks from './MessageLinks.vue'
import LinkedHistory from './LinkedHistory.vue'
import type { WorkSearchQuery } from '../../../shared/work-search'
import { createMessageLinkResolver } from '../lib/runtime-message-links'
import IconSprite from './IconSprite.vue'
import NewConversation from './NewConversation.vue'
import { provideOverlayLayer, useModalDepth } from './OverlayHost.vue'
import { chordHeld, platformHere } from '../lib/this-computer'
import RuntimeOverlaySheets from './RuntimeOverlaySheets.vue'
import ReadingPane from './ReadingPane.vue'
import SessionLibrary from './SessionLibrary.vue'
import SideRail from './SideRail.vue'
import { useRailFold } from '../composables/useRailFold'
import TeamWorkspace from './TeamWorkspace.vue'
import ToastStack from './ToastStack.vue'
import SettingsScreen, { type SettingsTab } from './SettingsScreen.vue'
import ProviderSetupAtLaunch from './ProviderSetupAtLaunch.vue'
import { useRuntimeNavigation } from '../composables/useRuntimeNavigation'
import { useRuntimeAttention } from '../composables/useRuntimeAttention'
import { useRuntimeScreenReadings } from '../composables/useRuntimeScreenReadings'
import { useRuntimeQueueActions } from '../composables/useRuntimeQueueActions'
import { provideConversationStars } from '../composables/useConversationStars'

const client = useClientApi()
const { refresh: refreshConversationStars } = provideConversationStars(client.sessions, () =>
  say('Could not update star.'),
)
const runtime = (): ClientScreenApi => client.screen
const desktop = (): ClientDesktopApi => client.desktop
const resolveMessageLink = createMessageLinkResolver(client.sessions)
const store = useSessionStore()
/**
 * Overlays sit on top of the current surface rather than being a `place`, so closing
 * one leaves that surface as it was.
 */
const overlays = useOverlays()
const openProfile = (profileSlug: string, section: ProfileSection) =>
  overlays.open({ kind: 'agentProfile', profileSlug, section })

/**
 * Identity rows, not runtime().profiles() (provider-home folders).
 * AgentIdentities.foldersWithoutARow lists folders that have no row.
 */
const agentStore = useAgentStore()
/**
 * Called on agents and conversations notices; identity rows are also written outside this window.
 */
const refreshAgents = (): void => void agentStore.load()

const persons = usePersonsQueue()

const rail = ref<InstanceType<typeof SideRail> | null>(null)
const railFold = useRailFold()
/**
 * The conversations library page while it is showing; host notices and sheet archives or
 * deletes ask it to re-read.
 */
const library = ref<InstanceType<typeof SessionLibrary> | null>(null)
const libraryReveal = ref<{ entryId: string; visit: number } | null>(null)
let libraryVisit = 0
function revealLibraryEntry(entryId: string): void {
  libraryReveal.value = { entryId, visit: ++libraryVisit }
  place.value = 'sessions'
}

/**
 * A recorded row from the library, which the rail uses as the palette's search caller when
 * it lists no conversation.
 */
const librarySearchCaller = ref<string | null>(null)
/**
 * A ref so a request can focus its card and a launch its composer: focusing is a one-off
 * call, which a prop set twice would not repeat.
 */
const pane = ref<InstanceType<typeof ConversationPane> | null>(null)
const screen = useSurface(store)
const { place, activeId, active, surface, view, showConversation } = screen
const settingsTab = ref<SettingsTab>('providers')
const setup = shallowRef<{ provider: Provider; signIn: boolean } | null>(null)
function openProviderSettings(provider?: Provider, signIn = false): void {
  const asked = (setup.value = provider === undefined ? null : { provider, signIn })
  openSettings('providers')
  void nextTick(() => setup.value === asked && (setup.value = null))
}

function openSettings(tab: SettingsTab = 'providers'): void {
  settingsTab.value = tab
  place.value = 'settings'
}
async function takeBackForAPerson(piece: string): Promise<string> {
  const said = await takeBackThrough(() => runtime().takeBackWork({ piece }))
  void readTheCast()
  return said
}

async function loadOlderForActive(): Promise<void> {
  const id = activeId.value
  if (id) await store.loadOlder(id)
}

async function readInstructionForActive(index: number): Promise<InstructionSourceResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-source' }
  return store.readInstructionSource(id, index)
}

async function revealPathForActive(target: SessionPathTarget): Promise<RevealResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-path' }
  return store.revealPath(id, target)
}

async function readConfigFileForActive(name: string): Promise<ConfigFileResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-path' }
  return store.readConfigFile(id, name)
}

const overlayLayer = ref<HTMLElement | null>(null)
provideOverlayLayer(overlayLayer)
const sheetsOpen = useModalDepth()

const todoDocument = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)

async function readResourceForAnySurface(resourceId: string): Promise<ResourceReading> {
  return store.readResource(resourceId)
}

async function readWorkflowOutputForActive(taskId: string): Promise<WorkflowOutputResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-output' }
  return store.readWorkflowOutput(id, taskId)
}

async function readChildWorkForActive(what: ChildWorkInput): Promise<ChildWorkResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'unknown-agent' }
  return store.readChildWork(id, what)
}

/**
 * With no conversation on screen, answer not-live rather than unknown-agent: the missing id
 * is about this window, not a lost child.
 */
async function readChildStateForActive(agentId: string): Promise<ChildStateResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'not-live' }
  return store.readChildState(id, agentId)
}

async function sendToChildForActive(agentId: string, text: string): Promise<ChildSendResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'not-live' }
  return store.sendToChild(id, agentId, text)
}

/** Resolves false when the stop did not land, so callers clear their Stopping state. */
async function stopBackgroundWork(id: string): Promise<boolean> {
  const sessionId = activeId.value
  if (!sessionId) return false
  return store.stopBackgroundWork(sessionId, id)
}

async function readCommandOutput(toolCallId: string): Promise<CommandTail | null> {
  const sessionId = activeId.value
  if (!sessionId) return null
  return store.readCommandOutput(sessionId, toolCallId)
}

/**
 * The pane checks the session it asked for before drawing the answer, so a late answer
 * after a switch is not drawn.
 */
async function readToolAnswer(toolCallId: string): Promise<ToolAnswer | null> {
  const sessionId = activeId.value
  if (!sessionId) return null
  return store.readToolAnswer(sessionId, toolCallId)
}

async function jumpToLatestForActive(): Promise<void> {
  const id = activeId.value
  if (id) await store.jumpToLatest(id)
}

const onScreenNow = computed(() => (place.value === null ? activeId.value : null))
const {
  appElement,
  archiveKey,
  closeReading,
  conversationName,
  conversationOpenerFromHere,
  go,
  historyKey,
  historyMoved,
  linkedHistory,
  linkedIdentity,
  mainTab,
  olderLinkedHistory,
  onSideButton,
  openConversation,
  openFoundConversation,
  places,
  pressMessageLink,
  pressed,
  readFromTheLibrary,
  reading,
  stayAtThisNavigation,
} = useRuntimeNavigation({
  store,
  agentStore,
  place,
  activeId,
  view,
  showConversation,
  settingsTab,
  openSettings,
  onScreenNow,
  runtime,
  resolveMessageLink,
  say,
})

function searchConversations(conversation: string, query: WorkSearchQuery) {
  return runtime().searchWork({ conversation, query })
}

function readRailIdentities(input: ConversationIdentityBatchInput) {
  return appClosing.value ? Promise.resolve([]) : runtime().readConversationIdentities(input)
}

let stopHearingNavigate: (() => void) | null = null
let stopHearingPhoneAccess: (() => void) | undefined

function agentHeadingFor(profileSlug: string): string {
  return agentName(profileSlug, agentStore.identities.value?.identities ?? null)
}

const notice = ref<string | null>(null)

const info = ref<AppInfo | null>(null)
const infoError = ref<string | null>(null)
const filesLibrary = createFilesLibrary({
  read: (request) => runtime().filesLibrary(request),
  workspace: () => info.value?.workspace.path ?? null,
  selected: () => activeId.value,
  conversationName,
})
provideFilesLibrary(filesLibrary)
const teamProfileGraph = createTeamProfileGraph({
  read: (request) => runtime().teamProfileGraph(request),
  workspace: () => info.value?.workspace.path ?? null,
})
provideTeamProfileGraph(teamProfileGraph)

/**
 * What each provider's adapter declares it can do. Read once at mount, since it describes
 * the build rather than a session; null until it arrives.
 */
const capabilities = ref<ProviderCapabilityMap | null>(null)

const {
  resolveFrontDoor,
  frontDoorProvider,
  lastUsedConnection,
  frontDoorResolving,
  frontDoorChoiceError,
  programs,
  modelLists,
  profiles,
  refreshProfiles,
  readPrograms,
  launchChoices,
  launchReadiness,
  authChangedFor,
  invalidatePrograms,
  pickModelForActive,
} = useFrontDoorResolve({
  runtime,
  screen,
  store,
  agentStore,
  areActionableReadsClosed: () => areActionableReadsClosed(),
})
const firstChoice = useFirstConversationChoice(active, modelLists)

/** A retired key that nothing reads. */
forgetPersistentPreference('brobot2.chatLightTheme')
const drawerOpen = usePersistentToggle('brobot2.drawerOpen', true)
const drawerTab = usePersistentChoice<DrawerTab>('brobot2.drawerTab', DEFAULT_TAB, isDrawerTab)

const {
  drafts,
  draftedConversations,
  draftKeyForActive,
  frontDoorApproval,
  frontDoorLaunch,
  checkStatus,
  handBack,
  archivedHere,
  archiveOfActive,
  archivedFromTheSheet,
  deletedHere,
  deletedFromTheSheet,
  startFromFrontDoor,
  startFromSheet,
  send,
  sendAfterAttaching,
  reopenSignIn,
  compactNow,
  stopIt,
  cancelQueued,
  stopQueued,
} = useRuntimeConversations({
  store,
  agentStore,
  screen,
  rail,
  pane,
  persons,
  desktop,
  launchChoices,
  firstChoice,
  refreshProfiles,
  say,
  runtime,
  navigation: { places, archiveKey, historyMoved },
  library,
})

function say(message: string): void {
  notice.value = message
  window.setTimeout(() => (notice.value = null), 2600)
}

function select(sessionId: string): void {
  void openConversation(sessionId)
}

function decide(requestId: string, decision: PermissionDecision, cardOrdinal?: number): void {
  if (activeId.value) void store.respondPermission(activeId.value, requestId, decision, cardOrdinal)
}

async function moveRequest(
  sessionId: string,
  requestId: string,
  decision: 'move' | 'here',
): Promise<string | null> {
  return moveRequestFromWindow(
    { sessionId, requestId, decision },
    {
      decide: (input) => store.decideMoveRequest(input.sessionId, input.requestId, input.decision),
      open: conversationOpenerFromHere(),
      refresh: lookForWhatIsYours,
    },
  )
}
function moveFromConversation(requestId: string, decision: 'move' | 'here'): void {
  if (activeId.value !== null) void moveRequest(activeId.value, requestId, decision)
}

function respond(requestId: string, response: UserInputResponse, cardOrdinal?: number): void {
  if (activeId.value) void store.respondUserInput(activeId.value, requestId, response, cardOrdinal)
}

const attention = useRuntimeAttention({
  store,
  persons,
  agentStore,
  desktop: desktop(),
  rail,
  agentHeadingFor,
  activeId,
})
const {
  activeAndHelpers,
  areActionableReadsClosed,
  clock,
  conversationWaits,
  homeNeedsYou,
  lookAfterAUsageNotice,
  lookForWhatIsYours,
  waitingCount,
  waitingHere,
  waitingInActive,
} = attention
useUsageDoors({ store, surface, activeId, openConnections: () => openSettings() })
const readings = useRuntimeScreenReadings({
  store,
  attention,
  rail,
  library,
  info,
  teamProfileGraph,
  filesLibrary,
  screen,
  onScreenNow,
  mainTab,
  runtime,
  modelLists,
  readPrograms,
  invalidatePrograms,
  persons,
  agentStore,
  refreshAgents,
  refreshConversationStars,
  authChangedFor,
  archivedHere,
  deletedHere,
  draftedConversations,
  resolveMessageLink,
  goToTheWork: (sessionId) => goToTheWork(sessionId),
})
const {
  activityRead,
  activityReading,
  activityWindowMs,
  beingDone,
  chooseActivityWindow,
  chooseForestWindow,
  chooseOwnForestWindow,
  conversationIdentity,
  forestError,
  forestPending,
  forestWindow,
  listedNamedOfActive,
  listedStateOfActive,
  readAllTasks,
  setRules,
  ownGraph,
  readOwnForest,
  readTaskPage,
  readTheCast,
  readTitleHistory,
  renameConversation,
  sinceLastHere,
  theForest,
  theForestView,
  conversationsHeld,
  titleRevision,
  work,
  workRevision,
} = readings
const { decideFromOverview, openRequest, heldHere, goToTheWork } = useRuntimeQueueActions({
  store,
  attention,
  castFacts: readings.castFacts,
  persons,
  agentStore,
  agentHeadingFor,
  rail,
  pane,
  todoDocument,
  openConversation,
  conversationOpenerFromHere,
  onScreenNow,
  stayAtThisNavigation,
  runtime,
  say,
  moveRequest,
  takeBackForAPerson,
})

provide(WAITING_CORNER, {
  total: computed(() => homeNeedsYou.value.total),
  requests: waitingHere,
  clock,
  agents: agentStore.identities,
  decide: decideFromOverview,
  openRequest,
  openAgent: (slug) => openProfile(slug, 'settings'),
})

function onKey(event: KeyboardEvent): void {
  // Back and Forward: ⌘[ and ⌘] on a Mac, Alt+← and Alt+→ elsewhere.
  const step = historyKey(event)
  if (step !== null) {
    event.preventDefault()
    void go(step)
    return
  }
  if (!chordHeld(event, platformHere())) return
  // An open sheet keeps the keys, as it does Back and Forward's: the page under it stays.
  if (event.key === 'n' && sheetsOpen.value === 0) {
    event.preventDefault()
    place.value = 'new'
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('mouseup', onSideButton)
  window.addEventListener('mousedown', onSideButton)
  // Trackpad swipes and Back/Forward app commands, forwarded by main; a mouse side
  // button can arrive here too, and counts once.
  stopHearingNavigate = desktop().onNavigate((direction) =>
    pressed(direction === 'back' ? -1 : 1, 'main'),
  )
  // View, Phone access: the QR shows on Settings, General.
  stopHearingPhoneAccess = desktop().phoneAccess?.onShow(() => openSettings('general'))
  // Not awaited and outside the settled group, so a slow, failed or refused identities read
  // does not delay the other startup reads.
  void agentStore.load()
  void readPrograms()
  /**
   * Settled rather than Promise.all, so one failed read does not discard the others; each
   * failure is still reported in infoError.
   */
  const [appInfo, declared, known] = await Promise.allSettled([
    desktop().getAppInfo(),
    runtime().capabilities(),
    runtime().profiles(),
  ])
  if (appInfo.status === 'fulfilled') info.value = appInfo.value
  if (declared.status === 'fulfilled') capabilities.value = declared.value
  if (known.status === 'fulfilled') profiles.value = known.value
  // Model lists are not read here: the listsShown watcher reads them per profile, and their
  // failures are not reported as a startup error.
  const failures = [appInfo, declared, known]
    .filter((settled) => settled.status === 'rejected')
    .map(({ reason }) => readableError(reason))
  if (failures.length > 0) infoError.value = failures.join(' · ')
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('mouseup', onSideButton)
  window.removeEventListener('mousedown', onSideButton)
  stopHearingNavigate?.()
  stopHearingPhoneAccess?.()
})
</script>

<template>
  <MessageLinks
    :resolve="resolveMessageLink"
    :press="pressMessageLink"
    :scope="`${place ?? ''}|${activeId ?? ''}|${linkedHistory?.sessionId ?? ''}`"
  >
    <div ref="appElement" class="app">
      <!-- Every icon the product draws, mounted once so any surface can reach it. -->
      <IconSprite />

      <!-- 🔴 **The one announcement channel, and it carries a summons and nothing else** (401).

           ⛔ **`role="status"`, whose implicit `aria-live` is `polite`** — this is the shell's only
           ALWAYS-MOUNTED region. ⚠️ **Not the app's only one, and that sentence stood here until it
           was counted**: there are nineteen others — `role="alert"` on every form refusal,
           `role="status"` on the launch read and two more — each of which exists only while it has
           something to say. ⚑ The one that is unconditional beside it is `ClosingShade`'s
           `assertive`, which is right there because the process is going away and would be wrong
           here: a question is waiting on a person who is not going anywhere, and it can wait for the
           sentence they are currently hearing.

           ⚠️ **612 · it said *"a question has already waited thirty seconds"*** (HO-088 §3.1): a
           question reached this queue one escalation window after it was asked. ⛔ **It reaches it
           immediately now**, so the argument for `polite` cannot rest on a wait that has already
           happened — it rests on the person being here, which is the half that was always true.

           ⛔ **The closed set, honoured on this channel too.** Two things may summon attention — a
           question and a permission — and what is announced here is the first of them, arriving
           from a conversation no surface in this window can otherwise show. ⚠️ **Nothing else may
           ever be routed through it**: not a completion, not a failure, not a count of anything
           else. An unconditional live region carrying ordinary activity is the defect the design's
           own attention-policy correction removed, and this is the one shape it kept.

           ⚑ **Mounted once, in the shell, and never inside the queue component** — which is drawn
           twice, and would announce everything twice. ⚠️ Empty while nothing is waiting, so it says
           nothing rather than reading out an all-clear. -->
      <div class="bb-only-for-a-reader" role="status" data-cy="persons-queue-announcement">
        {{ persons.view.value?.announcement ?? '' }}
      </div>

      <AppTitleBar :info="info" :error="infoError" />
      <PausedStrip />

      <div class="shell" :data-rail="railFold.collapsed.value ? 'collapsed' : 'open'">
        <!-- ⛔ **`:agents` SURVIVES the AGENTS section that is gone** (570). `449` folds this roster
             into the conversation rows' own names — this rail's `who()` is
             `agentName(profileId, props.agents?.identities)` — and the command palette
             reads it too, so a tidy-up that
             removed the prop with the block would put `brobot-workspace` back on every conversation
             row. The removed section also owned these two listeners:
             `@new-agent` and `@open-agent-capabilities` were raised by that section and by nothing
             else in the renderer, and both gestures are on `TeamWorkspace` below.

             🔴 **`:limits` is 617** — `HO-080` §4: *"a wall is the one condition where the answer
             changes from yes to no and nothing else on screen says so."* ⛔ **It is `persons.limits`
             and not a second fold of `walled`**: the queue's band already derives it from the same
             `supply` call above, so the rail and the band cannot disagree about which provider has
             stopped. Limits keep their own last reading between the less frequent limit looks. -->
        <SideRail
          ref="rail"
          :open="store.live.value"
          :provider-blocks="store.providerBlocks"
          :active-id="activeId"
          :on-screen="active"
          :place="place"
          :needs-you="waitingCount ?? 0"
          :needs-you-partial="persons.looked.value && homeNeedsYou.unread"
          :queue-looked="persons.looked.value"
          :workspace-folder="info?.workspace ?? null"
          :app-version="info?.version ?? null"
          :limits="persons.limits.value"
          :waiting="conversationWaits"
          :collapsed="railFold.collapsed.value"
          @fold="railFold.toggle()"
          @new-conversation="place = 'new'"
          @select="select"
          :read-identities="readRailIdentities"
          :identity-revision="titleRevision"
          :search-conversations="searchConversations"
          :library-search-caller="librarySearchCaller"
          @read-conversation="openFoundConversation"
          @read-starred="readFromTheLibrary"
          @reveal-library-entry="revealLibraryEntry"
          @go="
            (destination) => {
              linkedIdentity = null
              libraryReveal = null
              if (destination === 'tools' || destination === 'providers') openSettings(destination)
              else if (destination === 'settings') openSettings(settingsTab)
              else place = destination
            }
          "
          :agents="agentStore.identities.value"
        />

        <main class="main">
          <!-- An archived conversation a link opened, read-only, in place of the page it came from. -->
          <LinkedHistory
            v-if="linkedHistory"
            :key="linkedHistory.sessionId"
            :history="linkedHistory.history"
            :title="linkedHistory.title"
            :session-id="linkedHistory.sessionId"
            :load-older="olderLinkedHistory"
          />
          <!-- 🔴 **606 · `EXT-008` §3's first destination** — *Waiting on you*: what a person OWES,
               ⛔ **complete regardless of age** (`HO-025` §2). ⚑ **D-017 · R19 — from the host's
               reads over every conversation**, with only the cards no host read lists taken from this
               window ({@link waitingHere}) — the rail's badge counts the same.
               ⚠️ **It is `v-if` and the rest are `v-else-if`**, which is only ordering: the surfaces
               are mutually exclusive by construction. -->
          <WaitingOnYou
            v-else-if="surface === 'waiting'"
            :needs-you="waitingHere"
            :attention="homeNeedsYou"
            :waiting-count="waitingCount"
            :clock="clock"
            :agents="agentStore.identities.value"
            @decide="decideFromOverview"
            @open-request="openRequest"
            @open-agent="(profileSlug) => openProfile(profileSlug, 'settings')"
            :since-last-here="sinceLastHere"
            @see-recent-activity="place = 'away'"
          />

          <ScheduledPage v-else-if="surface === 'scheduled'" />
          <!-- Recent activity: what changed, in the chosen window. A line opens as a search result
               does, so an archived conversation opens in its read-only history. -->
          <RecentActivity
            v-else-if="surface === 'away'"
            :reading="activityReading"
            :read="activityRead"
            :window-ms="activityWindowMs"
            :clock="activityReading?.window.to ?? clock"
            @choose-window="chooseActivityWindow"
            @open="openFoundConversation"
          />

          <!-- WIRED (047): every row here is read from our database and from the user's real provider
               homes. -->
          <SessionLibrary
            v-else-if="surface === 'sessions'"
            ref="library"
            :key="libraryReveal?.visit"
            :reveal-entry-id="libraryReveal?.entryId"
            :identities="agentStore.identities.value?.identities ?? null"
            @read="readFromTheLibrary"
            @delete="(sessionId) => overlays.open({ kind: 'deleteConversation', sessionId })"
            @archived="archivedHere"
            @search-caller="(sessionId) => (librarySearchCaller = sessionId)"
          />

          <!-- The Team page raises agent actions; this screen opens their sheets. -->
          <TeamWorkspace
            v-else-if="surface === 'team'"
            :focused-identity="linkedIdentity"
            :agents="agentStore.identities.value"
            :store="agentStore"
            :being-done="beingDone"
            :held="conversationsHeld"
            :conversations="rail?.theOneList ?? null"
            :forest="theForestView"
            :forest-window="forestWindow"
            :forest-counts="theForest?.reading.counts ?? null"
            :forest-pending="forestPending"
            :forest-error="forestError"
            @forest-window="chooseForestWindow"
            @create="overlays.open({ kind: 'newAgent' })"
            @open="(profileSlug) => openProfile(profileSlug, 'settings')"
            @open-shapes="(profileSlug) => openProfile(profileSlug, 'rules')"
            @open-conversation="select"
          />

          <SettingsScreen
            v-else-if="surface === 'settings'"
            data-chat-theme="light"
            v-model:tab="settingsTab"
            :setup-provider="setup?.provider"
            :setup-for-sign-in="setup?.signIn"
            :capabilities="capabilities"
            :warnings="persons.limits.value"
            :clock="clock"
            :store="agentStore"
            @auth-changed="authChangedFor"
            @usage-moved="lookAfterAUsageNotice"
            @add-server="overlays.open({ kind: 'externalMcpServers' })"
          />

          <!-- A library entry this app holds no ledger for. It has no conversation behind it, and
               offers nothing that would need one. -->
          <ReadingPane
            v-else-if="surface === 'reading' && reading"
            :entry="reading.entry"
            :identities="agentStore.identities.value?.identities ?? null"
            :history="reading.history"
            :on-read-resource="readResourceForAnySurface"
            :on-draw-resource="store.drawResource"
            :on-reveal-resource="store.revealResource"
            @back="closeReading"
          />

          <ConversationPane
            v-else-if="surface === 'conversation' && active?.meta"
            ref="pane"
            :record="active"
            v-bind="ownGraph"
            :waiting-count="waitingInActive"
            @forest-window="chooseOwnForestWindow"
            @refresh-forest="readOwnForest"
            :drawer-open="drawerOpen"
            :drawer-tab="drawerTab"
            :pick-model="pickModelForActive"
            :first-model-picker="firstChoice.picker.value"
            :capabilities="capabilities"
            :work="work"
            :waiting="theWaitIn(conversationWaits, active.sessionId)"
            :held-work="theWorkIn(conversationWaits, active.sessionId)"
            :listed-state="listedStateOfActive"
            :provider-block="active ? store.providerBlocks.get(active.sessionId) : null"
            :named="listedNamedOfActive"
            :identity="conversationIdentity"
            :title-history="{ read: readTitleHistory, revision: workRevision }"
            :task-page-source="{
              read: readTaskPage,
              readAll: readAllTasks,
              setRules,
              revision: workRevision,
            }"
            :rename="renameConversation"
            :archive="archiveOfActive"
            :identities="agentStore.identities.value?.identities ?? null"
            :draft="drafts.read(draftKeyForActive)"
            :handing="drafts.paths.handing(draftKeyForActive)"
            :awaiting-send="drafts.awaitingSend(draftKeyForActive)"
            :cwd="active?.meta?.cwd ?? ''"
            :held="heldHere"
            :launching="store.isLaunching(active.sessionId)"
            :on-load-older="loadOlderForActive"
            :on-take-back="takeBackForAPerson"
            :on-jump-to-latest="jumpToLatestForActive"
            :on-read-workflow-output="readWorkflowOutputForActive"
            :on-read-resource="readResourceForAnySurface"
            :on-draw-resource="store.drawResource"
            :on-reveal-resource="store.revealResource"
            :on-read-instruction="readInstructionForActive"
            :on-reveal-path="revealPathForActive"
            :on-read-config-file="readConfigFileForActive"
            :on-read-child-work="readChildWorkForActive"
            :on-read-child-state="readChildStateForActive"
            :on-send-to-child="sendToChildForActive"
            :submit="send"
            :send-away="sendAfterAttaching"
            @compact-now="compactNow"
            @update:draft="(text) => drafts.write(draftKeyForActive, text)"
            @decide="decide"
            @respond="respond"
            @move="moveFromConversation"
            @open-conversation="goToTheWork"
            @open-book="(profileSlug) => openProfile(profileSlug, 'rules')"
            @interrupt="stopIt"
            :on-stop-background-work="stopBackgroundWork"
            :on-read-command-output="readCommandOutput"
            :on-read-tool-answer="readToolAnswer"
            @reopen-sign-in="activeId && reopenSignIn(activeId)"
            @open-providers="(provider) => openProviderSettings(provider, true)"
            @cancel-queued="cancelQueued"
            @stop-queued="stopQueued"
            @hand-back="activeId && handBack(activeId)"
            @check-status="activeId && checkStatus(activeId)"
            @delete="activeId && overlays.open({ kind: 'deleteConversation', sessionId: activeId })"
            @take-it-over="activeId && openConversation(activeId)"
            @refresh-config="activeId && store.refreshConfig(activeId)"
            @set-approval-mode="(mode) => activeId && store.setApprovalMode(activeId, mode)"
            @set-session-setting="(body) => activeId && store.setSessionSetting(activeId, body)"
            @end-plan-mode="(text) => activeId && store.endPlanMode(activeId, text)"
            @toggle-drawer="drawerOpen = !drawerOpen"
            @update:drawer-tab="(tab) => (drawerTab = tab)"
            @show-instructions="
              () => {
                // 318 §2.3. **Set, never toggled**: the conversation is asking for a specific screen,
                // and a flip here would shut the drawer for anyone who already had it open. Both
                // halves are persisted, so the next conversation opens where this one left it.
                drawerOpen = true
                drawerTab = 'info'
              }
            "
          >
            <template #waiting>
              <WaitingOnYou
                stack
                :within="activeAndHelpers"
                :needs-you="waitingHere"
                :clock="clock"
                :agents="agentStore.identities.value"
                @decide="decideFromOverview"
                @open-request="openRequest"
                @open-agent="(profileSlug) => openProfile(profileSlug, 'settings')"
              />
            </template>
          </ConversationPane>

          <!-- You asked for a new one — and an app with no conversation in it is not an error state,
               it is a thread waiting to be started.

               ⚠️ **It reads `v-else` and it is no longer the fallback** (095). "Nothing open" used to
               ARRIVE here, by falling past every branch above with `place` still null, and that is
               precisely what made the launcher impossible to keep: a surface reached by absence
               cannot be told apart from an absence. The election above now names it — `place` becomes
               `'new'` the moment there is nothing to elect — so this branch is entered on purpose and
               stays entered until the user leaves it. The `v-else` remains as the backstop it always
               should have been: a record whose `meta` has not arrived yet has nothing to draw, and a
               blank pane would be worse than the launcher. -->
          <!-- ⚑ **The model picker reads BroBot's own lists, already being held** (435, UI-012).
               {@link listsShown} has read them on mount, so the front door's picker costs no new
               provider child. ⛔ **`choices` is held HERE and not in the component**: see
               {@link launchChoices}, and `210` for the defect that makes it a rule. -->
          <template v-else>
            <LaunchChoicesStatus
              v-if="frontDoorChoiceError"
              :loading="false"
              :error="`Could not read launch choices. ${frontDoorChoiceError}`"
              data-cy="launch-choices-unread"
              @retry="resolveFrontDoor"
            />
            <LaunchChoicesStatus
              v-else-if="frontDoorProvider === null"
              loading
              :error="null"
              data-cy="launch-choices-loading"
            />
            <NewConversation
              v-if="frontDoorProvider !== null"
              ref="frontDoor"
              :recent="rail?.theOneList ?? null"
              :recent-error="rail?.listError ?? null"
              @open="select"
              :busy="
                frontDoorResolving ||
                frontDoorChoiceError !== null ||
                frontDoorLaunch.busy.value ||
                store.isLaunching()
              "
              :error="store.launchError.value"
              :refused-as="store.launchRefusal.value"
              :draft="drafts.read(draftSlot(null))"
              :handing="drafts.paths.handing(draftSlot(null))"
              :default-provider="frontDoorProvider"
              :last-used-connection="lastUsedConnection"
              :provider-readiness="launchReadiness"
              :default-approval-mode="frontDoorApproval"
              :approval-default-chosen="agentStore.identities.value?.defaultApprovalModeChosen"
              :capabilities="capabilities"
              :programs="programs"
              :choices="launchChoices"
              @update:choices="(next) => (launchChoices = next)"
              @auth-changed="authChangedFor"
              @open-providers="openProviderSettings"
              :submit="startFromFrontDoor"
              @cancel="store.cancelLaunch()"
              @update:draft="(text) => drafts.write(draftSlot(null), text)"
            />
          </template>
        </main>
      </div>

      <!-- A file an agent handed with a to-do, opened from Waiting on you or its corner. -->
      <CanonicalDocumentOverlay
        ref="todoDocument"
        :read="readResourceForAnySurface"
        :draw="store.drawResource"
        :reveal="store.revealResource"
      />
      <FilesLibraryPreview
        :library="filesLibrary"
        :workspace="info?.workspace.path ?? 'unread-workspace'"
        :read="readResourceForAnySurface"
        :draw="store.drawResource"
        :reveal="store.revealResource"
      />

      <!-- A provider that isn't ready opens its setup once at launch, until it is closed. -->
      <ProviderSetupAtLaunch @open-providers="openSettings('providers')" />

      <!-- One overlay at a time, over everything. Its chrome is real even where its confirms are not. -->
      <RuntimeOverlaySheets
        :capabilities="capabilities"
        :default-approval-mode="frontDoorApproval"
        :start="startFromSheet"
        :drafts="drafts"
        :recent="rail?.theOneList ?? null"
        :programs="programs"
        @settings="openSettings"
        @open="select"
        @providers="openProviderSettings"
        @auth-changed="authChangedFor"
        @archived="archivedFromTheSheet"
        @deleted="deletedFromTheSheet"
      />

      <div class="notice-region">
        <ToastStack :notice="notice" />
      </div>
      <!-- Every open popup is drawn here, newest last. -->
      <div ref="overlayLayer" class="overlay-layer" data-cy="overlay-layer"></div>
    </div>
  </MessageLinks>
</template>

<style scoped src="./RuntimeScreen.css"></style>
