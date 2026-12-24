import { startConversation } from '../lib/start-conversation'
import { sendFromConversation } from '../lib/send-from-conversation'
import { computed, inject, nextTick, onBeforeUnmount, ref, type Ref } from 'vue'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ConversationStartChoice, CreateSessionInput } from '../../../shared/runtime-ipc'
import type { ClientDesktopApi } from '../../../shared/client-api'
import { conversationOfSlot, newAgentDraftSlot } from '../../../shared/saved-drafts'
import type { AgentStore } from '../lib/agent-store'
import type { PersonsQueue } from '../lib/persons-queue'
import type {
  SessionStore,
  FirstMessageCameTo,
  LaunchDoor,
  LaunchRefused,
  SendIntent,
} from '../lib/session-store'
import type { LaunchChoices } from '../lib/launch-choices'
import {
  attachmentsNotRestored,
  createDraftBook,
  draftKey,
  draftSlot,
  handRefusedBack,
  sendPastTheBox,
  sweepDrafts,
} from '../lib/drafts'
import { keepTheDraftBook, SAVED_DRAFTS, withCardDrafts } from '../lib/kept-drafts'
import { createSendAfterAttaching } from '../lib/send-after-attaching'
import { appClosing } from '../lib/app-closing'
import { createLaunchGuard } from '../lib/first-approval'
import { LAUNCHER, type Surface } from './useSurface'
import type { StartBehind } from '../lib/new-conversation-props'
import type { useRuntimeNavigation } from './useRuntimeNavigation'
import type { useFirstConversationChoice } from './useFirstConversationChoice'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type SessionLibrary from '../components/SessionLibrary.vue'
import {
  archiveConversation,
  dropTheirDrafts,
  lookingAfterTheyLeft,
} from '../lib/archive-and-delete'
import { readableError } from '../lib/session-record'
import { couldNotCheck } from '../lib/taking-over'
import { handedBackSays } from '../lib/handing-it-back'
import type SideRail from '../components/SideRail.vue'
import type ConversationPane from '../components/ConversationPane.vue'
import type { SheetStart } from '../components/RuntimeOverlaySheets.vue'

export { firstMessageBelongsTo } from '../lib/start-conversation'

/** Keeps conversation drafts through launch, send, queue, archive, deletion and sign-in reopen outcomes. */
export function useRuntimeConversations({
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
  navigation,
  library,
}: {
  store: SessionStore
  agentStore: AgentStore
  screen: Surface
  rail: Ref<InstanceType<typeof SideRail> | null>
  pane: Ref<InstanceType<typeof ConversationPane> | null>
  persons: PersonsQueue
  desktop: () => ClientDesktopApi
  launchChoices: Ref<LaunchChoices>
  firstChoice: ReturnType<typeof useFirstConversationChoice>
  refreshProfiles: () => Promise<void>
  say: (message: string) => void
  runtime: () => ClientScreenApi
  navigation: Pick<
    ReturnType<typeof useRuntimeNavigation>,
    'places' | 'archiveKey' | 'historyMoved'
  >
  library: Ref<InstanceType<typeof SessionLibrary> | null>
}) {
  const { activeId, active, place, view, showConversation } = screen
  const { places, archiveKey, historyMoved } = navigation
  /** The approval mode a person-started conversation begins in; both launch doors read it. */
  const frontDoorApproval = computed<'ask' | 'auto' | null>(
    () => agentStore.identities.value?.defaultApprovalMode ?? null,
  )

  /**
   * Unsent words and attached paths, one slot per conversation. Held here because the
   * composer is handed a different conversation rather than rebuilt.
   */
  const drafts = createDraftBook()
  /**
   * The selected conversation's draft slot, bound to ConversationPane. The launcher binds
   * draftSlot(null) itself, so while it is up this names the conversation behind it.
   */
  const draftKeyForActive = computed(() => draftSlot(activeId.value))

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
   * Stopped before unmount: stop saves this book, so a screen set up after this one reads
   * the latest drafts.
   */
  const draftKeeping = keepTheDraftBook({
    book: withCardDrafts(drafts, persons),
    sweep: draftSweep,
    handoff: inject(SAVED_DRAFTS, null),
    bridge: desktop(),
    closing: () => appClosing.value,
  })
  onBeforeUnmount(draftKeeping.stop)

  const startFromSheet: SheetStart = async (input, firstMessage, attachments, told) => {
    await drafts.sendFromPage(newAgentDraftSlot(input.profileId), (opened) =>
      start(input, firstMessage, attachments, 'sheet', {
        refused: told.refused,
        opened(sessionId) {
          told.opened?.()
          opened(sessionId)
        },
      }),
    )
  }

  function restoreRefused(slot: string, text: string, attachments: HandedPath[]): void {
    const refused = handRefusedBack(drafts, slot, text, attachments)
    if (refused > 0) say(attachmentsNotRestored(refused))
  }

  interface LaunchTold {
    navigated?(): void
    opened?(sessionId: string): void
    refused?: LaunchRefused | undefined
    /** Whether the person began another conversation meanwhile: this one then opens in the list only. */
    behind?(): boolean
  }

  const frontDoorLaunch = createLaunchGuard()
  /** The start the page waits for, until the person begins another conversation. */
  let atTheDoor: { readonly input: CreateSessionInput; readonly release: () => void } | null = null
  const putBehind = ref<readonly StartBehind[]>([])
  const startsBehind = computed(() => putBehind.value.filter(({ key }) => store.isLaunching(key)))

  async function startFromFrontDoor(
    input: CreateSessionInput,
    firstMessage: string,
    attachments: HandedPath[] = [],
  ): Promise<void> {
    await drafts.sendFromPage(draftSlot(null), async (opened) => {
      let accepted = false
      await frontDoorLaunch.run(async (release) => {
        const mine = { input, release }
        atTheDoor = mine
        accepted = await start(input, firstMessage, attachments, 'front-door', {
          opened,
          navigated: release,
          behind: () => atTheDoor !== mine,
        })
        if (atTheDoor === mine) atTheDoor = null
      })
      return accepted
    })
  }

  /** An empty page at once: a start still on its way goes on behind it. */
  function newConversation(): void {
    const key = atTheDoor === null ? null : store.putLaunchBehind()
    if (key !== null && atTheDoor !== null) {
      const { input, release } = atTheDoor
      atTheDoor = null
      putBehind.value = [...startsBehind.value, { key, connectionId: input.connectionId }]
      drafts.putBehind(draftSlot(null), (count) => say(attachmentsNotRestored(count)))
      release()
    }
    place.value = LAUNCHER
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
    return startConversation(store, input, firstMessage, attachments, {
      door,
      approvalChosen: agentStore.identities.value?.defaultApprovalModeChosen,
      saveApproval: (mode) => agentStore.setApprovalDefault(mode),
      refused: told.refused,
      opened(sessionId) {
        told.opened?.(sessionId)
        const behind = told.behind?.() === true
        if (!behind) showConversation(sessionId, from)
        told.navigated?.()
        if (door === 'front-door' && !behind) {
          void nextTick(() => caretOnInto(sessionId))
          launchChoices.value = { ...launchChoices.value, model: '', reasoningEffort: '' }
        }
        void refreshProfiles()
      },
      restore: (id, text, paths) => restoreRefused(draftKey(id), text, paths),
    })
  }

  /** Closing and reopening moves the conversation onto the machine's current sign-in. */
  async function reopenSignIn(sessionId: string): Promise<void> {
    await closeAndReopen(sessionId)
  }

  /**
   * Close first: resuming a live session returns the running one rather than starting a new child.
   */
  async function closeAndReopen(sessionId: string): Promise<boolean> {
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

  /** Keep the original slot until acceptance; queued drafts leave the composer while they wait. */
  async function send(
    text: string,
    intent: SendIntent = 'now',
    attachments: HandedPath[] = [],
    sessionId = activeId.value,
    choice?: ConversationStartChoice,
  ): Promise<void> {
    if (!sessionId) return
    const submit = () => submitTo(sessionId, text, intent, attachments, choice)
    await drafts.send(draftKey(sessionId), submit, intent === 'queue')
  }

  const submitTo = (
    sessionId: string,
    text: string,
    intent: SendIntent,
    attachments: HandedPath[],
    choice?: ConversationStartChoice,
  ): Promise<boolean> =>
    sendFromConversation(store, sessionId, text, intent, attachments, {
      firstChoice,
      choice,
      continueIt: (selected) => continueIt(sessionId, text, attachments, selected),
    })

  /** A suggested answer pressed under a message. */
  async function sendAnswer(text: string, intent: SendIntent): Promise<void> {
    const id = activeId.value
    if (id) await sendPastTheBox(drafts, draftKey(id), text, () => submitTo(id, text, intent, []))
  }

  /** Keep the pair shown when an attaching file outlives its composer. */
  const sendAfterAttaching = computed(() =>
    createSendAfterAttaching(drafts, () => firstChoice.choiceFor(active.value ?? null), send),
  )

  async function continueIt(
    sessionId: string,
    text: string,
    attachments: HandedPath[],
    choice?: ConversationStartChoice,
  ): Promise<boolean> {
    const from = view()
    // A send finished after the person left its conversation never moves them back to one.
    const watching = activeId.value === sessionId
    const answer: { came: FirstMessageCameTo | null } = { came: null }
    await draftSweep.reopening(sessionId, async () => {
      answer.came = await store.startAndSend(sessionId, text, attachments, choice)
      return answer.came?.openHere ?? false
    })
    const came = answer.came
    if (came?.tookItsPlace !== undefined && !came.sent) {
      restoreRefused(draftKey(came.tookItsPlace), text, attachments)
    }
    if (watching && came?.tookItsPlace !== undefined && came.openHere)
      showConversation(came.tookItsPlace, from)
    return came?.sent ?? false
  }

  function compactNow(): void {
    const sessionId = activeId.value
    if (sessionId) void store.compact(sessionId)
  }

  function stopIt(): void {
    const sessionId = activeId.value
    if (!sessionId) return
    if (store.isLaunching(sessionId)) void store.cancelLaunch(sessionId)
    else void store.interrupt(sessionId)
  }

  function cancelQueued(messageId: string): void {
    const id = activeId.value
    if (id) void store.cancelQueuedMessage(id, messageId)
  }

  /** A held stop word, pressed as Stop now: the host takes it back and stops the turn, or refuses. */
  function stopQueued(messageId: string): void {
    const id = activeId.value
    if (id) void store.takeBackAndStop(id, messageId)
  }

  async function checkStatus(sessionId: string): Promise<void> {
    if ((await store.look(sessionId, 'check-status')) === null) {
      say(couldNotCheck(store.lookError.value))
    }
  }

  /** The view stays, drawn from its record; sending from it takes it back. */
  async function handBack(sessionId: string): Promise<void> {
    try {
      say(handedBackSays(await store.release(sessionId)))
    } catch (cause: unknown) {
      say(readableError(cause))
      return
    }
  }

  /** Conversations left this window's lists, archived or deleted. */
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

  const draftedConversations = () => [
    ...new Set(
      [...drafts.keys(), ...drafts.paths.keys()]
        .map(conversationOfSlot)
        .filter((id): id is string => typeof id === 'string'),
    ),
  ]
  return {
    checkStatus,
    handBack,
    archivedHere,
    archiveOfActive,
    archivedFromTheSheet,
    deletedHere,
    deletedFromTheSheet,
    drafts,
    draftedConversations,
    draftKeyForActive,
    frontDoorApproval,
    frontDoorLaunch,
    newConversation,
    startsBehind,
    startFromFrontDoor,
    startFromSheet,
    send,
    sendAnswer,
    sendAfterAttaching,
    reopenSignIn,
    compactNow,
    stopIt,
    cancelQueued,
    stopQueued,
  }
}
