import type { ClientSessionApi } from '../../../shared/client-session-api'
import { readPersonsQueue } from './read-persons-queue'
import type { LedgerWalk, PersonsDecision } from '../../../shared/question-contracts'
import type { WhatEachConversationIsWaitingOn, WorkGivenOut } from '../../../shared/task-contracts'
import type { WhoCalledWhom } from '../../../shared/who-called-whom'
import type { LimitsDisplayAnswer } from '../../../shared/limits-display'
import type { RecentActivityReading } from '../../../shared/recent-activity'
import type { WorkspaceReading } from '../../../shared/workspace-reading'
import type { WhatIsBeingDone } from '../../../shared/what-is-being-done'
import type { ForestNodesPage, ForestReading } from '../../../shared/the-whole-forest'
import type { ProcessMemory } from '../../../shared/runtime-ipc'
import type { SessionStore } from './session-store-contract'

/** What the window reads for the person: the queue, the ledgers they act on, and the app's readings. */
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
> {
  return {
    /**
     * ⚑ **The one read in this store whose refusal is a VALUE rather than a rejection** (401).
     *
     * ⛔ **`null`, never `[]`.** Every other degrading read here answers with the empty thing
     * because empty and unknown mean the same to its caller; here they do not. An empty queue is
     * the sentence *"nothing is waiting on you"* — the strongest claim this app makes about a
     * person's own workload — and a dropped IPC call must not be able to make it.
     */
    personsQueue: () => readPersonsQueue(bridge),

    /**
     * ⚑ **The second read whose refusal is a VALUE** (403) — the note above, unchanged.
     *
     * ⛔ **`null`, never `[]`**, and here the claim empty would make is stronger still: a person is
     * the ONLY party who may settle one of these rows, so *"nothing is waiting on you"* drawn out
     * of a dropped IPC call names nobody else who could pick it up.
     */
    async decisionsForAPerson(): Promise<LedgerWalk<PersonsDecision> | null> {
      try {
        return await bridge.decisionsForAPerson()
      } catch {
        return null
      }
    },

    async readLimitsDisplay(): Promise<LimitsDisplayAnswer | null> {
      try {
        return await bridge.readLimitsDisplay()
      } catch {
        return null
      }
    },
    /**
     * ⚑ **The seventh read whose refusal is a VALUE** (571) — the notes above, on the one read
     * here that answers with a shape rather than a list.
     *
     * ⛔ **`null`, never a reading assembled here.** The two arms a caller might reach for are both
     * worse than nothing: zeros would claim a quiet workspace out of a dropped call, and
     * `not-at-all` would carry a {@link WorkspaceReading.readAt} this window minted rather than
     * measured — which is the one thing that stamp may never be
     * (*"Delivering a refresh intent, resolving its callback or repainting a page never produces a
     * newer reading"*).
     */
    async readWorkspace(): Promise<WorkspaceReading | null> {
      try {
        return await bridge.readWorkspace()
      } catch {
        return null
      }
    },
    /**
     * ⚑ **The eighth read whose refusal is a VALUE** (575) — the notes above, unchanged.
     *
     * ⛔ **`null`, never `{ conversations: [], readAt: … }`.** That literal is a REAL answer
     * meaning *this app is running nothing*, and minting one out of a dropped call would draw every
     * agent as stopped and stamp the claim with a moment this window never measured.
     */
    async whatIsBeingDone(): Promise<WhatIsBeingDone | null> {
      try {
        return await bridge.whatIsBeingDone()
      } catch {
        return null
      }
    },
    /**
     * ⚑ **The ninth read whose refusal is a VALUE** (621) — the notes above, unchanged.
     *
     * ⛔ **`null`, never `{ conversations: [], readAt: … }`.** That literal is a REAL answer
     * meaning *nothing in this app is waiting on anybody*, and minting one out of a dropped call
     * would take every wait off every surface and stamp it with a moment this window never
     * measured.
     */
    async whatEachConversationIsWaitingOn(): Promise<WhatEachConversationIsWaitingOn | null> {
      try {
        return await bridge.whatEachConversationIsWaitingOn()
      } catch {
        return null
      }
    },
    async forestReading(scope): Promise<ForestReading | null> {
      try {
        return await bridge.forestReading(scope)
      } catch {
        return null
      }
    },
    async forestNodes(reading, conversations): Promise<ForestNodesPage | null> {
      try {
        return await bridge.forestNodes(reading, conversations)
      } catch {
        return null
      }
    },
    /** ⚑ **D-018 · a read that did not answer is `null`** — the interface's note says why. */
    async processMemory(): Promise<ProcessMemory | null> {
      try {
        return await bridge.processMemory()
      } catch {
        return null
      }
    },
    async recentActivity(from: number, to: number): Promise<RecentActivityReading | null> {
      try {
        return await bridge.recentActivity({ from, to })
      } catch {
        return null
      }
    },

    /** ⛔ **`null`, never an empty walk** — Recent activity's rule, for the same reason (508). */
    async workGivenBy(sessionId: string): Promise<LedgerWalk<WorkGivenOut> | null> {
      try {
        return await bridge.workGivenBy({ sessionId })
      } catch {
        return null
      }
    },

    /**
     * ⛔ **`null`, never an empty answer** — the reader above's rule, for the same reason (547).
     * ⚑ **And never a partial one**: the three walks inside it carry their own completeness, so a
     * caller that got an object got all three of them stamped at one moment.
     */
    async whoCalledWhom(sessionId: string): Promise<WhoCalledWhom | null> {
      try {
        return await bridge.whoCalledWhom({ sessionId })
      } catch {
        return null
      }
    },
  }
}
