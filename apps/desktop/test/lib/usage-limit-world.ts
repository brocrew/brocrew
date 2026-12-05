import type { FakeProviderSessions, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../../src/main/db/connection'
import type { SessionStore } from '../../src/main/db/session-store'
import { pollUntil } from '../helpers/test-timing'
import { RuntimeHost, type RuntimeHostDeps } from '../../src/main/runtime/runtime-host'
import { signInChangesIn } from '../../src/main/sign-in-changes'
import { fixtureHostPaths, fixtureProviderConfig, type RecordingSink } from './host-fixture'
import { ProviderDouble, anOpenGate } from './provider-double'

/**
 * A host over provider doubles that waits out usage limits quickly, the moments the sign-in changed
 * kept in its data folder, as `main/index.ts` keeps them.
 */
export function usageLimitHost(
  world: {
    userData: string
    db: AppDatabase
    store: SessionStore
    handles: FakeSessionHandle[]
    issued: FakeProviderSessions
  },
  more: Partial<RuntimeHostDeps> & Pick<RuntimeHostDeps, 'newSessionId'>,
): RuntimeHost {
  const { userData, db, store, handles, issued } = world
  return new RuntimeHost({
    store,
    ...fixtureHostPaths(() => userData),
    createRuntime: (provider: Provider) =>
      new ProviderDouble(provider, handles, issued, anOpenGate()),
    commandListWaitMs: 200,
    afterALimitResetsMs: 20,
    signInChanges: signInChangesIn(db),
    readProviderConfig: fixtureProviderConfig,
    ...more,
  })
}

export const claudeWall = (resetsAt: number): string =>
  `claude is rate-limited (five_hour) — the turn may stall until it resets; resets ${new Date(resetsAt).toISOString()}`

export const aMoment = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10))

export const waitFor = (predicate: () => boolean, what: string): Promise<void> =>
  pollUntil(predicate, what, { timeoutMs: 4_000, intervalMs: 5 })

/** ⚑ The Mac's Claude sign-in moves on under these handles: each `checkSignIn` says so. */
export function theSignInMovesOnUnder(...moved: FakeSessionHandle[]): void {
  for (const handle of moved) {
    Object.defineProperty(handle, 'checkSignIn', {
      value: async () => true,
      configurable: true,
    })
  }
}

/**
 * The conversations and walls of one describe block. `current` is read at each call, so a test that
 * builds its host again is followed.
 */
export function usageLimitConversations(
  current: () => {
    host: RuntimeHost
    store: SessionStore
    root: string
    handles: FakeSessionHandle[]
    window: RecordingSink
  },
) {
  const turns = (id: string): string[] =>
    current()
      .store.events(id)
      .flatMap((entry) => (entry.event.type === 'user_turn' ? [entry.event.text] : []))

  /** ⚑ A Claude conversation that has answered once and is idle — before any wall. */
  async function anIdleConversation(): Promise<string> {
    const { host, store, root, window } = current()
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    await host.send(sessionId, 'the first thing', window)
    await waitFor(
      () => store.events(sessionId).some((entry) => entry.event.type === 'turn'),
      'the first turn to end',
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    return sessionId
  }

  /** ⚑ {@link anIdleConversation}, with the handle its provider gave it as it was created. */
  async function anIdleConversationAndItsHandle(): Promise<{
    id: string
    handle: FakeSessionHandle
  }> {
    const id = await anIdleConversation()
    return { id, handle: current().handles.at(-1)! }
  }

  /**
   * ⚑ A Claude conversation started and given nothing yet — so no turn of its own completes after
   * a wall, which would end the wall ({@link anIdleConversation}'s first turn does).
   */
  async function aConversationNotYetAnswered(): Promise<{
    id: string
    handle: FakeSessionHandle
  }> {
    const { host, root, window, handles } = current()
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto', cwd: root },
      window,
    )
    return { id: sessionId, handle: handles.at(-1)! }
  }

  /** ⚑ A wall a conversation of its own recorded, so a test can record more than one. */
  let walls = 0
  function aWallOfItsOwn(provider: Provider, said: string): void {
    const { store, root } = current()
    const id = `sess_wall_${String(++walls)}`
    store.create({ id, provider, cwd: root, approvalMode: 'ask', profileId: 'default' })
    store.append(id, 0, { type: 'error', message: said, fatal: false }, Date.now())
  }
  const anotherWall = (said: string): void => aWallOfItsOwn('claude', said)
  /** ⚑ {@link anotherWall}, Codex's, as its adapter words it. */
  const anotherCodexWall = (resetsAt: number): void =>
    aWallOfItsOwn(
      'codex',
      `codex is rate-limited (rate_limit_reached) — the turn may stall until it resets; resets ${new Date(resetsAt).toISOString()}`,
    )

  return {
    turns,
    anIdleConversation,
    anIdleConversationAndItsHandle,
    aConversationNotYetAnswered,
    anotherWall,
    anotherCodexWall,
  }
}
