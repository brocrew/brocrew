import type { Ref } from 'vue'
import type {
  ChildWorkInput,
  ChildSendResult,
  ChildStateResult,
  ChildWorkResult,
  CommandTail,
  ToolAnswer,
  PermissionDecision,
  UserInputResponse,
  WorkflowOutputResult,
  InstructionSourceResult,
  RevealResult,
  ConfigFileResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import type { SessionStore } from '../lib/session-store'

export function useConversationPaneActions(
  store: SessionStore,
  activeId: Readonly<Ref<string | null>>,
) {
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

  function decide(requestId: string, decision: PermissionDecision, cardOrdinal?: number): void {
    if (activeId.value)
      void store.respondPermission(activeId.value, requestId, decision, cardOrdinal)
  }

  function respond(requestId: string, response: UserInputResponse, cardOrdinal?: number): void {
    if (activeId.value)
      void store.respondUserInput(activeId.value, requestId, response, cardOrdinal)
  }

  return {
    conversationReads: {
      onLoadOlder: loadOlderForActive,
      onJumpToLatest: jumpToLatestForActive,
      onReadWorkflowOutput: readWorkflowOutputForActive,
      onReadInstruction: readInstructionForActive,
      onRevealPath: revealPathForActive,
      onReadConfigFile: readConfigFileForActive,
      onReadChildWork: readChildWorkForActive,
      onReadChildState: readChildStateForActive,
      onSendToChild: sendToChildForActive,
      onStopBackgroundWork: stopBackgroundWork,
      onReadCommandOutput: readCommandOutput,
      onReadToolAnswer: readToolAnswer,
    },
    decide,
    respond,
  }
}
