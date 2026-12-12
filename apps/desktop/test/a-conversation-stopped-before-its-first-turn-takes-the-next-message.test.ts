import { beforeEach, describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ResumeError } from '@brobot2/runtime'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { ClaudeQueryDouble } from './lib/scripted-claude-query'

/**
 * A person starts a conversation and no turn goes in: the first message was refused and given back
 * to its composer, or taken back. Then it stops: the app's idle stop, the person's Close, the window
 * reloading, the app quitting, or its CLI exiting on its own. When the person writes to it, it must
 * take the message and run.
 *
 * Claude names a conversation at its first turn's init, and writes its transcript only then. The
 * Claude cases run the product's own `ClaudeRuntime` over a scripted query that never gets a turn
 * before the stop, so its close finds no transcript under the id the launch asked for. Codex names
 * the conversation at the start; its case runs on the fake provider.
 */

const WORDS = 'the words the person kept'

const aMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const untilIt = async (holds: () => boolean): Promise<boolean> => {
  for (let turn = 0; turn < 200 && !holds(); turn++) await aMacrotask()
  return holds()
}

/**
 * The fake provider, noting what each handle it starts or resumes is sent. Like the bundled Codex,
 * it keeps nothing of a thread no turn went into: resuming one answers that the thread is gone.
 */
class NotesWhatItIsSent extends FakeRuntime {
  readonly sent: string[] = []
  private readonly threadsWithATurn = new Set<string>()

  private noted(handle: FakeSessionHandle): FakeSessionHandle {
    const send = handle.send.bind(handle)
    Object.defineProperty(handle, 'send', {
      value: (text: string, ...rest: unknown[]) => {
        this.sent.push(text)
        this.threadsWithATurn.add(handle.ref.sessionId)
        return (send as (...args: unknown[]) => Promise<void>)(text, ...rest)
      },
    })
    return handle
  }

  override async start(...args: Parameters<FakeRuntime['start']>): Promise<FakeSessionHandle> {
    return this.noted(await super.start(...args))
  }

  override async resume(...args: Parameters<FakeRuntime['resume']>): Promise<FakeSessionHandle> {
    const [ref] = args
    if (!this.threadsWithATurn.has(ref.sessionId)) {
      throw new ResumeError(ref, `no rollout found for thread id ${ref.sessionId}`, {
        noSuchSession: true,
      })
    }
    return this.noted(await super.resume(...args))
  }
}

const frame = (value: Record<string, unknown>): SDKMessage => value as unknown as SDKMessage

type Stop = (host: RuntimeHost, sessionId: string) => Promise<RuntimeHost>

describe('a conversation stopped before its first turn', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-before-a-turn-')
  let window: RecordingSink
  let codex: NotesWhatItIsSent
  /** Every Claude query the product built, with the options it built it with. */
  let launches: { query: ClaudeQueryDouble; options: Options }[]
  /** The Claude sessions with a transcript: the ones an init announced. */
  let announced: Set<string>
  let host: RuntimeHost

  const aHost = (idleStopAfterMs: number): RuntimeHost => {
    const claude = new ClaudeRuntime(
      (params) => {
        const query = new ClaudeQueryDouble()
        launches.push({ query, options: params.options })
        query.cli.listen(params.prompt)
        return query as never
      },
      async (sessionId) => announced.has(sessionId),
    )
    return scratch.host({
      createRuntime: (provider: Provider) => (provider === 'claude' ? claude : codex),
      readProviderConfig: fixtureProviderConfig,
      idleStopAfterMs,
    })
  }

  beforeEach(() => {
    window = new RecordingSink('webContents:1')
    codex = new NotesWhatItIsSent('codex')
    launches = []
    announced = new Set()
  })

  const asThePerson = <T>(on: RuntimeHost, body: { kind: string } & Record<string, unknown>) =>
    executeRuntimeCommand(
      on,
      window,
      body as Parameters<typeof executeRuntimeCommand>[2],
    ) as Promise<T>

  const itEnded = (sessionId: string): boolean =>
    window.messages.some(
      (one) =>
        one.sessionId === sessionId &&
        one.event.type === 'status' &&
        (one.event.state === 'ended' || one.event.state === 'errored'),
    )

  /** Starts one with no turn, stops it the given way, and returns the host the person writes on. */
  const stoppedBeforeATurn = async (
    provider: Provider,
    stop: Stop,
    idleStopAfterMs = 600_000,
  ): Promise<{ sessionId: string; cwd: string; writesOn: RuntimeHost }> => {
    host = aHost(idleStopAfterMs)
    const cwd = scratch.folder('brobot2-before-a-turn-cwd-')
    const { sessionId } = await host.createSession(
      {
        provider,
        cwd,
        connectionId: `${provider}:sign-in`,
        model: provider === 'claude' ? 'default' : 'fake-codex-a',
        reasoningEffort: 'medium',
      },
      window,
    )
    const writesOn = await stop(host, sessionId)
    for (let turn = 0; turn < 20; turn++) await aMacrotask()
    return { sessionId, cwd, writesOn }
  }

  const theRowOf = (sessionId: string) =>
    scratch.db
      .prepare(
        'SELECT external_ref AS ref, launched_as AS asked FROM provider_session WHERE id = ?',
      )
      .get(sessionId) as { ref: string | null; asked: string | null }

  /** The person writes; a launch after the stop takes the words, and its init names it. */
  const thePersonWrites = async (
    on: RuntimeHost,
    sessionId: string,
    cwd: string,
    before: number,
  ) => {
    const answering = asThePerson<Record<string, unknown>>(on, {
      kind: 'startAndSend',
      sessionId,
      text: WORDS,
    })
    if (await untilIt(() => launches.length > before)) {
      const next = launches[before]!
      const asked = next.options.sessionId ?? 'fern-next-launch'
      announced.add(asked)
      next.query.emit(frame({ type: 'system', subtype: 'init', session_id: asked, cwd }))
      next.query.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    }
    return answering
  }

  const byTheIdleStop: Stop = async (on, sessionId) => {
    expect(await untilIt(() => itEnded(sessionId))).toBe(true)
    return on
  }
  const byThePersonsClose: Stop = async (on, sessionId) => {
    await asThePerson(on, { kind: 'close', sessionId })
    expect(itEnded(sessionId)).toBe(true)
    return on
  }
  const byAReload: Stop = async (on, sessionId) => {
    await on.closeSessionsForOwner(window.ownerId)
    expect(itEnded(sessionId)).toBe(true)
    return on
  }
  const byItsCliExiting: Stop = async (on, sessionId) => {
    launches[0]!.query.end()
    expect(await untilIt(() => itEnded(sessionId))).toBe(true)
    return on
  }
  const byAQuit: Stop = async (on) => {
    await on.closeAll()
    window = new RecordingSink('webContents:2')
    return aHost(600_000)
  }

  it.each([
    ['the idle stop', byTheIdleStop, 20],
    ["the person's Close", byThePersonsClose, 600_000],
    ['a window reload', byAReload, 600_000],
    ['a quit', byAQuit, 600_000],
  ] as const)(
    'takes the next message on Codex after %s, though its thread holds no rollout',
    async (_door, stop, idleStopAfterMs) => {
      const { sessionId, writesOn } = await stoppedBeforeATurn('codex', stop, idleStopAfterMs)
      const answer = await asThePerson<Record<string, unknown>>(writesOn, {
        kind: 'startAndSend',
        sessionId,
        text: WORDS,
      })
      expect(answer).toHaveProperty('sent')
      expect(codex.sent.join('\n')).toContain(WORDS)
    },
  )

  it.each([
    ['a turn the provider began by itself', 'assistant_message'],
    ['a forked thread that came with history', 'conversation_reset'],
  ] as const)(
    'does not start afresh over the thread of %s when its provider has lost it',
    async (_door, type) => {
      host = aHost(600_000)
      const cwd = scratch.folder('brobot2-before-a-turn-cwd-')
      const { sessionId } = await host.createSession(
        {
          provider: 'codex',
          cwd,
          connectionId: 'codex:sign-in',
          model: 'fake-codex-a',
          reasoningEffort: 'medium',
        },
        window,
      )
      const thread = theRowOf(sessionId).ref!
      scratch.db
        .prepare(
          'INSERT INTO events (id, session_id, ordinal, type, payload, created_at) VALUES (?,?,?,?,?,?)',
        )
        .run('fern-history', sessionId, 900, type, '{}', Date.now())
      await asThePerson(host, { kind: 'close', sessionId })
      const answer = await asThePerson<Record<string, unknown>>(host, {
        kind: 'startAndSend',
        sessionId,
        text: WORDS,
      })
      // The history is its provider's to give back: the refusal stands and the ref is kept.
      expect(answer).not.toHaveProperty('sent')
      expect(theRowOf(sessionId).ref).toBe(thread)
    },
  )

  it.each([
    ['the idle stop', byTheIdleStop, 20],
    ["the person's Close", byThePersonsClose, 600_000],
    ['a window reload', byAReload, 600_000],
    ['a quit', byAQuit, 600_000],
    ['its CLI exiting on its own', byItsCliExiting, 600_000],
  ] as const)(
    'takes the next message on Claude after %s, though its provider never named it',
    async (_door, stop, idleStopAfterMs) => {
      const { sessionId, cwd, writesOn } = await stoppedBeforeATurn('claude', stop, idleStopAfterMs)
      expect(theRowOf(sessionId).ref).toBeNull()
      const answer = await thePersonWrites(writesOn, sessionId, cwd, launches.length)
      expect(answer).toHaveProperty('sent')
      // A second launch took the words, as a first start: it resumed nothing.
      expect(launches).toHaveLength(2)
      expect(launches[1]!.options.resume).toBeUndefined()
      // The new life is recorded under the id its own launch asked for.
      expect(theRowOf(sessionId).asked).toBe(launches[1]!.options.sessionId)
      expect(await untilIt(() => theRowOf(sessionId).ref !== null)).toBe(true)
    },
  )
})
