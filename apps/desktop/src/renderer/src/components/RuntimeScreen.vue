<script lang="ts">
/** Where the words a launch was carrying end up. */
export type FirstMessageHome =
  /** Back on the page they were typed on — nothing opened to hold them. */
  | 'launcher'
  /** In the composer of the conversation that opened but did not manage to say them. */
  | 'conversation'
  /** Nowhere: they got out, or somebody else has already handed them back. */
  | 'nowhere'

/**
 * Where a launch's unsent first message goes once the launch and its first send have settled.
 * If a conversation opened but refused the first send, the words and paths go back to that
 * conversation's composer and it stays open. Exported and pure so tests can reach it.
 */
export function firstMessageBelongsTo(input: {
  /** The session that opened, or null for a launch that ended without one. */
  opened: string | null
  /** The launcher's error, or null (a cancelled launch has none). */
  launchError: string | null
  /** What the session said when the first message was refused, or null when it got out. */
  sendError: string | null
}): FirstMessageHome {
  // Nothing opened. With a launch error, NewConversation already restores the draft
  // (shouldRestoreDraft), so restoring it here would write it twice.
  if (input.opened === null) return input.launchError === null ? 'launcher' : 'nowhere'
  // A conversation opened: a refused first send goes back to that conversation's composer.
  return input.sendError === null ? 'nowhere' : 'conversation'
}

/**
 * Which profiles this screen asks the providers about for model lists. An ask can start a
 * provider child, so the list is deduplicated. Only profiles in `known` are asked, matching
 * the host's own no-profile refusal, since probing a profile can create its provider home.
 * Exported and pure so tests can reach it.
 */
export function profilesToProbe(input: {
  /** Every profile that exists, or `null` while the list has not arrived. */
  known: readonly string[] | null
  /** The profile the front door runs as. */
  launchChoice: string
  /** The open conversation's profile, or null when none is open. */
  openProfile: string | null
}): string[] {
  const known = input.known ?? []
  const wanted = [input.launchChoice, input.openProfile ?? '']
  return [...new Set(wanted.filter((id) => id !== '' && known.includes(id)))]
}
</script>

<script setup lang="ts">
import type { WhatAPickBecame } from '../../../shared/model-choice-contracts'
import type { HandedPath } from '../../../shared/attachment-contracts'
import { moveRequestFromWindow } from '../lib/move-request'
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  provide,
  ref,
  watch,
} from 'vue'
import type { AppInfo } from '@brobot2/shared'
import type {
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  CommandTail,
  ToolAnswer,
  CreateSessionInput,
  PermissionDecision,
  Provider,
  ProviderCapabilityMap,
  ProviderProgram,
  ProviderVersion,
  UserInputResponse,
  ResourceReading,
  WorkflowOutputResult,
  InstructionSourceResult,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import { agentName, DEFAULT_PROFILE_ID, PROVIDER_NAME } from '../../../shared/runtime-ipc'
import { useAgentStore } from '../composables/useAgentStore'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../lib/launch-choices'
import { pickInAConversation, type PickedModel } from '../lib/model-lists'
import { useModelLists } from '../composables/useModelLists'
import { useFrontDoorResolve } from '../composables/useFrontDoorResolve'
import { useUsageDoors } from '../composables/useUsageDoors'
import { useProfileSignIn } from '../composables/useProfileSignIn'
import { useClientApi, useClientProviders } from '../client-provider/injection'
import { desktopProviderApi } from '../client-provider/window'
import type { ClientDesktopApi } from '../../../shared/client-api'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import { oneReadAtATime } from '../lib/one-read-at-a-time'
import { handedBackSays } from '../lib/handing-it-back'
import {
  archiveConversation,
  dropTheirDrafts,
  lookingAfterTheyLeft,
} from '../lib/archive-and-delete'
import { profileItRunsAs, readableError } from '../lib/session-record'
import { takeBackThrough } from '../lib/take-back'
import {
  forgetPersistentPreference,
  usePersistentChoice,
  usePersistentToggle,
} from '../composables/usePersistentToggle'
import { DEFAULT_TAB, isDrawerTab, type DrawerTab } from '../lib/drawer'
import {
  attachmentsNotRestored,
  createDraftBook,
  draftKey,
  draftSlot,
  handRefusedBack,
  sweepDrafts,
} from '../lib/drafts'
import { sendOnceAttached } from '../lib/send-after-attaching'
import { conversationOfSlot, newAgentDraftSlot } from '../../../shared/saved-drafts'
import { keepTheDraftBook, SAVED_DRAFTS, withCardDrafts } from '../lib/kept-drafts'
import { appClosing } from '../lib/app-closing'
import WaitingOnYou from './WaitingOnYou.vue'
import CanonicalDocumentOverlay from './CanonicalDocumentOverlay.vue'
import RecentActivity from './RecentActivity.vue'
import { usePersonsQueue } from '../lib/persons-queue'
import { WAITING_CORNER } from '../lib/waiting-corner'
import { theWaitIn, theWorkIn } from '../lib/conversation-waits'
import type { ConversationIdentityBatchInput } from '../../../shared/conversation-title'
import { createFilesLibrary, provideFilesLibrary } from '../composables/useFilesLibrary'
import { createTeamProfileGraph, provideTeamProfileGraph } from '../composables/useTeamProfileGraph'
import FilesLibraryPreview from './FilesLibraryPreview.vue'
import { useOverlays, type ProfileSection } from '../lib/overlay-store'
import { useSessionStore } from '../composables/useSessionStore'
import { LAUNCHER, useSurface } from '../composables/useSurface'
import type { FirstMessageCameTo, LaunchDoor, SendIntent } from '../lib/session-store'
import AppTitleBar from './AppTitleBar.vue'
import ConversationPane from './ConversationPane.vue'
import MessageLinks from './MessageLinks.vue'
import LinkedHistory from './LinkedHistory.vue'
import type { WorkSearchQuery } from '../../../shared/work-search'
import { createMessageLinkResolver } from '../lib/runtime-message-links'
import IconSprite from './IconSprite.vue'
import NewConversation from './NewConversation.vue'
import { createLaunchGuard, saveFirstApproval } from '../lib/first-approval'
import { provideOverlayLayer, useModalDepth } from './OverlayHost.vue'
import { chordHeld, platformHere } from '../lib/this-computer'
import RuntimeOverlaySheets, { type SheetStart } from './RuntimeOverlaySheets.vue'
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
/**
 * The screen's runtime reads and intents from the selected client, falling back to the
 * window's own adapter when the client has none.
 */
function runtime(): ClientScreenApi {
  const api = client.screen ?? desktopProviderApi.screen
  if (api === undefined) throw new Error('The runtime is not available.')
  return api
}
/** The desktop-only operations (app info, navigation, drafts), when the client has them. */
function desktopIfAny(): ClientDesktopApi | undefined {
  return client.desktop ?? desktopProviderApi.desktop
}
function desktop(): ClientDesktopApi {
  const api = desktopIfAny()
  if (api === undefined) throw new Error('The desktop is not available.')
  return api
}
const resolveMessageLink = createMessageLinkResolver(client.sessions)
const store = useSessionStore()
/**
 * The overlay layer. It sits ON TOP of whatever surface is showing rather than being another value
 * of `place` — an overlay is a question about the thing behind it, and closing it has to give that
 * thing back exactly as it was.
 */
const overlays = useOverlays()
const openProfile = (profileSlug: string, section: ProfileSection) =>
  overlays.open({ kind: 'agentProfile', profileSlug, section })

/**
 * The agent identity rows, not runtime().profiles(), which lists provider-home folders.
 * The two can disagree; AgentIdentities.foldersWithoutARow reports the difference.
 */
const agentStore = useAgentStore()
/**
 * Re-read the identities when useRuntimeScreenReadings hears an agents or conversations
 * notice from the host. Identity rows are written outside this window too (for example by
 * create_agent). Not awaited.
 */
function refreshAgents(): void {
  void agentStore.load()
}

const persons = usePersonsQueue()

const rail = ref<InstanceType<typeof SideRail> | null>(null)
/** Whether the left menu is collapsed to its icons: by a press, or by a narrow window. */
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
 * The conversation pane, so a request can focus its card (and a launch its composer). A ref
 * call rather than a prop: focusing is a one-off event, and a prop set to the same card
 * twice would not fire again.
 */
const pane = ref<InstanceType<typeof ConversationPane> | null>(null)
const screen = useSurface(store)
const { place, activeId, active, surface, view, showConversation } = screen
const settingsTab = ref<SettingsTab>('providers')
const setupProvider = ref<Provider | null>(null)
function openProviderSettings(provider?: Provider): void {
  setupProvider.value = provider ?? null
  openSettings('providers')
  void nextTick(() => {
    if (setupProvider.value === provider) setupProvider.value = null
  })
}

function openSettings(tab: SettingsTab = 'providers'): void {
  settingsTab.value = tab
  place.value = 'settings'
}
/**
 * A person takes back the piece a service is on: the door's answer in words, or a refusal it threw
 * in the app's own sentence. The cast is read again, so the press goes once the piece has left.
 */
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

/** Show one of the conversation's paths in the file manager. */
async function revealPathForActive(target: SessionPathTarget): Promise<RevealResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-path' }
  return store.revealPath(id, target)
}

/** Read one of the conversation's config files by name. */
async function readConfigFileForActive(name: string): Promise<ConfigFileResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-path' }
  return store.readConfigFile(id, name)
}

/** The layer every open popup is drawn into, at the end of this screen's root. */
const overlayLayer = ref<HTMLElement | null>(null)
provideOverlayLayer(overlayLayer)
const sheetsOpen = useModalDepth()

/** The document overlay a to-do's files open in. */
const todoDocument = ref<InstanceType<typeof CanonicalDocumentOverlay> | null>(null)

/**
 * A person answers a to-do through the store. Returns null when the answer was taken with
 * nothing to say, { kept } with the host's sentence when taken with one, otherwise the
 * refusal (or thrown error) as a sentence. Once the store answers, the queue is looked at again.
 */
async function answerATodo(
  sessionId: string,
  request: string,
  done: boolean,
  note: string,
): Promise<string | null | { readonly kept: string }> {
  try {
    const ack = await store.answerAction(sessionId, request, done, note)
    void lookForWhatIsYours()
    if (ack.outcome !== 'taken') return ack.reason
    return ack.reason === undefined ? null : { kept: ack.reason }
  } catch (cause) {
    return readableError(cause)
  }
}

async function readResourceForAnySurface(resourceId: string): Promise<ResourceReading> {
  return store.readResource(resourceId)
}

async function readWorkflowOutputForActive(taskId: string): Promise<WorkflowOutputResult> {
  const id = activeId.value
  if (!id) return { ok: false, reason: 'no-output' }
  return store.readWorkflowOutput(id, taskId)
}

/** Read what one sub-agent did, for the conversation on screen. */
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

/**
 * Returns whether the stop landed: the running card shows Stopping while it waits and
 * clears it on false.
 */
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

/** Put the conversation on screen back on the newest page of its ledger. */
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
  openMessageDestination,
  places,
  pressed,
  readFromTheLibrary,
  reading,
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

/**
 * The approval mode a person-started conversation begins in, from the identity roster; null
 * until the roster has loaded. Both launch doors read this one value.
 */
const frontDoorApproval = computed<'ask' | 'auto' | null>(
  () => agentStore.identities.value?.defaultApprovalMode ?? null,
)

const frontDoorProvider = ref<Provider | null>(null)
const frontDoorResolving = ref(true)
const frontDoorChoiceError = ref<string | null>(null)

/** Live roster names for the screen's attention and queue readers. */
function agentHeadingFor(profileSlug: string): string {
  return agentName(profileSlug, agentStore.identities.value?.identities ?? null)
}

/** The sheet owns its presentation; both launch doors still use the same start operation. */
const startFromSheet: SheetStart = async (input, firstMessage, attachments, told) => {
  await drafts.send(newAgentDraftSlot(input.profileId), () =>
    start(input, firstMessage, attachments, 'sheet', told),
  )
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

/**
 * The program each provider runs on this computer — one a person installed, or the copy BroBot
 * carries. Read at mount and
 * whenever the person moves between places, so a program installed or updated from the form's link
 * shows on coming back. Silent when the read fails: the Providers screen reads the same answer and
 * says why.
 */
const programs = ref<Partial<Record<Provider, ProviderProgram>> | null>(null)
let programsRead = 0
async function readProgramsOnce(): Promise<void> {
  const reading = ++programsRead
  const ask = runtime().providerVersions
  if (typeof ask !== 'function') return
  try {
    const versions = await ask()
    const found: Partial<Record<Provider, ProviderProgram>> = {}
    for (const [provider, version] of Object.entries(versions) as [Provider, ProviderVersion][]) {
      if (version.program !== undefined) found[provider] = version.program
    }
    if (reading === programsRead) programs.value = found
  } catch {
    // said on the Providers screen
  }
}
const readPrograms = oneReadAtATime(readProgramsOnce)
watch(place, () => void readPrograms())

/**
 * Model lists per provider and profile (lib/model-lists.ts), which every model picker reads.
 * Kept apart from capabilities because reading a list can start a provider probe.
 */
const providerClient = useClientProviders()
const modelLists = useModelLists(providerClient)

const heldLaunchReadiness = computed(
  () =>
    Object.fromEntries(
      (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => [
        provider,
        modelLists.choices(provider)?.ready ?? null,
      ]),
    ) as Record<Provider, boolean | null>,
)

const launchReadiness = ref<Record<Provider, boolean | null>>(
  Object.fromEntries(
    (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => [provider, null]),
  ) as Record<Provider, boolean | null>,
)

function pickModelForActive(pick: PickedModel): Promise<WhatAPickBecame | null | undefined> {
  const id = activeId.value
  return id === null ? Promise.resolve(undefined) : pickInAConversation(store, id, pick)
}

/** Refresh the profile's provider facts after a credential gesture settles. */
const authRefreshes = new Map<string, () => Promise<void>>()
function authChangedFor(profileId: string, changedProvider?: Provider): void {
  for (const provider of changedProvider
    ? [changedProvider]
    : (Object.keys(PROVIDER_NAME) as Provider[])) {
    modelLists.forget(profileId, { retainAnswered: true, provider })
    const key = `${provider}:${profileId}`
    let refresh = authRefreshes.get(key)
    if (!refresh) {
      refresh = oneReadAtATime(async () => {
        if (areActionableReadsClosed()) return
        await Promise.all([
          readPrograms(),
          useProfileSignIn(provider, profileId, providerClient).check(),
          modelLists.reread(provider),
          ...listsShown.value
            .filter((shown) => shown.provider === provider)
            .map((shown) => modelLists.read(shown.provider, shown.profileId)),
        ])
      })
      authRefreshes.set(key, refresh)
    }
    void refresh()
  }
}

/**
 * Which profiles exist (provider-home folders); null until read. Re-read after a launch,
 * since a launch can create one. Limits which profiles get a model-list probe.
 */
const profiles = ref<string[] | null>(null)

async function refreshProfiles(): Promise<void> {
  try {
    profiles.value = await runtime().profiles()
  } catch {
    // Left as it was: a failed re-read keeps the last list. The startup read below is the one
    // whose failure is reported.
  }
}

/** Remove the retired reading-theme preference key, which nothing reads any more. */
forgetPersistentPreference('brobot2.chatLightTheme')
/**
 * The drawer starts open on a fresh profile; a stored choice, open or shut, wins because
 * usePersistentToggle reads storage first.
 */
const drawerOpen = usePersistentToggle('brobot2.drawerOpen', true)
const drawerTab = usePersistentChoice<DrawerTab>('brobot2.drawerTab', DEFAULT_TAB, isDrawerTab)

/**
 * Unsent words and attached paths, one slot per conversation. Kept here because the composer
 * is handed a different conversation rather than rebuilt; keepOnly prunes words and paths
 * together, and kept-drafts.ts saves the book to disk.
 */
const drafts = createDraftBook()
/**
 * The selected conversation's draft slot, bound to ConversationPane. The launcher binds
 * draftSlot(null) itself, so while it is up this names the conversation behind it.
 */
const draftKeyForActive = computed(() => draftSlot(activeId.value))

/**
 * The launcher's choices, held here because NewConversation is unmounted when a conversation
 * opens over it. In memory only; unlike the words, they are not saved across a restart.
 */
const launchChoices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
const resolveFrontDoor = useFrontDoorResolve({
  launchChoices,
  modelLists,
  heldLaunchReadiness,
  programs,
  agentStore,
  launchReadiness,
  frontDoorProvider,
  frontDoorResolving,
  frontDoorChoiceError,
})

/**
 * Prunes draft slots, words and attached paths together. Which slots stay is sweepDrafts'
 * rule, kept there so tests can run it.
 */
const draftSweep = sweepDrafts(
  drafts,
  () => store.live.value,
  () => draftKeyForActive.value,
  // Listed conversations keep their drafts whether or not anything runs them.
  () => rail.value?.listedIds ?? [],
  // Prune nothing while the app is quitting.
  () => appClosing.value,
  // A "start as agent" sheet's words are kept while its profile exists.
  () => agentStore.identities.value?.identities.map((identity) => identity.slug) ?? null,
)

/**
 * Restore the last run's drafts into their slots and save the book to disk from then on
 * (keepTheDraftBook). Stopped before unmount, not after: on a hot reload the next screen
 * sets up before onUnmounted runs, and stop hands this book over first.
 */
const draftKeeping = keepTheDraftBook({
  book: withCardDrafts(drafts, persons),
  sweep: draftSweep,
  handoff: inject(SAVED_DRAFTS, null),
  bridge: desktopIfAny(),
  closing: () => appClosing.value,
})
onBeforeUnmount(draftKeeping.stop)

/**
 * The profiles to probe for model lists: the front door's and the open conversation's (the
 * rule is profilesToProbe).
 */
const shownProfiles = computed<string[]>(() =>
  profilesToProbe({
    known: profiles.value,
    // The front door always runs as the default profile.
    launchChoice: DEFAULT_PROFILE_ID,
    // A conversation that ran as nobody has no profile to probe.
    openProfile: profileItRunsAs(active.value?.meta ?? null),
  }),
)

/**
 * The default profile's lists for every provider (the new-conversation form offers them
 * all), and the open conversation's list for its own provider only.
 */
const listsShown = computed(() => {
  const open = active.value?.meta ?? null
  return shownProfiles.value.flatMap((profileId) =>
    profileId === DEFAULT_PROFILE_ID
      ? (Object.keys(PROVIDER_NAME) as Provider[]).map((provider) => ({ provider, profileId }))
      : open === null
        ? []
        : [{ provider: open.provider, profileId }],
  )
})

watch(
  listsShown,
  (shown) => {
    for (const { provider, profileId } of shown) {
      void modelLists.read(provider, profileId, { once: true })
    }
  },
  { immediate: true },
)

function say(message: string): void {
  notice.value = message
  window.setTimeout(() => (notice.value = null), 2600)
}

/** Put a refused message back in its slot, and say so when some attachments did not fit. */
function restoreRefused(slot: string, text: string, attachments: HandedPath[]): void {
  const refused = handRefusedBack(drafts, slot, text, attachments)
  if (refused > 0) say(attachmentsNotRestored(refused))
}

/**
 * What start tells the surface that launched: navigated, opened, or refused with the host's
 * words.
 */
interface LaunchTold {
  navigated?(): void
  opened?(): void
  refused?(
    sentence: string,
    reason: import('../../../shared/runtime-ipc').LaunchRefusal | null,
  ): void
}

const frontDoorLaunch = createLaunchGuard()

async function startFromFrontDoor(
  input: CreateSessionInput,
  firstMessage: string,
  attachments: HandedPath[] = [],
): Promise<void> {
  await drafts.send(draftSlot(null), async () => {
    let accepted = false
    await frontDoorLaunch.run(async (release) => {
      accepted = await start(input, firstMessage, attachments, 'front-door', { navigated: release })
    })
    return accepted
  })
}

/**
 * The caret was in the new-conversation screen's box, and that screen is gone: it carries on into
 * the box of the conversation it started, if that is on screen and focus was left on nothing.
 */
function caretOnInto(sessionId: string): void {
  const focused = document.activeElement
  const nowhere = focused === null || focused === document.body || !focused.isConnected
  if (nowhere && place.value === null && activeId.value === sessionId) pane.value?.focusComposer()
}

async function start(
  input: CreateSessionInput,
  firstMessage: string,
  attachments: HandedPath[] = [],
  door: LaunchDoor = 'front-door',
  told: LaunchTold = {},
): Promise<boolean> {
  const from = view()
  const sessionId = await store.create(input, door, told.refused)
  if (!sessionId) return false
  if (door === 'front-door') {
    const refusal = await saveFirstApproval(
      sessionId,
      input.approvalMode,
      agentStore.identities.value?.defaultApprovalModeChosen,
      (mode) => agentStore.setApprovalDefault(mode),
    )
    if (refusal !== null) {
      // The start did not finish, so what it started is stopped: one Send leaves no hidden conversation.
      await store.close(sessionId)
      store.noteLaunchFailure(refusal)
      return false
    }
  }
  told.opened?.()
  showConversation(sessionId, from)
  told.navigated?.()
  if (door === 'front-door') void nextTick(() => caretOnInto(sessionId))
  // After a front-door launch, clear the form's model and effort: the host has recorded them
  // as the last pick, and one still held here would override later picks. The provider choice
  // stays.
  if (door === 'front-door') {
    launchChoices.value = { ...launchChoices.value, model: '', reasoningEffort: '' }
  }
  // A launch can create a profile, so re-read the list. Not awaited, so the first message is
  // not delayed.
  void refreshProfiles()
  const accepted = await store.send(sessionId, firstMessage, 'now', attachments)
  // If the first send was refused, its words go back to the new conversation's composer; the
  // conversation stays open.
  const home = firstMessageBelongsTo({
    opened: sessionId,
    launchError: null,
    sendError: store.get(sessionId)?.error ?? null,
  })
  if (home === 'conversation') restoreRefused(draftKey(sessionId), firstMessage, attachments)
  return accepted
}

/**
 * Hand the open conversation back. The view stays, now drawn from its record, and sending
 * from it takes it back.
 */
async function handBack(sessionId: string): Promise<void> {
  try {
    // The message comes from the host's answer, so a release that did not take says so.
    say(handedBackSays(await store.release(sessionId)))
  } catch (cause: unknown) {
    // A refusal is shown in the host's words.
    say(readableError(cause))
    return
  }
}

/**
 * Conversations left this window's lists: archived, or their records deleted. A view of one of
 * them closes as a view closes when its conversation stops existing, and the store lets each go.
 * The rule is `lookingAfterTheyLeft`'s.
 */
function theyLeft(conversations: readonly string[]): void {
  const next = lookingAfterTheyLeft(
    view(),
    conversations,
    store.live.value.map((record) => record.sessionId),
    LAUNCHER,
  )
  activeId.value = next.activeId
  place.value = next.place
  for (const sessionId of conversations) store.forget(sessionId)
}

/** Conversations this window archived: their unsent words wait for them, and their views close. */
function archivedHere(conversations: readonly string[]): void {
  places.markArchived(conversations, archiveKey)
  historyMoved.value += 1
  draftSweep.holdArchived(conversations)
  theyLeft(conversations)
}

/**
 * Archive the conversation on screen: resolves to the refusal, or null once it and its
 * helpers are archived and their views closed.
 */
const archiveOfActive = computed(() => {
  const sessionId = active.value?.sessionId
  if (sessionId === undefined) return undefined
  return async (): Promise<string | null> => {
    const outcome = await archiveConversation(runtime(), sessionId)
    if (!outcome.done) return outcome.refusal
    archivedHere(outcome.conversations)
    return null
  }
})

/** An Archive pressed in the delete sheet: the same closing, and the library reads again. */
function archivedFromTheSheet(conversations: readonly string[]): void {
  archivedHere(conversations)
  library.value?.reread()
}

/**
 * These conversations' records were deleted: their views close, and their drafts and
 * attached paths are dropped.
 */
function deletedHere(conversations: readonly string[]): void {
  places.markGone(conversations)
  historyMoved.value += 1
  theyLeft(conversations)
  dropTheirDrafts(drafts, conversations)
}

function deletedFromTheSheet(conversations: readonly string[]): void {
  deletedHere(conversations)
  library.value?.reread()
}

/**
 * Move this conversation onto the machine's current Claude sign-in by closing and reopening
 * it; a refused reopen reports through store.resumeError.
 */
async function reopenSignIn(sessionId: string): Promise<void> {
  await closeAndReopen(sessionId)
}

/**
 * Close one conversation and open it again. Close first: resuming a live session returns the
 * running one instead of starting a new child. Returns whether it is open again.
 */
async function closeAndReopen(sessionId: string): Promise<boolean> {
  // Read before the awaits, so a person who navigated meanwhile is not moved back.
  const from = view()
  // Hold the draft slot from before the close, because the close is what the sweep prunes on.
  return draftSweep.reopening(sessionId, async () => {
    const closed = await store.close(sessionId)
    if (!closed) return false
    const opened = await store.resume(sessionId)
    if (opened !== null) showConversation(opened, from)
    return opened !== null
  })
}

function select(sessionId: string): void {
  void openConversation(sessionId)
}

/** Keep the original slot until acceptance; queued drafts leave the composer while they wait. */
async function send(
  text: string,
  intent: SendIntent = 'now',
  attachments: HandedPath[] = [],
  sessionId = activeId.value,
): Promise<void> {
  if (!sessionId) return
  const submit = async (): Promise<boolean> => {
    const starting = store.isLaunching(sessionId)
    const record = store.get(sessionId)
    // No record: the person left it before its send, and it's continued like any recorded one.
    if ((record === null || record.phase === 'recorded') && !starting) {
      return continueIt(sessionId, text, attachments, true, true)
    }
    return store.send(sessionId, text, starting ? 'queue' : intent, attachments)
  }
  await drafts.send(draftKey(sessionId), submit, intent === 'queue')
}

/** The composer's {@link send} for a press whose composer closed while its file attached. */
function sendAfterAttaching(sessionId: string, intent: SendIntent): void {
  void sendOnceAttached(drafts, draftKey(sessionId), (text, attachments) =>
    send(text, intent, attachments, sessionId),
  )
}

/**
 * Continue a recorded conversation: store.startAndSend starts it and sends the words, with
 * its draft slot held through the start.
 */
async function continueIt(
  sessionId: string,
  text: string,
  attachments: HandedPath[],
  giveTheWordsBack: boolean,
  draftKept = false,
): Promise<boolean> {
  const from = view()
  // A send finished after the person left its conversation never moves them back to one.
  const watching = activeId.value === sessionId
  const answer: { came: FirstMessageCameTo | null } = { came: null }
  await draftSweep.reopening(sessionId, async () => {
    answer.came = await store.startAndSend(sessionId, text, attachments)
    return answer.came?.openHere ?? false
  })
  const came = answer.came
  if (
    giveTheWordsBack &&
    (came === null || !came.sent) &&
    (!draftKept || came?.tookItsPlace !== undefined)
  ) {
    restoreRefused(draftKey(came?.tookItsPlace ?? sessionId), text, attachments)
  }
  if (watching && came?.tookItsPlace !== undefined && came.openHere)
    showConversation(came.tookItsPlace, from)
  return came?.sent ?? false
}

/**
 * The drawer's confirmed Compact now: compacts the conversation on screen through
 * store.compact and leaves the composer's draft alone.
 */
function compactNow(): void {
  const sessionId = activeId.value
  if (sessionId) void store.compact(sessionId)
}

/**
 * If this conversation has a start or reopen in flight, Stop cancels it; otherwise it
 * interrupts the turn.
 */
function stopIt(): void {
  const sessionId = activeId.value
  if (!sessionId) return
  if (store.isLaunching(sessionId)) void store.cancelLaunch(sessionId)
  else void store.interrupt(sessionId)
}

/** Take back the queued message whose row was pressed, by its message id. */
function cancelQueued(messageId: string): void {
  const id = activeId.value
  if (id) void store.cancelQueuedMessage(id, messageId)
}

/** A held stop word, pressed as Stop now: the host takes it back and stops the turn, or refuses. */
function stopQueued(messageId: string): void {
  const id = activeId.value
  if (id) void store.takeBackAndStop(id, messageId)
}

function decide(requestId: string, decision: PermissionDecision): void {
  if (activeId.value) void store.respondPermission(activeId.value, requestId, decision)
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

function respond(requestId: string, response: UserInputResponse): void {
  if (activeId.value) void store.respondUserInput(activeId.value, requestId, response)
}

const attention = useRuntimeAttention({
  store,
  persons,
  agentStore,
  desktopIfAny,
  rail,
  agentHeadingFor,
})
const {
  areActionableReadsClosed,
  clock,
  conversationWaits,
  homeNeedsYou,
  lookAfterAUsageNotice,
  lookForWhatIsYours,
  waitingCount,
  waitingHere,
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
  invalidatePrograms: () => {
    programsRead++
  },
  persons,
  agentStore,
  refreshAgents,
  refreshConversationStars,
  authChangedFor,
  archivedHere,
  deletedHere,
  draftedConversations: () => [
    ...new Set(
      [...drafts.keys(), ...drafts.paths.keys()]
        .map(conversationOfSlot)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ],
  resolveMessageLink,
  goToTheWork: (sessionId) => goToTheWork(sessionId),
})
const {
  activityRead,
  activityReading,
  activityWindowMs,
  agentIdentityRevision,
  beingDone,
  chooseActivityWindow,
  chooseForestWindow,
  conversationIdentity,
  forestError,
  forestPending,
  forestWindow,
  listedNamedOfActive,
  listedStateOfActive,
  ownForestError,
  ownForestPending,
  personIdentityRevision,
  readAllTasks,
  setRules,
  readConversationForest,
  readOwnForest,
  readTaskPage,
  readTheCast,
  readTitleHistory,
  renameConversation,
  sinceLastHere,
  theForest,
  theForestView,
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
  select,
  runtime,
  say,
  answerATodo,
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

/** Handle the new-conversation and history shortcuts. */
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
  // A swipe on a Mac's trackpad and a Windows Back key, as main hears them; a mouse's side button
  // can arrive this way too, and counts once.
  stopHearingNavigate =
    desktopIfAny()?.onNavigate?.((direction) => pressed(direction === 'back' ? -1 : 1, 'main')) ??
    null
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
})
</script>

<template>
  <MessageLinks
    :resolve="resolveMessageLink"
    :open="openMessageDestination"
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
      <div class="only-for-a-reader" role="status" data-cy="persons-queue-announcement">
        {{ persons.view.value?.announcement ?? '' }}
      </div>

      <AppTitleBar :info="info" :error="infoError" />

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
          :identity-revision="workRevision + agentIdentityRevision + personIdentityRevision"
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
            :held="store.live.value.map((record) => record.sessionId)"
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
            :setup-provider="setupProvider"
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
            :forest="readConversationForest"
            :forest-pending="ownForestPending"
            :forest-error="ownForestError"
            @refresh-forest="readOwnForest"
            :drawer-open="drawerOpen"
            :drawer-tab="drawerTab"
            :pick-model="pickModelForActive"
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
            @cancel-queued="cancelQueued"
            @stop-queued="stopQueued"
            @hand-back="activeId && handBack(activeId)"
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
          />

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
            <p v-if="frontDoorChoiceError" role="status" data-cy="launch-choices-unread">
              Could not read launch choices. {{ frontDoorChoiceError }}
              <button type="button" @click="resolveFrontDoor">Try again</button>
            </p>
            <p
              v-else-if="frontDoorProvider === null"
              role="status"
              data-cy="launch-choices-loading"
            >
              Reading launch choices…
            </p>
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
