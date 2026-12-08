import type { SessionInstructions } from '../../src/shared/instruction-contracts'
import {
  completedTurn,
  threadStartResponse,
  turnCompletedNotification,
  turnStartedNotification,
} from '../../../../packages/runtime/test/fixtures/codex-protocol'
import type { RuntimeHost } from '../helpers/test-host'

/** How a scripted app-server sends one notification. */
type Push = (method: string, params: unknown) => void

/** The handshake an app-server of this version answers `initialize` with. */
export const scriptedInitialize = (version: string, codexHome: string) => ({
  userAgent: `brobot2/${version} (Mac OS 26.3.0; arm64) vscode/1.130.0 (brobot2; 0.0.0)`,
  codexHome,
})

/** The answer to `thread/start` and `thread/resume`, for the thread the script names. */
export function scriptedThread(
  thread: string,
  given: Record<string, unknown>,
): Record<string, unknown> {
  const cwd = typeof given['cwd'] === 'string' ? given['cwd'] : '/tmp/x'
  // ⚑ A conformant app-server applies the profile it was asked for — `auto` is `never` with no
  // sandbox — and the adapter fails a handshake that echoes anything else (013).
  const unattended = given['approvalPolicy'] === 'never'
  return threadStartResponse(
    thread,
    cwd,
    unattended ? { approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } } : {},
  ) as unknown as Record<string, unknown>
}

/** What ends an ordinary turn that has started: the agent's one message, then completion. */
export function theTurnAnswers(push: Push, thread: string, id: string): void {
  push('item/completed', {
    threadId: thread,
    turnId: id,
    item: { type: 'agentMessage', id: `m_${id}`, text: 'ok' },
    completedAtMs: 1,
  })
  push('turn/completed', turnCompletedNotification(thread, completedTurn(id)))
}

export function aCompaction(push: Push, thread: string, id: string): void {
  push('turn/started', turnStartedNotification(thread, id))
  const item = { type: 'contextCompaction', id: `cc_${id}` }
  push('item/started', { threadId: thread, turnId: id, item, startedAtMs: 1 })
  push('item/completed', { threadId: thread, turnId: id, item, completedAtMs: 2 })
  push('turn/completed', turnCompletedNotification(thread, completedTurn(id)))
}

export const OWED = 'OWED LEAD'

const NOTHING_INJECTED: SessionInstructions = {
  injected: [],
  agentMemory: [],
  provider: [],
  refused: [],
  note: '',
  recallsReported: false,
  writesReported: true,
  composed: null,
}

/** ⚑ A reader that owes every life one lead, as `main/index.ts`'s does and nothing else of it. */
export const owesALead: NonNullable<
  ConstructorParameters<typeof RuntimeHost>[0]['readInstructions']
> = () => ({
  instructions: NOTHING_INJECTED,
  systemHint: undefined,
  memoryLoaded: null,
  firstTurnLead: OWED,
})
