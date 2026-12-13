import { computed, inject, nextTick, onBeforeUnmount, type Ref } from 'vue'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ConversationStartChoice, CreateSessionInput } from '../../../shared/runtime-ipc'
import type { ClientDesktopApi } from '../../../shared/client-api'
import { conversationOfSlot, newAgentDraftSlot } from '../../../shared/saved-drafts'
import type { AgentStore } from '../lib/agent-store'
import type { PersonsQueue } from '../lib/persons-queue'
import type { SessionStore, FirstMessageCameTo, LaunchDoor, SendIntent } from '../lib/session-store'
import type { LaunchChoices } from '../lib/launch-choices'
import {
  attachmentsNotRestored,
  createDraftBook,
  draftKey,
  draftSlot,
  handRefusedBack,
  sweepDrafts,
} from '../lib/drafts'
import { keepTheDraftBook, SAVED_DRAFTS, withCardDrafts } from '../lib/kept-drafts'
import { sendOnceAttached } from '../lib/send-after-attaching'
import { appClosing } from '../lib/app-closing'
import { createLaunchGuard, saveFirstApproval } from '../lib/first-approval'
import { LAUNCHER, type Surface } from './useSurface'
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

export type FirstMessageHome =
  /** Back on the page they were typed on — nothing opened to hold them. */
  | 'launcher'
  /** In the composer of the conversation that opened but did not manage to say them. */
  | 'conversation'
  /** Nowhere: they got out, or somebody else has already handed them back. */
  | 'nowhere'

/** Exported for tests. */
export function firstMessageBelongsTo(input: {
  /** The session that opened, or null for a launch that ended without one. */
  opened: string | null
  /** The launcher's error, or null (a cancelled launch has none). */
  launchError: string | null
  /** The session's error after the first send, or null. */
  sendError: string | null
}): FirstMessageHome {
  // Nothing opened. With a launch error, NewConversation hands the draft back itself.
  if (input.opened === null) return input.launchError === null ? 'launcher' : 'nowhere'
  return input.sendError === null ? 'nowhere' : 'conversation'
}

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
    await drafts.send(newAgentDraftSlot(input.profileId), () =>
      start(input, firstMessage, attachments, 'sheet', told),
    )
  }

  function restoreRefused(slot: string, text: string, attachments: HandedPath[]): void {
    const refused = handRefusedBack(drafts, slot, text, attachments)
    if (refused > 0) say(attachmentsNotRestored(refused))
  }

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
        accepted = await start(input, firstMessage, attachments, 'front-door', {
          navigated: release,
        })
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
        // The start did not finish, so close what it started.
        await store.close(sessionId)
        store.noteLaunchFailure(refusal)
        return false
      }
    }
    told.opened?.()
    showConversation(sessionId, from)
    told.navigated?.()
    if (door === 'front-door') void nextTick(() => caretOnInto(sessionId))
    // Clear the form's model and effort: the host recorded them as the last pick, and a
    // held one would override later picks.
    if (door === 'front-door') {
      launchChoices.value = { ...launchChoices.value, model: '', reasoningEffort: '' }
    }
    // A launch can create a profile.
    void refreshProfiles()
    const accepted = await store.send(sessionId, firstMessage, 'now', attachments)
    const home = firstMessageBelongsTo({
      opened: sessionId,
      launchError: null,
      sendError: store.get(sessionId)?.error ?? null,
    })
    if (home === 'conversation') restoreRefused(draftKey(sessionId), firstMessage, attachments)
    // True once the words reached the conversation, sent or handed back.
    return accepted || home === 'conversation'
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
    const submit = async (): Promise<boolean> => {
      const starting = store.isLaunching(sessionId)
      const record = store.get(sessionId)
      if ((record === null || record.phase === 'recorded') && !starting) {
        const selected = choice ?? firstChoice.choiceFor(record) ?? undefined
        if (firstChoice.needsChoice(record) && selected === undefined) return false
        return continueIt(sessionId, text, attachments, true, true, selected)
      }
      return store.send(sessionId, text, starting ? 'queue' : intent, attachments)
    }
    await drafts.send(draftKey(sessionId), submit, intent === 'queue')
  }

  /** Keep the pair shown when an attaching file outlives its composer. */
  const sendAfterAttaching = computed(() => {
    const choice = firstChoice.choiceFor(active.value ?? null) ?? undefined
    return (sessionId: string, intent: SendIntent): void => {
      void sendOnceAttached(drafts, draftKey(sessionId), (text, attachments) =>
        send(text, intent, attachments, sessionId, choice),
      )
    }
  })

  async function continueIt(
    sessionId: string,
    text: string,
    attachments: HandedPath[],
    giveTheWordsBack: boolean,
    draftKept = false,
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
    startFromFrontDoor,
    startFromSheet,
    send,
    sendAfterAttaching,
    reopenSignIn,
    compactNow,
    stopIt,
    cancelQueued,
    stopQueued,
  }
}
