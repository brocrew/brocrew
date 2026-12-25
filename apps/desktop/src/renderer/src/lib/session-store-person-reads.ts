import type { ClientSessionApi } from '../../../shared/client-session-api'
import { createHeldMessages } from './held-messages'
import { readOrNull } from './read-or-null'
import type { SessionStore } from './session-store-contract'

/**
 * What the window reads for the person: the queue, the ledgers they act on, and the app's readings.
 * A failed read is `null`, never an empty value: empty would claim, for one, that nothing is waiting.
 */
export function createPersonReads(
  bridge: ClientSessionApi,
): Pick<
  SessionStore,
  | 'personsQueue'
  | 'decisionsForAPerson'
  | 'readLimitsDisplay'
  | 'readWorkspace'
  | 'whatIsBeingDone'
  | 'whatEachConversationIsWaitingOn'
  | 'forestReading'
  | 'forestNodes'
  | 'processMemory'
  | 'recentActivity'
  | 'workGivenBy'
  | 'whoCalledWhom'
  | 'heldMessages'
> {
  return {
    personsQueue: () => readOrNull(() => bridge.personsQueue()),
    decisionsForAPerson: () => readOrNull(() => bridge.decisionsForAPerson()),
    readLimitsDisplay: () => readOrNull(() => bridge.readLimitsDisplay()),
    readWorkspace: () => readOrNull(() => bridge.readWorkspace()),
    whatIsBeingDone: () => readOrNull(() => bridge.whatIsBeingDone()),
    whatEachConversationIsWaitingOn: () =>
      readOrNull(() => bridge.whatEachConversationIsWaitingOn()),
    forestReading: (scope) => readOrNull(() => bridge.forestReading(scope)),
    forestNodes: (reading, conversations) =>
      readOrNull(() => bridge.forestNodes(reading, conversations)),
    processMemory: () => readOrNull(() => bridge.processMemory()),
    recentActivity: (from, to) => readOrNull(() => bridge.recentActivity({ from, to })),
    workGivenBy: (sessionId) => readOrNull(() => bridge.workGivenBy({ sessionId })),
    whoCalledWhom: (sessionId) => readOrNull(() => bridge.whoCalledWhom({ sessionId })),
    heldMessages: createHeldMessages((messages) => bridge.whatBecameOfHeldMessages({ messages })),
  }
}
