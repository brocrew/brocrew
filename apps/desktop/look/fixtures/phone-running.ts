import { listedConversationRow } from '../../src/renderer/src/lib/conversation-row-view'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import type { RunningConversation } from '../../src/renderer/src/composables/useWhoCalledWhom'

/**
 * 🎨 Three made-up running conversations for the phone's Status page, with the memory their
 * processes hold, as the phone-reuse scenes for findings 13 to 15 show them.
 */
export const RUNNING: readonly (ListedConversation & {
  model: string
  reasoningEffort: string
  bytes: number
})[] = [
  {
    sessionId: 'run-ada',
    provider: 'claude',
    label: 'Ada',
    identity: 'ada',
    place: null,
    state: { is: 'active' },
    named: { label: 'W2', title: 'Draft the release notes' },
    inAnotherWindow: false,
    updatedAt: 0,
    model: 'claude-opus-5-5',
    reasoningEffort: 'high',
    bytes: 412 * 1024 ** 2,
  },
  {
    sessionId: 'run-ben',
    provider: 'codex',
    label: 'Ben',
    identity: 'ben',
    place: null,
    state: { is: 'needs-you' },
    named: { label: 'W3', title: 'Plan the March trip' },
    inAnotherWindow: false,
    updatedAt: 0,
    model: 'gpt-5.5',
    reasoningEffort: 'medium',
    bytes: 268 * 1024 ** 2,
  },
  {
    sessionId: 'run-cleo',
    provider: 'claude',
    label: 'Cleo',
    identity: 'cleo',
    place: null,
    state: { is: 'waiting-on-a-worker', on: ['Quinn'] },
    named: { label: 'W4', title: 'Tidy the landing page' },
    inAnotherWindow: false,
    updatedAt: 0,
    model: 'claude-sonnet-5-5',
    reasoningEffort: 'low',
    bytes: 197 * 1024 ** 2,
  },
]

/** The rows the phone's page hands its Status page today. */
export const runningRows = () => RUNNING.map((one) => listedConversationRow(one, null, null))

/** The same conversations as the Mac's roster reads them. */
export const runningAgents = (): RunningConversation[] =>
  RUNNING.map((one) => ({
    sessionId: one.sessionId,
    provider: one.provider as RunningConversation['provider'],
    connectionId: null,
    state: one.state,
    model: one.model,
    reasoningEffort: one.reasoningEffort,
  }))

/** The phone's memory read: every one measured, one missing, or none measurable. */
export function memoryBridge(reading: 'measured' | 'one-unread' | 'unmeasured'): unknown {
  return {
    processMemory: async () =>
      reading === 'unmeasured'
        ? { conversations: [], unmeasured: 'Memory could not be measured on this Mac.' }
        : {
            conversations: RUNNING.filter(
              (one, index) => reading === 'measured' || index !== 2,
            ).map((one) => ({ conversation: one.sessionId, bytes: one.bytes })),
          },
  }
}
