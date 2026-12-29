import { startConversation } from '../lib/start-conversation'
import { sendFromConversation } from '../lib/send-from-conversation'
import { computed, inject, nextTick, onBeforeUnmount, type Ref } from 'vue'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ConversationStartChoice, CreateSessionInput } from '../../../shared/runtime-ipc'
import type { ClientDesktopApi } from '../../../shared/client-api'
import { newAgentDraftSlot } from '../../../shared/saved-drafts'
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
import type { ModelLists } from '../lib/model-lists'
import {
  attachmentsNotRestored,
  createDraftBook,
  draftedConversations,
  draftKey,
  draftSlot,
  handRefusedBack,
  sweepDrafts,
} from '../lib/drafts'
import { keepTheDraftBook, SAVED_DRAFTS, withCardDrafts } from '../lib/kept-drafts'
import { createSendAfterAttaching } from '../lib/send-after-attaching'
import { appClosing } from '../lib/app-closing'
import { createLaunchGuard } from '../lib/first-approval'
import { LAUNCHER, type Surface } from './useSurface'
import type { useRuntimeNavigation } from './useRuntimeNavigation'
import type { useFirstConversationChoice } from './useFirstConversationChoice'
import type { ClientScreenApi } from '../../../shared/client-screen-api'
import type { ArchiveOutcome } from '../../../shared/conversation-archive'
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

/** How a start the person didn't press themselves went; `why` is the app's own sentence. */
export type StartEnded =
  | { readonly is: 'sent' }
  | { readonly is: 'not-started'; readonly why: string | null }
  /** It opened, but the words didn't go. */
  | { readonly is: 'not-sent'; readonly why: string | null; readonly inItsBox: boolean }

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
  modelLists,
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
  modelLists: ModelLists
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
    // The assistant's is known by its mark, before the list has it.
    () => [
      ...(rail.value?.listedIds ?? []),
      ...(agentStore.identities.value?.assistant
        ? [agentStore.identities.value.assistant.conversation]
        : []),
    ],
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
    restored?(): void
  }

  const frontDoorLaunch = createLaunchGuard()

  async function startFromFrontDoor(
    input: CreateSessionInput,
    firstMessage: string,
    attachments: HandedPath[] = [],
  ): Promise<void> {
    await drafts.sendFromPage(draftSlot(null), async (opened) => {
      let accepted = false
      await frontDoorLaunch.run(async (release) => {
        accepted = await start(input, firstMessage, attachments, 'front-door', {
          opened,
          navigated: release,
        })
      })
      return accepted
    })
  }

  /** Both launchers can open a covered conversation. Leave a focus chosen meanwhile alone. */
  async function caretOnInto(sessionId: string, door: LaunchDoor): Promise<void> {
    const here = () => place.value === null && activeId.value === sessionId
    if (!here()) return
    if (pane.value?.uncover()) await nextTick()
    else if (door === 'sheet') return

    const focused = document.activeElement
    const nowhere = focused === null || focused === document.body || !focused.isConnected
    if (nowhere && here()) pane.value?.focusComposer()
  }

  async function start(
    input: CreateSessionInput,
    firstMessage: string,
    attachments: HandedPath[] = [],
    door: LaunchDoor = 'front-door',
    told: LaunchTold = {},
  ): Promise<boolean> {
    const from = view()
    const chosen = launchChoices.value
    return startConversation(store, input, firstMessage, attachments, {
      door,
      approvalChosen: agentStore.identities.value?.defaultApprovalModeChosen,
      saveApproval: (mode) => agentStore.setApprovalDefault(mode),
      refused: told.refused,
      lists: modelLists,
      opened(sessionId) {
        told.opened?.(sessionId)
        showConversation(sessionId, from)
        told.navigated?.()
        void nextTick(() => caretOnInto(sessionId, door))
        if (door === 'front-door') {
          // What was picked since is for the next conversation.
          if (launchChoices.value === chosen)
            launchChoices.value = { ...chosen, model: '', reasoningEffort: '' }
        }
        void refreshProfiles()
      },
      restore: (id, text, paths) => {
        told.restored?.()
        restoreRefused(draftKey(id), text, paths)
      },
    })
  }

  /** Starts a conversation with words the person's assistant passes on, and says how that went. */
  async function startForThePerson(
    input: CreateSessionInput & { passedOnBy: string },
    words: string,
  ): Promise<StartEnded> {
    let opened: string | null = null
    let why: string | null = null
    let inItsBox = false
    const sent = await start(input, words, [], 'sheet', {
      opened: (sessionId) => (opened = sessionId),
      refused: (sentence) => (why = sentence),
      restored: () => (inItsBox = true),
    })
    if (opened === null) return { is: 'not-started', why }
    if (sent && !inItsBox) return { is: 'sent' }
    return { is: 'not-sent', why: store.get(opened)?.error ?? null, inItsBox }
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
    onScreen?: string,
  ): Promise<boolean> =>
    sendFromConversation(
      store,
      sessionId,
      text,
      intent,
      attachments,
      {
        firstChoice,
        choice,
        continueIt: (selected) => continueIt(sessionId, text, attachments, selected, onScreen),
      },
      onScreen,
    )

  /** A suggested answer pressed under a message. */
  async function sendAnswer(text: string, intent: SendIntent): Promise<void> {
    const id = activeId.value
    if (id) await drafts.sendPastTheBox(draftKey(id), text, () => submitTo(id, text, intent, []))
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
    onScreen?: string,
  ): Promise<boolean> {
    const from = view()
    // A send finished after the person left its conversation never moves them back to one.
    const watching = activeId.value === sessionId
    const answer: { came: FirstMessageCameTo | null } = { came: null }
    await draftSweep.reopening(sessionId, async () => {
      answer.came = await store.startAndSend(sessionId, text, attachments, choice, onScreen)
      return answer.came?.openHere ?? false
    })
    const came = answer.came
    // The assistant's small window, which alone says what is on the screen, takes its words back itself.
    if (came?.tookItsPlace !== undefined && !came.sent && onScreen === undefined) {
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

  async function stopIt(sessionId = activeId.value): Promise<void> {
    if (!sessionId) return
    if (store.isLaunching(sessionId)) await store.cancelLaunch(sessionId)
    else await store.interrupt(sessionId)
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
    for (const sessionId of conversations) store.forget(sessionId, 'archived-or-deleted')
  }

  /** Conversations this window archived: their unsent words wait for them, and their views close. */
  function archivedHere(conversations: readonly string[]): void {
    places.markArchived(conversations, archiveKey)
    historyMoved.value += 1
    draftSweep.holdArchived(conversations)
    theyLeft(conversations)
  }

  /** Archives this conversation and the helpers below it, and closes their views. */
  async function archive(sessionId: string): Promise<ArchiveOutcome> {
    const outcome = await archiveConversation(runtime(), sessionId)
    if (outcome.done) archivedFromTheSheet(outcome.conversations)
    return outcome
  }

  /** The Archive press on the conversation on screen: resolves to the refusal, or null. */
  const archiveOfActive = computed(() => {
    const sessionId = active.value?.sessionId
    if (sessionId === undefined) return undefined
    return async (): Promise<string | null> => {
      const outcome = await archive(sessionId)
      return outcome.done ? null : outcome.refusal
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

  return {
    checkStatus,
    handBack,
    archivedHere,
    archive,
    archiveOfActive,
    archivedFromTheSheet,
    deletedHere,
    deletedFromTheSheet,
    drafts,
    draftedConversations: () => draftedConversations(drafts),
    draftKeyForActive,
    frontDoorApproval,
    frontDoorLaunch,
    startFromFrontDoor,
    startFromSheet,
    startForThePerson,
    send,
    sendAnswer,
    sendAfterAttaching,
    reopenSignIn,
    compactNow,
    stopIt,
    submitTo,
    cancelQueued,
    stopQueued,
  }
}
