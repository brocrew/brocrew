import { ref } from 'vue'
import type { AgentStore } from '../../src/renderer/src/lib/agent-store'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'

/** The agent book's methods reading for a profile with no saved methods; one per read. */
const noMethods = () => ({
  state: 'missing',
  items: [],
  total: 0,
  offset: 0,
  nextOffset: null,
  indexState: 'absent',
  indexFingerprint: null,
  malformedLines: 0,
  truncated: false,
  readAt: 1700000000000,
})

/**
 * What the profile sheet asks its bridge for when a profile has nothing: no unread rules, no
 * methods, no memory. A test lays over it only the reads it is about.
 */
export function aBridgeOfAnEmptyProfile(over: Record<string, unknown> = {}): RuntimeBridge {
  return {
    agentRulesUnread: async () => ({ unread: false, seenThrough: 0, newestDirectVersion: 0 }),
    agentOwnNotesUnread: async () => ({ unread: false, seenThrough: 0, newestAgentVersion: 0 }),
    onChanged: () => () => {},
    markAgentRulesSeen: async () => true,
    undoAgentRules: async () => null,
    agentMethods: async () => noMethods(),
    agentMethodChanges: async () => ({ ok: true, changes: [] }),
    agentMemory: async ({ profileId }: { profileId: string }) => ({
      profileId,
      stores: [],
      amendments: [],
      readAt: 1700000000000,
    }),
    ...over,
  } as unknown as RuntimeBridge
}

/** The agent store behind the sheet of the profile `quill`, which holds no instructions. */
export function aStoreOfQuill(): AgentStore {
  return {
    instructionsFor: async () => ({
      own: { identity: 'quill', versions: [] },
      waiting: [],
      readAt: 1700000000000,
    }),
    instruct: async () => null,
    identities: ref(null),
    loaded: ref(true),
    loadError: ref(null),
  } as unknown as AgentStore
}
