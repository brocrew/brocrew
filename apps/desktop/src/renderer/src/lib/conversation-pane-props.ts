import type { HandedPath } from '../../../shared/attachment-contracts'
import type { WhatAPickBecame } from '../../../shared/model-choice-contracts'
import type { AgentState } from '../../../shared/agent-state-contracts'
import type { ConversationWait, HeldWork } from '../../../shared/task-contracts'
import type {
  AgentIdentity,
  PermissionDecision,
  ProviderCapabilityMap,
  SetSessionSettingInput,
  UserInputResponse,
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  CommandTail,
  ToolAnswer,
  WorkflowOutputResult,
  InstructionSourceResult,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import type { PickedModel } from './model-lists'
import type {
  ConversationIdentity,
  ConversationRenameInput,
  ConversationRenameResult,
} from '../../../shared/conversation-title'
import type { WorkThatNamesIt } from '../../../shared/piece-called'
import type { WorkGivenOutReading } from './work-given-out'
import type { DraftHanding } from './drafts'
import type { DrawerTab } from './drawer'
import type { SessionRecord } from './session-record'
import type { ResourceDrawer, ResourceReader, ResourceRevealer } from './opening-a-document'
import type { SendIntent } from './session-store'
import type { ForestView } from './the-forest'
import type { TitleHistorySource } from '../components/ConversationTitleHistory.vue'
import type { TaskPageSource } from '../composables/useConversationTaskPage'
import type { ProviderBlockFacts } from './provider-limit-status'

export interface ConversationPaneProps {
  record: SessionRecord
  /** The main panel reads the forest lazily; `null` means it has not been read. */
  forest?: ForestView | null | (() => ForestView | null)
  forestPending?: boolean
  forestError?: string | null

  /**
   * A view preference the screen owns and persists, so switching conversations does not reset it.
   */
  drawerOpen: boolean
  /** Persisted beside `drawerOpen`, so coming back lands where you left. */
  drawerTab: DrawerTab

  /** Called by the drawer's picker; absent, the picker cannot change the model. */
  pickModel?: ((pick: PickedModel) => Promise<WhatAPickBecame | null | undefined>) | undefined
  /** Every provider's declared capabilities, read by the screen and passed through. */
  capabilities: ProviderCapabilityMap | null
  /**
   * The work this conversation gave out, for the Work tab. The screen reads it and keeps
   * the last good answer on a refusal. Absent: not read yet.
   */
  work?: WorkGivenOutReading | null
  /**
   * This conversation's row of the store's wait reading. A prop because a child's work_replied
   * lands in the child's ledger. Absent means not read, not idle.
   */
  waiting?: ConversationWait | null
  /** Where the work this conversation holds stands, from the same reading as `waiting`. */
  heldWork?: HeldWork | null
  /**
   * The host's state for this conversation from its list row, or null until listed.
   * A view drawn from its ledger uses it, since this window is not fed its events.
   */
  listedState?: AgentState | null
  providerBlock?: ProviderBlockFacts | null
  /**
   * The work that names this conversation, from the same row as listedState; the header's title.
   */
  named?: WorkThatNamesIt | null
  identity?: ConversationIdentity | null
  titleHistory?: TitleHistorySource
  taskPageSource?: TaskPageSource
  rename?: (input: ConversationRenameInput) => Promise<ConversationRenameResult>
  /** Archive this conversation: the header's press. Handed through; the screen owns the bridge. */
  archive?: () => Promise<string | null>
  /** The identity roster for this pane's surfaces; null until the read lands. */
  identities?: readonly AgentIdentity[] | null
  /** Unsent text in this conversation; the screen owns it, keyed by id. */
  draft: string
  awaitingSend?: boolean
  submit?: (text: string, intent: SendIntent, attachments: HandedPath[]) => Promise<void>
  /** A press in conversation `sessionId` still waiting for a file when its composer closed. */
  sendAway?: (sessionId: string, intent: SendIntent) => void
  /**
   * The screen owns the attachments alongside the draft so acquisition survives a keyed remount.
   * Required so the composer always has the same transaction for this conversation.
   */
  handing: DraftHanding
  /** This conversation's working directory, so the picker can say when a path is outside it. */
  cwd: string
  /** Handed to the transcript only; see lib/where-the-work-is.ts. */
  held?: readonly string[]
  /**
   * A message from this view is starting the conversation: the composer is busy and its
   * Stop stops the start.
   */
  launching?: boolean
  /** A prop, not an emit: the scroll restore needs scrollHeight on both sides of the fetch. */
  onLoadOlder?: () => Promise<void>
  /** Takes a piece back from the service it is on, as a person, and answers in words. */
  onTakeBack?: (piece: string) => Promise<string>
  /** Re-read the newest page after the window has left the tail. */
  onJumpToLatest?: () => Promise<void>
  onReadWorkflowOutput?: (taskId: string) => Promise<WorkflowOutputResult>
  /**
   * Absent, the transcript draws no document control. Takes no session id: a resource id
   * is a key in main's own table.
   */
  onReadResource?: ResourceReader
  onDrawResource?: ResourceDrawer
  onRevealResource?: ResourceRevealer
  onReadInstruction?: (index: number) => Promise<InstructionSourceResult>
  onRevealPath?: (target: SessionPathTarget) => Promise<RevealResult>
  /** For the Info panel's Open. */
  onReadConfigFile?: (name: string) => Promise<ConfigFileResult>
  onReadChildWork?: (what: ChildWorkInput) => Promise<ChildWorkResult>
  onReadChildState?: (agentId: string) => Promise<ChildStateResult>
  onSendToChild?: (agentId: string, text: string) => Promise<ChildSendResult>
  /**
   * Answers whether the stop went out, so a failed stop gives the button back instead of
   * leaving it on Stopping…. Absent: no button.
   */
  onStopBackgroundWork?: (id: string) => Promise<boolean>
  /**
   * Read on a timer the pane owns while a card asks to be followed. Absent: every card reads null.
   */
  onReadCommandOutput?: (toolCallId: string) => Promise<CommandTail | null>
  /** Read on a press, not on a timer: an answer does not change once it lands. */
  onReadToolAnswer?: (toolCallId: string) => Promise<ToolAnswer | null>
}

export interface ConversationPaneEmits {
  refreshForest: []
  openBook: [profileSlug: string]
  /** One event, so the text, intent and paths cannot part. */
  send: [text: string, intent: SendIntent, attachments: HandedPath[]]
  decide: [requestId: string, decision: PermissionDecision]
  move: [requestId: string, decision: 'move' | 'here']
  respond: [requestId: string, response: UserInputResponse]
  interrupt: []
  /**
   * The drawer's confirmed Compact now. Not `send`: the person did not type these words,
   * so a refusal must not land in the composer.
   */
  compactNow: [intent: 'now' | 'queue']
  /** Take back the held message that was pressed. */
  cancelQueued: [messageId: string]
  /** Take a held stop word back and stop the turn, as one host call. */
  stopQueued: [messageId: string]
  handBack: []
  checkStatus: []
  /** Open the delete confirmation for this conversation. */
  delete: []
  /**
   * A card's "Take it over to answer here" on a ledger view whose turns no window takes;
   * the screen opens the conversation.
   */
  takeItOver: []
  refreshConfig: []
  setApprovalMode: [mode: 'ask' | 'auto']
  setSessionSetting: [body: SetSessionSettingInput['body']]
  /**
   * With text: the go-ahead, and the payload is the message the bar said it would send.
   * Without: leaving, and nothing is sent. See lib/plan-mode.ts.
   */
  endPlanMode: [text?: string]
  /**
   * Close this child and reopen the conversation on the current sign-in, as one event:
   * closing alone is the header's X.
   */
  reopenSignIn: []

  toggleDrawer: []
  'update:drawerTab': [tab: DrawerTab]
  /**
   * Open the drawer on the Info tab as one event: toggleDrawer flips and would shut an open drawer.
   */
  showInstructions: []
  /**
   * RuntimeScreen claims if needed and navigates; briefOf is the piece whose brief the opened
   * conversation brings into view.
   */
  openConversation: [sessionId: string, briefOf?: string]
  'update:draft': [text: string]
}
