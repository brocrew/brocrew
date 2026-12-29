import type { Provider } from '@brobot2/shared'
import type { TranscriptTarget } from '../../../shared/transcript-target'
import type { PersonsQueueAnswer } from '../../../shared/persons-published'
import type { MoveRequestAck } from '../../../shared/move-contracts'
import type { LedgerWalk, PersonsDecision } from '../../../shared/question-contracts'
import type { WhatEachConversationIsWaitingOn, WorkGivenOut } from '../../../shared/task-contracts'
import type { WhatAPickBecame } from '../../../shared/model-choice-contracts'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ComputedRef, Ref } from 'vue'
import type { HeldMessages } from './held-messages'
import type { WhoCalledWhom } from '../../../shared/who-called-whom'
import type { LimitsDisplayAnswer } from '../../../shared/limits-display'
import type { RecentActivityReading } from '../../../shared/recent-activity'
import type { WorkspaceReading } from '../../../shared/workspace-reading'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type {
  ForestReading,
  ForestListed,
  ForestNodesPage,
  ForestScope,
} from '../../../shared/the-whole-forest'
import type {
  AnswerAck,
  CreateSessionInput,
  ConversationStartChoice,
  PermissionDecision,
  ReleasedSession,
  SetSessionSettingInput,
  UserInputResponse,
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  CommandTail,
  ToolAnswer,
  ChildWorkResult,
  ResourceDrawing,
  ResourceReading,
  ResourceReveal,
  WorkflowOutputResult,
  InstructionSourceResult,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
  LaunchRefusal,
  FirstMessageNotSent,
  ProcessMemory,
  RuntimeStatesMessage,
} from '../../../shared/runtime-ipc'
import type { ProviderBlockStore } from './provider-limit-facts'
import type { SessionRecord } from './session-record'

/**
 * `openHere`: whether this window holds the conversation live after adoption.
 * `tookItsPlace` is the conversation the host handed over instead; `openHere` is then about it.
 */
export type FirstMessageCameTo =
  | { readonly sent: true; readonly openHere: boolean; readonly tookItsPlace?: string }
  | {
      readonly sent: false
      readonly refusal: FirstMessageNotSent['notSent']
      readonly openHere: boolean
      readonly tookItsPlace?: string
    }

/**
 * `press` lets the host claim a conversation running with no window. `again` does so only for one
 * that was drawn here while nothing ran it.
 */
export type LookedBy = 'press' | 'again' | 'check-status'

export type LaunchDoor = 'front-door' | 'sheet'
export type SendIntent =
  /** An ordinary turn. Queued instead if the session is no longer idle by then. */
  | 'now'
  /** Stop the running turn and send this instead. */
  | 'interrupt'
  /** Send after the running turn finishes. */
  | 'queue'

/** Only the outer fields are readonly. */
export type SessionSnapshot = Readonly<SessionRecord>

/** Hears why a start was refused, with what its program printed as it ended. */
export type LaunchRefused = (
  sentence: string,
  reason: LaunchRefusal | null,
  detail: string | null,
) => void

export interface SessionStore {
  readonly providerBlocks: ProviderBlockStore
  hearProviderStates(message: RuntimeStatesMessage): void
  /** Adopted records (with `meta`) not in phase `recorded`. */
  readonly live: ComputedRef<readonly SessionSnapshot[]>
  get(sessionId: string): SessionSnapshot | null
  isLive(sessionId: string): boolean
  /** The front door's start failure only. Reopens, looks and the sheet have their own refs. */
  readonly launchError: Readonly<Ref<string | null>>
  /**
   * The word main refused the front door's current start with, or `null`. Cleared on every launch.
   */
  readonly launchRefusal: Readonly<Ref<LaunchRefusal | null>>
  /** What its program printed as that start failed, or `null`. */
  readonly launchDetail: Readonly<Ref<string | null>>
  /** Why a reopen or a start-and-send failed. */
  readonly resumeError: Readonly<Ref<string | null>>
  /** Written only by look. */
  readonly lookError: Readonly<Ref<string | null>>
  /** The StartAsAgent sheet's start failure, kept apart from launchError. */
  readonly placedError: Readonly<Ref<string | null>>
  /** Report the front door's failure after its conversation was started. */
  noteLaunchFailure(sentence: string): void
  /** Says beside a conversation's box why something pressed there did not go. */
  noteSessionFailure(sessionId: string, sentence: string): void
  /**
   * `sessionId` names a reopen or start-and-send; omitted, the front door's new conversation.
   * Per gesture because the launcher and a reopen can launch at once.
   */
  isLaunching(sessionId?: string): boolean
  /** Whether the StartAsAgent sheet's launch is in flight. */
  isPlacing(): boolean

  /**
   * `door` picks the error ref and in-flight flag: launchError/isLaunching for the front door,
   * placedError/isPlacing for the sheet. Resolves to `null` when the launch failed or was
   * cancelled.
   */
  create(
    input: CreateSessionInput,
    door?: LaunchDoor,
    /**
     * Called with this launch's refusal even if a later launch replaced it; not called on Cancel.
     */
    refused?: LaunchRefused,
  ): Promise<string | null>
  resume(sessionId: string): Promise<string | null>
  /**
   * Draws one conversation here without starting it. Resolves to the id it is drawn under, or
   * `null`. lookError says why when the host call failed.
   */
  look(sessionId: string, by?: LookedBy): Promise<string | null>
  /**
   * Drops a recorded record and tells the host this window stopped looking; a live one is kept,
   * unless its conversation was archived or deleted: that can run on until its server is back.
   * While a hand-over or command is out, the drop waits for it. Why its last message did not go is
   * kept for the next press, unless the person left nothing unsent there.
   */
  forget(sessionId: string, left?: 'nothing-unsent' | 'archived-or-deleted'): void
  /**
   * Holds a conversation just made here until the answer is called: one that ends before the page
   * turns to it would otherwise be let go, and the page would open on nothing.
   */
  keepUntilShown(sessionId: string): () => void
  /**
   * A provider's connections changed, so what refused a message may be put right: the kept reasons
   * go, and the next send says any that still holds. A refused sign-in stays; its box asks again.
   */
  connectionsMoved(provider: Provider): void
  /** The screen shows this conversation again: a let-go still waiting for it is called off. */
  keep(sessionId: string): void
  /**
   * Sends the first message to a recorded conversation and starts it in one host call.
   * Cancellable like a reopen. Attachments cross as a plain copy (a Vue Proxy cannot be cloned).
   * Resolves to `null` when the call rejected.
   */
  startAndSend(
    sessionId: string,
    text: string,
    attachments: readonly HandedPath[],
    choice?: ConversationStartChoice,
    onScreen?: string,
  ): Promise<FirstMessageCameTo | null>
  /**
   * `sessionId` names a reopen or start-and-send; omitted, the front door's new conversation.
   * A cancelled launch reports no error. Resolves to whether the host stopped something.
   */
  cancelLaunch(sessionId?: string): Promise<boolean>
  /** cancelLaunch for the sheet's launch. */
  cancelPlaced(): Promise<boolean>
  /**
   * Adopts what the host is running for this window; a new store (load or HMR) knows nothing of it.
   * Also run for events about unknown sessions. Resolves to the ids adopted.
   */
  attachOpen(): Promise<string[]>
  /**
   * Takes over a running conversation nobody owns. Resolves `false` if already adopted here;
   * rejects with the host's refusal.
   */
  claim(sessionId: string): Promise<boolean>
  /**
   * Gives a conversation back to nobody. Resolves to the host's account of it after the release.
   * Rejects with the host's refusal.
   */
  release(sessionId: string): Promise<ReleasedSession>
  personsQueue(): Promise<PersonsQueueAnswer | null>
  /**
   * Requests only a person may settle, across every conversation. `null` when the read did not
   * answer.
   */
  decisionsForAPerson(): Promise<LedgerWalk<PersonsDecision> | null>
  readLimitsDisplay(): Promise<LimitsDisplayAnswer | null>
  /** `null` when the read did not answer, which is not a reading with every scope uncounted. */
  readWorkspace(): Promise<WorkspaceReading | null>
  /** `null` when the read did not answer; an empty list would claim nothing is running. */
  whatIsBeingDone(): Promise<WhatIsBeingDone | null>
  /** `null` when the read did not answer; an empty list would claim nothing is waiting. */
  whatEachConversationIsWaitingOn(): Promise<WhatEachConversationIsWaitingOn | null>
  forestReading(scope: ForestScope): Promise<ForestReading | null>
  forestNodes(
    reading: ForestListed,
    conversations: readonly string[],
  ): Promise<ForestNodesPage | null>
  /**
   * `null` when the call did not answer; the caller then draws no figure, as a kept one may be
   * stale.
   */
  processMemory(): Promise<ProcessMemory | null>
  /** `null` when the read did not answer; an empty reading would say nothing happened. */
  recentActivity(from: number, to: number): Promise<RecentActivityReading | null>
  /**
   * `null` when the read did not answer; an empty walk would say this conversation gave no work.
   */
  workGivenBy(sessionId: string): Promise<LedgerWalk<WorkGivenOut> | null>
  /** One aggregate read, so the band has a single `readAt`. `null` when the read did not answer. */
  whoCalledWhom(sessionId: string): Promise<WhoCalledWhom | null>
  /** What became of the held messages whose rows are on screen. */
  readonly heldMessages: HeldMessages
  /** `false` when the host call failed or this window holds no record. */
  send(
    sessionId: string,
    text: string,
    intent?: SendIntent,
    /** Carried by whichever bridge call the intent picks. */
    attachments?: readonly HandedPath[],
    /** What is on the person's screen, told beside their words to their assistant only. */
    onScreen?: string,
    /** The assistant that passes these words on. */
    passedOnBy?: string,
  ): Promise<boolean>
  /** `false` when the host call failed or this window holds no record. */
  queueMessage(sessionId: string, text: string): Promise<boolean>
  /**
   * `messageId` is the pressed row's own, so a stale row is refused, not another message taken
   * back.
   */
  cancelQueuedMessage(sessionId: string, messageId: string): Promise<void>
  /** Takes a held message back and stops the turn in one host call. */
  takeBackAndStop(sessionId: string, messageId: string): Promise<void>
  /**
   * Resolves to the words to show for the answer, or `null`. The host is asked even with no record
   * here.
   */
  respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    cardOrdinal?: number,
  ): Promise<string | null>
  /** The host is asked even with no record of the asker. A thrown call resolves to a refusal. */
  decideMoveRequest(
    sessionId: string,
    requestId: string,
    decision: 'move' | 'here',
  ): Promise<MoveRequestAck>
  respondUserInput(
    sessionId: string,
    requestId: string,
    response: UserInputResponse,
    cardOrdinal?: number,
    /** Called when the host's ack is `taken`, including one that carries a reason. */
    onTaken?: () => void,
  ): Promise<string | null>
  /**
   * Rejects as the bridge does. A refusal that leaves the to-do closed marks its card failed.
   * The host is asked even without a record here.
   */
  answerAction(
    sessionId: string,
    requestId: string,
    done: boolean,
    note: string,
  ): Promise<AnswerAck>
  interrupt(sessionId: string): Promise<void>
  /**
   * `true` means the stop was asked, not that the work ended (`background_work.ended` follows).
   * `false` also covers no record here and a failed call.
   */
  stopBackgroundWork(sessionId: string, id: string): Promise<boolean>
  /** `null` when the output is not held or the call failed. */
  readCommandOutput(sessionId: string, toolCallId: string): Promise<CommandTail | null>
  /** `null` when nothing is held for the call or the call failed. */
  readToolAnswer(sessionId: string, toolCallId: string): Promise<ToolAnswer | null>
  /** `false` when the close was refused or never asked (no record here). */
  close(sessionId: string): Promise<boolean>
  /**
   * Resolves after any prepend so the view can restore scroll; a failure goes on the session's
   * `error`.
   */
  loadOlder(sessionId: string): Promise<void>
  ensureTargetWindow(
    sessionId: string,
    target: TranscriptTarget,
    current: () => boolean,
  ): Promise<{ itemId: string } | 'missing' | 'read-failed' | null>
  /** Re-reads the newest page so live events have somewhere to land after paging back. */
  jumpToLatest(sessionId: string): Promise<void>
  /** Names the run, never a path. A failed call resolves to a refusal. */
  readWorkflowOutput(sessionId: string, taskId: string): Promise<WorkflowOutputResult>
  /**
   * `index` is a row of the provider's reported list, never a path. A failed call resolves to a
   * refusal.
   */
  readInstructionSource(sessionId: string, index: number): Promise<InstructionSourceResult>
  /**
   * Takes no sessionId: the id names a row in main's resource table. A failed call resolves to a
   * refusal.
   */
  readResource(resourceId: string): Promise<ResourceReading>
  /** A failed call resolves to a refusal, as readResource's does. */
  drawResource(resourceId: string): Promise<ResourceDrawing>
  /** A failed call resolves to a refusal. */
  revealResource(resourceId: string): Promise<ResourceReveal>
  /** Takes a target, never a path. A failed call resolves to a refusal. */
  revealPath(sessionId: string, target: SessionPathTarget): Promise<RevealResult>
  /** By the name the provider config gave the file, never a path. */
  readConfigFile(sessionId: string, name: string): Promise<ConfigFileResult>
  /** A failed call resolves to `unknown-agent`. */
  readChildWork(sessionId: string, what: ChildWorkInput): Promise<ChildWorkResult>
  /** A failed call resolves to `unreachable`. */
  readChildState(sessionId: string, agentId: string): Promise<ChildStateResult>
  sendToChild(sessionId: string, agentId: string, text: string): Promise<ChildSendResult>
  refreshConfig(sessionId: string): Promise<void>
  /** Compact a conversation, held in this window or not; the host's refusal, or null. */
  compact(sessionId: string): Promise<string | null>
  /**
   * Takes effect from the next turn. `approvalMode` comes from the host, never from the request;
   * a refusal puts back the host's last pending mode.
   */
  setApprovalMode(sessionId: string, mode: 'ask' | 'auto'): Promise<void>
  /** Without `text`, leaves planning without approving; with it, sends `text` as the go-ahead. */
  endPlanMode(sessionId: string, text?: string): Promise<void>
  /**
   * Resolves to what the model or effort pick became (`null` for plan mode, `undefined` if
   * refused). The record takes the host's settings. A refusal throws if this window lacks the
   * conversation or `refusals` is `throw`.
   */
  setSessionSetting(
    sessionId: string,
    body: SetSessionSettingInput['body'],
    refusals?: 'record' | 'throw',
  ): Promise<WhatAPickBecame | null | undefined>
  dispose(): void
}
