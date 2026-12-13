import type { RuntimeBridge } from './runtime-ipc'

/** The identity reads and intents used by the window's agent store. */
export type ClientAgentApi = Pick<
  RuntimeBridge,
  | 'agentIdentities'
  | 'setAgentProvider'
  | 'setAgentDisplayName'
  | 'agentInstructions'
  | 'agentMemory'
  | 'amendAgentMemory'
  | 'undoAgentMemory'
  | 'checkInterruptedMemory'
  | 'agentMethods'
  | 'agentMethodBody'
  | 'agentMethodChanges'
  | 'removeAgentMethod'
  | 'undoAgentMethod'
  | 'checkInterruptedAgentMethods'
  | 'instructAgent'
  | 'decideInstruction'
  | 'decideMcpServerRequest'
  | 'removeAgent'
  | 'createAgent'
  | 'registerExternalMcpServer'
  | 'removeExternalMcpServer'
  | 'setDefaultApprovalMode'
>
