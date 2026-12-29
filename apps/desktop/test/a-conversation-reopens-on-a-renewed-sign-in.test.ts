import { RecordingSink } from './lib/host-fixture'
import { FakeQuery, frame, GOES_ON, refused, REVOKED, Window } from './lib/a-window-over-a-host'
import { sdkInit } from './lib/scripted-claude-query'
import { deferredRelease, pollUntil, settle } from './helpers/test-timing'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthUnavailableError } from '@brobot2/runtime'
import {
  CLAUDE_LOGIN_RENEWED,
  type ClaudeLoginRenewal,
  ClaudeRuntime,
} from '@brobot2/runtime/claude'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { SessionStore } from '../src/main/db/session-store'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { ProviderAuthOps } from '../src/main/connections/homes'
import { claudeAuth } from '../src/main/connections/claude/by-connection'
import { prepareOnTheLogin } from '../src/main/connections/claude/subscription'
import { claudeLoginRenewer } from '../../../packages/runtime/src/claude/login-renewal'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { pauseKeptIn } from '../src/main/update-settings'
import { SEND_A_MESSAGE_TO_CARRY_ON } from '../src/main/error-presentation'
import { createSessionStore as createRendererStore } from '../src/renderer/src/lib/session-store'
import type { SessionRecord } from '../src/renderer/src/lib/session-record'
import { REOPENED_ON_A_RENEWED_SIGN_IN, type NoticeItem } from '../src/renderer/src/lib/transcript'
import { isVisibleIn } from '../src/renderer/src/lib/transcript-mode'
import type { PauseAct, ResumedSession } from '../src/shared/runtime-ipc'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { newConversationGive } from './lib/give-fixture'
import type { ToolName } from '../src/main/runtime/agent-tools'
import { callAs } from './helpers/call-tool'

// Real host, ledger and Claude adapter over scripted SDK frames and a synthetic machine login.

describe('D-004 · R101 — a login renewed elsewhere reopens the conversation it killed', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-d004-')
  let dir: string
  let ledger: SessionStore
  let hosts: RuntimeHost[]
  /** ⚑ What the provider has "on disk": every id a `system/init` announced. */
  let announced: Set<string>
  let launches: { fq: FakeQuery; options: Options }[]
  let machineLogin: string | null
  let readMachineLogin: (() => Promise<string | null>) | undefined
  /** The Keychain's login read once, with whether it has ended: as the desktop wires the runtime. */
  let loginNow: (() => Promise<{ accessToken: string; ended: boolean } | null>) | undefined
  let renewal: ((reason?: 'rejected') => Promise<ClaudeLoginRenewal>) | undefined
  let renewAfterRejection: boolean
  let nextId: number
  let keySaved: boolean
  let authOps: ProviderAuthOps | undefined
  let authChanges: unknown[]

  function buildHost(): RuntimeHost {
    const renewForThisHost = renewal
    const built = scratch.host({
      ...(authOps === undefined ? {} : { providerAuth: authOps }),
      providersMoved: (change) => {
        authChanges.push(change)
      },
      createRuntime: () =>
        new ClaudeRuntime(
          (params) => {
            const fq = new FakeQuery()
            launches.push({ fq, options: params.options })
            fq.cli.listen(
              (async function* () {
                for await (const message of params.prompt) {
                  fq.sent.push(message)
                  yield message
                }
              })(),
            )
            return fq as never
          },
          async (sessionId) => announced.has(sessionId),
          () => machineLogin,
          async () => (readMachineLogin === undefined ? machineLogin : readMachineLogin()),
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [],
          'profile',
          loginNow,
        ),
      prepareProviderHome: (which) => {
        if (machineLogin === null) {
          throw new AuthUnavailableError('claude', 'the login has expired (this test’s sentence)')
        }
        const home = join(dir, 'homes', which)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (which) => join(dir, 'homes', which),
      resolveCwd: () => join(dir, 'cwd'),
      pause: pauseKeptIn(dir),
      newSessionId: () => (nextId++ === 0 ? 'sess_d004' : `fictional-session-${nextId}`),
      ...(renewForThisHost === undefined
        ? {}
        : {
            loginRenewal: (provider: import('@brobot2/shared').Provider) =>
              provider === 'claude'
                ? renewAfterRejection
                  ? claudeAuth(
                      {
                        managedRoot: join(dir, 'homes'),
                        defaultProfile: 'brobot',
                        homeOf: (id) => join(dir, 'homes', id),
                        profiles: () => ['brobot'],
                        assertMayOpen: () => {},
                      },
                      { renewLogin: renewForThisHost },
                    ).renewal
                  : {
                      launchLabel: 'Claude sign-in renewal',
                      renew: renewForThisHost,
                      prepare: prepareOnTheLogin,
                    }
                : undefined,
          }),
      keyWhenUnasked: () => keySaved,
      ...(keySaved
        ? {
            apiKeys: {
              status: (provider) => ({ provider, set: true, setAt: 1, inUse: true }),
              set: vi.fn<() => never>(),
              remove: vi.fn<() => never>(),
              read: () => 'sk-ant-made-up',
            },
          }
        : {}),
      readProviderConfig: (_which, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
    // Count conversation launches without the form's background catalogue probe.
    vi.spyOn(built, 'afterALaunch').mockResolvedValue(undefined)
    hosts.push(built)
    return built
  }

  beforeEach(() => {
    ;({ dir, store: ledger } = scratch)
    hosts = []
    announced = new Set()
    launches = []
    machineLogin = 'test-token-at-launch'
    readMachineLogin = undefined
    loginNow = undefined
    renewal = undefined
    renewAfterRejection = false
    nextId = 0
    keySaved = false
    authOps = undefined
    authChanges = []
  })

  const waitFor = (a: () => boolean, b: string) => pollUntil(a, b, { attempts: 400, intervalMs: 5 })

  const eventsOf = (sessionId: string): TranscriptEvent[] =>
    ledger.events(sessionId).map((entry) => entry.event)

  const inputsOf = (sessionId: string, text: string): TranscriptEvent[] =>
    eventsOf(sessionId).filter((event) => event.type === 'user_turn' && event.text === text)

  const endedTurns = (sessionId: string, state: string): TranscriptEvent[] =>
    eventsOf(sessionId).filter((event) => event.type === 'turn' && event.state === state)

  const holdsTheRecordedHandover = (one: SessionRecord): boolean =>
    one.meta !== null && 'handover' in one.meta && one.meta.handover === 'recorded'

  const launch = () => ({
    provider: 'claude' as const,
    cwd: join(dir, 'cwd'),
    connectionId: keySaved ? 'claude:api-key' : 'claude:sign-in',
    model: 'default',
    reasoningEffort: 'medium',
  })

  async function killedMidTurn(
    renew: () => void | Promise<void>,
    how: 'revoked' | 'the-stream-ended' = 'revoked',
  ): Promise<{
    host: RuntimeHost
    window: Window
    record: () => SessionRecord
    sessionId: string
  }> {
    const host = buildHost()
    const window = new Window(host)
    const renderer = createRendererStore(window.bridge())
    const sessionId = await renderer.create(launch())
    if (sessionId === null) throw new Error('the conversation never opened')
    const cwd = join(dir, 'cwd')
    await host.send(sessionId, 'first', window.sink)
    announced.add('provider-A')
    const its = launches.at(-1)
    its?.fq.emit(frame({ type: 'system', subtype: 'init', session_id: 'provider-A', cwd }))
    its?.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    await waitFor(
      () => eventsOf(sessionId).some((event) => event.type === 'turn'),
      'the first turn to end',
    )

    await host.send(sessionId, 'run the long job', window.sink)
    // ⚑ **Mid-turn**, as measured: a renewal before the send is the turn gate's refusal instead
    // (`assertSignInCurrent`, the sign-in bar) — a different path, and not this card's.
    await renew()
    if (how === 'the-stream-ended') its?.fq.end()
    else its?.fq.emit(refused())
    await waitFor(
      () =>
        eventsOf(sessionId).some((event) => event.type === 'status' && event.state === 'errored'),
      'the conversation to die on the revoked sign-in',
    )
    return {
      host,
      window,
      record: () => renderer.get(sessionId) as SessionRecord,
      sessionId,
    }
  }

  const decided = async (host: RuntimeHost, id: string): Promise<void> => {
    await waitFor(
      () =>
        !(
          host as unknown as { aReopenIsBeingDecidedFor: Map<string, number> }
        ).aReopenIsBeingDecidedFor.has(id),
      'the recovery decision',
    )
  }

  function rejectedRenewer(
    outcome: 'changed' | 'unchanged' | 'failure' | 'timeout' = 'changed',
    expired = false,
  ) {
    let runs = 0
    let token = machineLogin!
    const renew = claudeLoginRenewer({
      findProgram: () => '/fictional/native/cli',
      env: {},
      readLogin: async () =>
        JSON.stringify({
          claudeAiOauth: {
            accessToken: token,
            expiresAt: Date.now() + (expired && machineLogin === null ? -1000 : 3600000),
          },
        }),
      run: async () => {
        runs++
        if (outcome === 'changed') {
          token = runs === 1 ? 'fictional-token-renewed' : `fictional-token-renewed-${runs}`
          machineLogin = token
        }
        return {
          code: outcome === 'failure' ? 1 : outcome === 'timeout' ? null : 0,
          timedOut: outcome === 'timeout',
        }
      },
    })
    renewal = renew
    renewAfterRejection = true
    return () => runs
  }

  /** Another program has replaced the login, and Claude Code names these accounts, one an ask. */
  function replacedElsewhere(...named: (string | null)[]) {
    const { ops } = locallyReadyAuth()
    let asked = 0
    authOps = { ...ops, whoseLogin: async () => named[Math.min(asked++, named.length - 1)]! }
    return async () => {
      await settle()
      expect(asked).toBe(1)
      machineLogin = 'fictional-moved-elsewhere'
    }
  }

  /** The login was replaced elsewhere, and Claude Code is slow to say whose the new one is. */
  function heldAnswer() {
    const replace = replacedElsewhere('fictional account')
    const { whoseLogin } = authOps!
    let asks = 0
    let entered = false
    const { promise: letGo, release } = deferredRelease()
    authOps = {
      ...authOps!,
      whoseLogin: async (...which) => {
        if (++asks > 1) {
          entered = true
          await letGo
        }
        return (await whoseLogin!(...which)) ?? null
      },
    }
    return { entered: () => entered, release, replace }
  }

  /** A rejected sign-in whose renewal waits until it is let go. */
  function heldRenewal() {
    rejectedRenewer()
    const renews = renewal!
    let entered = false
    const { promise: letGo, release } = deferredRelease()
    renewal = async (reason) => {
      if (reason !== 'rejected') return 'not-needed'
      entered = true
      await letGo
      return renews(reason)
    }
    return { entered: () => entered, release, replace: () => {} }
  }

  it.each([false, true])(
    'renews a rejected token (expired=%s) and continues the exact session once without copying its accepted input',
    async (expired) => {
      const runs = rejectedRenewer('changed', expired)
      const { host, sessionId } = await killedMidTurn(() => {
        if (expired) machineLogin = null
      })
      await waitFor(() => launches.length === 2, 'the same-session resume')
      const [first, retry] = [launches[0]!, launches[1]!]
      expect(retry.options.resume).toBe('provider-A')
      expect(retry.options.cwd).toBe(first.options.cwd)
      expect(retry.options.env?.['CLAUDE_CONFIG_DIR']).toBe(
        first.options.env?.['CLAUDE_CONFIG_DIR'],
      )
      expect(retry.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-token-renewed')
      retry.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      await waitFor(() => retry.fq.sent.length === 1, 'the app-authored continuation')
      expect(retry.fq.sent).toMatchObject([{ message: { role: 'user', content: GOES_ON } }])
      await decided(host, sessionId)
      expect(runs()).toBe(1)
      expect(inputsOf(sessionId, 'run the long job')).toHaveLength(1)
      expect(eventsOf(sessionId)).toContainEqual(
        expect.objectContaining({
          type: 'user_turn',
          text: GOES_ON,
          attribution: 'app_authored',
          appNotice: 'a-turn-continued-after-sign-in',
        }),
      )
      expect(
        first.fq.sent.filter((message) => JSON.stringify(message).includes('run the long job')),
      ).toHaveLength(1)
      machineLogin = 'fictional-token-moved-again'
      retry.fq.emit(refused())
      await waitFor(
        () =>
          eventsOf(sessionId).filter((event) => event.type === 'turn' && event.loginRefused)
            .length === 2,
        'the second rejection',
      )
      await decided(host, sessionId)
      expect(launches).toHaveLength(2)
      expect(runs()).toBe(1)
    },
  )

  it('a turn refused on an ended login still renews it, and continues on the renewed one', async () => {
    const runs = rejectedRenewer('changed', true)
    const launched = machineLogin!
    loginNow = async () =>
      machineLogin === null
        ? { accessToken: launched, ended: true }
        : { accessToken: machineLogin, ended: false }
    const { host, sessionId } = await killedMidTurn(() => {
      machineLogin = null
    })
    await waitFor(() => launches.length === 2, 'the same-session resume')
    expect(launches[1]!.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-token-renewed')
    await decided(host, sessionId)
    expect(runs()).toBe(1)
  })

  it.each(['unchanged', 'failure', 'timeout'] as const)(
    'keeps Sign in again when renewal is %s',
    async (outcome) => {
      const runs = rejectedRenewer(outcome)
      locallyReadyAuth()
      const { host, sessionId, record } = await killedMidTurn(() => {})
      await waitFor(() => record().phase === 'recorded', 'the auth stop')
      await decided(host, sessionId)
      expect(runs()).toBe(1)
      expect(launches).toHaveLength(1)
      expect((await host.checkProviderAuth('claude', 'brobot')).state).toBe('stale')
    },
  )

  it('a successfully continued turn allows one recovery for a later independent request', async () => {
    const runs = rejectedRenewer()
    const { host, window, sessionId } = await killedMidTurn(() => {})
    await waitFor(() => launches.length === 2, 'the first recovery')
    launches[1]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    await waitFor(() => launches[1]!.fq.sent.length === 1, 'the first continuation')
    launches[1]!.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    await waitFor(() => endedTurns(sessionId, 'completed').length === 2, 'the second turn')
    await decided(host, sessionId)
    await host.send(sessionId, 'fictional later request', window.sink)
    launches[1]!.fq.emit(refused())
    await waitFor(() => launches.length === 3, 'the independent request recovery')
    launches[2]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    await waitFor(() => launches[2]!.fq.sent.length === 1, 'the independent continuation')
    await decided(host, sessionId)
    expect(runs()).toBe(2)
    expect(launches[2]!.options.resume).toBe('provider-A')
    expect(launches[2]!.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-token-renewed-2')
    expect(inputsOf(sessionId, 'fictional later request')).toHaveLength(1)
  })

  it.each([
    ['the same account', ['one', 'one']],
    ['no account', [null]],
    ['no account any more', ['one', null]],
    ['an account only now', [null, 'one']],
  ])('a turn cut by a renewal elsewhere goes on once where Claude names %s', async (_, named) => {
    const runs = rejectedRenewer()
    const { host, sessionId } = await killedMidTurn(replacedElsewhere(...named))
    await waitFor(() => launches.length === 2, 'the resume on the renewed token')
    const { fq, options } = launches[1]!
    fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    await waitFor(() => fq.sent.length === 1, 'the turn going on')
    await decided(host, sessionId)
    expect(fq.sent).toMatchObject([{ message: { role: 'user', content: GOES_ON } }])
    expect(options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-moved-elsewhere')
    expect(inputsOf(sessionId, 'run the long job')).toHaveLength(1)
    // Refused again, it is left for a person.
    machineLogin = 'fictional-moved-once-more'
    fq.emit(refused())
    await waitFor(() => endedTurns(sessionId, 'failed').length === 2, 'the second refusal')
    await decided(host, sessionId)
    expect(launches).toHaveLength(2)
    expect(runs()).toBe(0)
  })

  it('a token replaced by one of another account reopens and leaves going on to a person', async () => {
    const runs = rejectedRenewer()
    const { host, sessionId } = await killedMidTurn(replacedElsewhere('one', 'another'))
    await waitFor(() => launches.length === 2, 'the resume on the advanced token')
    launches[1]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    await decided(host, sessionId)
    expect(launches[1]!.fq.sent).toEqual([])
    expect(launches[1]!.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-moved-elsewhere')
    expect(runs()).toBe(0)
    await host.send(sessionId, 'go on', new RecordingSink('webContents:1'))
    const said = () => JSON.stringify(launches[1]!.fq.sent)
    await waitFor(() => said().includes('Your turn was cut off'), 'the word about its cut turn')
  })

  it.each(['assistant', 'tool'] as const)(
    'does not repeat a turn that already produced %s progress, but has it look first',
    async (progress) => {
      const runs = rejectedRenewer()
      const { host, sessionId } = await killedMidTurn(() => {
        launches[0]!.fq.emit(
          frame({
            type: 'assistant',
            message: {
              role: 'assistant',
              content:
                progress === 'assistant'
                  ? [{ type: 'text', text: 'fictional partial answer' }]
                  : [{ type: 'tool_use', id: 'fictional-tool', name: 'fictional-tool', input: {} }],
            },
          }),
        )
      })
      await waitFor(() => launches.length === 2, 'the reopened child')
      launches[1]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      await waitFor(() => launches[1]!.fq.sent.length === 1, 'what it is told')
      await decided(host, sessionId)
      expect(runs()).toBe(1)
      const told = eventsOf(sessionId).flatMap((event) =>
        event.type === 'user_turn' && event.attribution === 'app_authored' ? [event.text] : [],
      )
      expect(told).toEqual([GOES_ON])
    },
  )

  it.each([
    ['work left open', true],
    ['work closed', false],
    ['work taken back', false],
    ['a message about work it does not hold', true],
    ['a question about work it does not hold', true],
    ['a follow-up on work it answered', true],
  ])(
    'a turn cut off while everything is paused, on %s, goes on after Resume: %s',
    async (what, goesOn) => {
      rejectedRenewer()
      const host = buildHost()
      const { sink } = new Window(host)
      const { sessionId: giver } = await host.createSession(launch(), sink)
      const does = (who: string, tool: ToolName, args: object) =>
        callAs(host, who, tool, { ...args })
      const { connectionId, model } = launch()
      const work = newConversationGive('brobot', 'Count the spoons', 'Count them twice.')
      const given = await does(giver, 'give_work', { ...work, connectionId, model })
      const piece = given['label']
      const elsewhere = what.endsWith('does not hold')
      const agent = elsewhere
        ? (await host.createSession(launch(), sink)).sessionId
        : String(given['agent'])
      const cut = launches.at(-1)!
      if (what.startsWith('a message'))
        await does(giver, 'message_agent', { agent, piece, text: '?' })
      if (what.startsWith('a question'))
        await does(giver, 'ask_question', { who_answers: 'an-agent', agent, piece, question: '?' })
      await waitFor(() => cut.fq.sent.length === 1, 'the words to arrive')
      announced.add('provider-A')
      cut.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      if (what.startsWith('a follow-up')) {
        await does(agent, 'reply_to_parent', { piece, outcome: 'done', summary: 'Twelve.' })
        cut.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
        await waitFor(() => endedTurns(agent, 'completed').length === 1, 'the answered turn')
        await does(giver, 'message_agent', { agent, piece, text: 'And the forks?' })
        await waitFor(() => cut.fq.sent.length === 2, 'the follow-up')
      }
      const drives = ledger.newestOfType?.(agent, 'user_turn')?.event
      expect(drives).toMatchObject(
        what.startsWith('work') ? { piece: given['piece'] } : { drives: given['piece'] },
      )
      await host.pause('pause', sink)
      cut.fq.emit(refused())
      await waitFor(() => launches.at(-1) !== cut, 'the reopening')
      const { fq } = launches.at(-1)!
      fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      await decided(host, agent)
      if (what === 'work closed') await does(giver, 'update_work', { piece, close: true })
      if (what === 'work taken back') await does(giver, 'withdraw_task', { piece })
      expect(fq.sent).toEqual([])
      expect(ledger.newestOfType?.(agent, 'work_recovery')?.event).toMatchObject({
        phase: 'sent',
        waitsForResume: true,
      })
      await host.pause('resume', sink)
      if (goesOn) await waitFor(() => fq.sent.length > 0, 'the turn going on')
      await new Promise((resolve) => setTimeout(resolve, 150))
      expect(fq.sent).toHaveLength(goesOn ? 1 : 0)
      // Said either way, so the page never goes on promising it.
      const after = ledger.newestOfType?.(agent, 'work_recovery')?.event
      expect(after).toMatchObject({ phase: 'sent' })
      expect(after).not.toHaveProperty('waitsForResume')
    },
  )

  it('two conversations rejected together share one renewal and each keeps its exact resumed session', async () => {
    renewAfterRejection = true
    let runs = 0
    let release!: () => void
    let rawToken = machineLogin!
    renewal = claudeLoginRenewer({
      findProgram: () => '/fictional/cli',
      env: {},
      readLogin: async () =>
        JSON.stringify({
          claudeAiOauth: { accessToken: rawToken, expiresAt: Date.now() + 3600000 },
        }),
      run: () => {
        runs++
        return new Promise((resolve) => {
          release = () => {
            rawToken = machineLogin = 'fictional-singleflight-token'
            resolve({ code: 0, timedOut: false })
          }
        })
      },
    })
    const host = buildHost()
    const window = new Window(host)
    const renderer = createRendererStore(window.bridge())
    const sessionId = await renderer.create(launch())
    const second = await renderer.create(launch())
    if (sessionId === null || second === null) throw new Error('not created')
    await host.send(sessionId, 'fictional initial first request', window.sink)
    await host.send(second, 'fictional initial second request', window.sink)
    announced.add('provider-A')
    announced.add('provider-B')
    for (const [at, id] of ['provider-A', 'provider-B'].entries()) {
      launches[at]!.fq.emit(sdkInit(id, join(dir, 'cwd')))
      launches[at]!.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    }
    await waitFor(
      () =>
        [sessionId, second].every((id) =>
          eventsOf(id).some((event) => event.type === 'turn' && event.state === 'completed'),
        ),
      'both initial accepted requests',
    )
    await host.send(sessionId, 'fictional failed first request', window.sink)
    await host.send(second, 'fictional failed second request', window.sink)
    launches.forEach(({ fq }) => fq.emit(refused()))
    await waitFor(() => runs === 1, 'the pending helper')
    try {
      await waitFor(
        () => eventsOf(second).some((event) => event.type === 'turn' && event.loginRefused),
        'the simultaneous rejection',
      )
    } finally {
      release()
    }
    await waitFor(() => launches.length === 4, 'both exact resumes')
    for (const launch of launches.slice(2))
      launch.fq.emit(sdkInit(launch.options.resume!, join(dir, 'cwd')))
    await decided(host, sessionId)
    await decided(host, second)
    await waitFor(() => launches.slice(2).every(({ fq }) => fq.sent.length === 1), 'both to go on')
    expect(runs).toBe(1)
    expect(launches.slice(2).map((launch) => launch.options.resume)).toEqual([
      'provider-A',
      'provider-B',
    ])
    for (const launch of launches.slice(2)) {
      expect(launch.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-singleflight-token')
      expect(launch.fq.sent).toMatchObject([{ message: { role: 'user', content: GOES_ON } }])
    }
  })

  it.each(['nothing', 'other work', 'a message', "a person's message"] as const)(
    'the next turn says once, first of all, that the last one was cut off, with %s waiting',
    async (what) => {
      const { entered, release } = heldRenewal()
      const host = buildHost()
      const { sink } = new Window(host)
      const open = async () => (await host.createSession(launch(), sink)).sessionId
      const [giver, other] = [await open(), await open()]
      announced.add('provider-G').add('provider-O')
      launches[0]!.fq.emit(sdkInit('provider-G', join(dir, 'cwd')))
      launches[1]!.fq.emit(sdkInit('provider-O', join(dir, 'cwd')))
      const { connectionId, model } = launch()
      const work = newConversationGive('brobot', 'Count the spoons', 'Count them twice.')
      const given = await callAs(host, giver, 'give_work', { ...work, connectionId, model })
      const agent = String(given['agent'])
      const text = 'And the forks?'
      const writes = () =>
        what === "a person's message"
          ? host.send(agent, text, sink)
          : what === 'a message'
            ? callAs(host, other, 'message_agent', { agent, text })
            : callAs(host, other, 'give_work', {
                ...work,
                title: 'Forks',
                brief: text,
                to: given['label'],
              })
      const cut = launches.at(-1)!
      await waitFor(() => cut.fq.sent.length === 1, 'the brief')
      announced.add('provider-A')
      cut.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      const task = { task_id: 'one', task_type: 'local_bash', description: 'a build' }
      if (what === 'other work') await writes()
      // Without a build here: a giver hears of stopped background work before anything else.
      else
        cut.fq.emit(frame({ type: 'system', subtype: 'background_tasks_changed', tasks: [task] }))
      cut.fq.emit(refused())
      await waitFor(entered, 'the pending renewal')
      if (what.endsWith('message')) await writes()
      release()
      const again = () => launches.filter(({ options }) => options.resume === 'provider-A')
      await waitFor(() => again().length > 0, 'the reopening')
      const { fq } = again()[0]!
      fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      await waitFor(() => fq.sent.length === 1, 'the next turn')
      await decided(host, agent)
      const said = JSON.stringify(fq.sent)
      expect(said.split('Your turn was cut off')).toHaveLength(2)
      const build = said.includes('Your background work stopped with it: a build.')
      expect(build).toBe(what !== 'other work')
      expect(inputsOf(agent, text)).toHaveLength(what === 'nothing' ? 0 : 1)
      expect(said.split(text)[0]).toContain('Your turn was cut off')
      const told = () => JSON.stringify(eventsOf(giver))
      // A message goes back to the work the cut was on; other work leaves it, and its giver hears.
      if (what === 'other work')
        await waitFor(() => told().includes('since and is working again'), 'the giver to hear it')
      else expect(told()).not.toContain('was sent again')
      fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
      await waitFor(() => endedTurns(agent, 'completed').length === 1, 'that turn to end')
      await host.send(agent, 'Thanks.', sink)
      const turns = () => again().flatMap((one) => one.fq.sent)
      await waitFor(() => turns().length > 1, 'the turn after it')
      expect(JSON.stringify(turns()[1])).not.toContain('was cut off')
    },
  )

  describe.each([
    ['this app renews', heldRenewal],
    ['another program renewed', heldAnswer],
  ])('a pause or a stop meanwhile, on a sign-in %s', (_, held) => {
    /** The turn is refused and the renewal held: `whileRenewing` is pressed, then Resume if `early`. */
    async function pressed(whileRenewing: PauseAct, early = false, afterwards?: PauseAct) {
      const { entered, release, replace } = held()
      const { host, window, sessionId } = await killedMidTurn(replace)
      await waitFor(entered, 'the pending renewal')
      await host.pause(whileRenewing, window.sink)
      if (early) await host.pause('resume', window.sink)
      release()
      await decided(host, sessionId)
      await waitFor(() => launches.length === 2, 'the reopen on the renewed sign-in')
      if (afterwards !== undefined) await host.pause(afterwards, window.sink)
      return { host, window, sessionId }
    }
    const carriedOn = () => JSON.stringify(launches[1]!.fq.sent).includes('Your turn was cut off')

    it('waits while everything is paused, and goes on at Resume when nobody stopped it', async () => {
      const { host, window } = await pressed('pause')
      expect(carriedOn()).toBe(false)
      await host.pause('resume', window.sink)
      await waitFor(carriedOn, 'the carry-on at Resume')
    })

    it.each([
      ['Stop now once it is kept', 'pause', false, 'stopTurns'],
      ['Emergency stop once it is kept', 'pause', false, 'endProcesses'],
      ['Stop now and Resume before it is started again', 'stopTurns', true, undefined],
      ['Emergency stop before it is started again', 'endProcesses', false, undefined],
    ] as const)(
      '%s ends it, and the conversation says a person stopped it',
      async (_name, whileRenewing, early, afterwards) => {
        const { host, window, sessionId } = await pressed(whileRenewing, early, afterwards)
        await host.pause('resume', window.sink)
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(carriedOn()).toBe(false)
        expect(eventsOf(sessionId)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'work_interrupted', by: 'a-person' }),
            expect.objectContaining({ type: 'error', message: SEND_A_MESSAGE_TO_CARRY_ON }),
          ]),
        )
      },
    )

    it.each(['interrupt', 'close'] as const)(
      "a person's %s of that conversation alone, before it is started again, ends it too",
      async (stop) => {
        const { entered, release, replace } = held()
        const { host, window, sessionId } = await killedMidTurn(replace)
        await waitFor(entered, 'the pending renewal')
        await host[stop](sessionId, window.sink)
        release()
        await waitFor(() => launches.length === 2, 'the reopen on the renewed sign-in')
        await decided(host, sessionId)
        expect(carriedOn()).toBe(false)
        expect(eventsOf(sessionId)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: 'work_interrupted', by: 'a-person' }),
            expect.objectContaining({ type: 'error', message: SEND_A_MESSAGE_TO_CARRY_ON }),
          ]),
        )
      },
    )
  })

  it.each([
    ['archive', 'renewal', heldRenewal],
    ['delete', 'renewal', heldRenewal],
    ['shutdown', 'renewal', heldRenewal],
    ['archive', 'the question whose the new login is', heldAnswer],
    ['delete', 'the question whose the new login is', heldAnswer],
    ['shutdown', 'the question whose the new login is', heldAnswer],
  ] as const)('a %s during %s prevents a continuation', async (action, _during, held) => {
    const { entered, release, replace } = held()
    const { host, sessionId } = await killedMidTurn(replace)
    await waitFor(entered, 'the pending renewal')
    let closing: Promise<void> | undefined
    try {
      if (action === 'archive') await host.archiveConversation(sessionId)
      else if (action === 'delete')
        await host.deleteConversation(sessionId, ['records'], new RecordingSink('webContents:1'))
      else closing = host.closeAll()
    } finally {
      release()
    }
    if (closing) await closing
    await decided(host, sessionId)
    expect(launches).toHaveLength(1)
  })

  it('🔴 a login of another account: reopened by itself on it, taken back by the window, said once', async () => {
    const { window, record, sessionId } = await killedMidTurn(replacedElsewhere('one', 'another'))

    await waitFor(() => launches.length === 2, 'the reopen')
    expect(launches[1]?.options.resume).toBe('provider-A')
    expect(launches[1]?.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe('fictional-moved-elsewhere')

    expect(eventsOf(sessionId)).toContainEqual({
      type: 'reopened',
      because: 'the-sign-in-was-renewed',
    })
    // ⚑ **D-017b · the window looks again whenever its record's fold ends** — answered from the
    // ledger once the life that died is let go — and again when the reopened life's events reach
    // it. ⚑ The take-back is that second look: attached, and carrying the seam (`liveFrom`) only a
    // life after a stop has.
    const takenBack = (): ResumedSession[] =>
      window.resumes.filter((one) => one.handover === 'attached' && one.liveFrom !== undefined)
    await waitFor(() => takenBack().length === 1, 'the window to take it back')
    expect(takenBack()[0]?.sessionId).toBe(sessionId)
    await waitFor(() => record().phase === 'open', 'the window’s record to be live again')

    const said = record().control.items.filter(
      (item): item is NoticeItem =>
        item.kind === 'notice' && item.text === REOPENED_ON_A_RENEWED_SIGN_IN,
    )
    expect(said).toHaveLength(1)
    expect(record().control.ended).toBe(false)
    expect(said[0]?.level).toBe('warn')
    expect(isVisibleIn(said[0]!)).toBe(true)
    expect(REOPENED_ON_A_RENEWED_SIGN_IN).toContain('Send your message again to continue.')

    // ⛔ **Nothing was re-sent**: the failed turn is the last message a person sent, and the new
    // child was handed no turn at all.
    const sent = eventsOf(sessionId).flatMap((event) =>
      event.type === 'user_turn' ? [event.text] : [],
    )
    expect(sent).toEqual(['first', 'run the long job'])
    const after = eventsOf(sessionId).slice(
      eventsOf(sessionId).findIndex((event) => event.type === 'reopened'),
    )
    expect(after.some((event) => event.type === 'user_turn')).toBe(false)
  })

  it.each(['idle', 'stopped'] as const)(
    'one message to an old %s conversation resumes it on the current login',
    async (state) => {
      const host = buildHost()
      const window = new Window(host)
      const { sessionId } = await host.createSession(launch(), window.sink)
      await host.send(sessionId, 'first', window.sink)
      announced.add('provider-A')
      launches[0]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      launches[0]!.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
      await waitFor(
        () => eventsOf(sessionId).some((event) => event.type === 'turn'),
        'the first turn',
      )

      if (state === 'stopped') await host.close(sessionId, window.sink)
      machineLogin = 'test-current-machine-login'
      await host.send(sessionId, 'continue on this Mac', window.sink)
      await waitFor(() => launches.length === 2, 'the old conversation to resume')
      launches[1]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
      await waitFor(() => launches[1]!.fq.sent.length === 1, 'the one message to arrive')
      expect(launches[1]!.options.resume).toBe('provider-A')
      expect(launches[1]!.fq.sent).toEqual([
        expect.objectContaining({
          message: expect.objectContaining({
            content: expect.stringContaining('continue on this Mac'),
          }),
        }),
      ])
      expect(launches[1]!.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe(
        'test-current-machine-login',
      )
      expect(inputsOf(sessionId, 'continue on this Mac')).toHaveLength(1)
      launches[1]!.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
      await waitFor(() => endedTurns(sessionId, 'completed').length === 2, 'the second turn')
      expect(launches).toHaveLength(2)
    },
  )

  it('the same token: today’s stop, and no reopen', async () => {
    const { sessionId, record } = await killedMidTurn(() => {})
    await waitFor(
      () => record().phase === 'recorded' && holdsTheRecordedHandover(record()),
      'the window’s record to end, drawn from the ledger',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(launches).toHaveLength(1)
    expect(eventsOf(sessionId)).toContainEqual({
      type: 'error',
      message: REVOKED,
      fatal: true,
      cause: 'auth',
    })
    expect(eventsOf(sessionId).some((event) => event.type === 'reopened')).toBe(false)
  })

  function locallyReadyAuth() {
    let probes = 0
    const ready = { state: 'usable', login: 'account', expiresAt: Date.now() + 60_000 } as const
    const ops = {
      credentialHome: () => '/fake/home',
      check: async () => ready,
      probe: async () => {
        probes++
        return ready
      },
      reprovision: async () => 'replaced' as const,
      signIn: async () => {
        throw new Error('not used')
      },
    }
    authOps = ops
    return { ops, ready, probes: () => probes }
  }

  it('a rejected unexpired machine login stays nonReady on passive checks until native sign-in succeeds', async () => {
    locallyReadyAuth()
    const { host, sessionId, record } = await killedMidTurn(() => {})
    await waitFor(() => record().phase === 'recorded', 'the rejected life to stop')
    expect(await host.checkProviderAuth('claude', 'brobot')).toMatchObject({ state: 'stale' })
    expect(authChanges).toContainEqual({ what: 'login', provider: 'claude' })
    host.providerSetupCompleted('claude', 'install')
    expect((await host.checkProviderAuth('claude', 'brobot')).state).toBe('stale')
    host.providerSetupCompleted('claude', 'signIn')
    expect(await host.checkProviderAuth('claude', 'brobot')).toMatchObject({ state: 'usable' })
    expect(eventsOf(sessionId)).toContainEqual({
      type: 'error',
      message: REVOKED,
      fatal: true,
      cause: 'auth',
    })
  })

  it('only an explicit manual probe runs once and clears the rejected-login fact on success', async () => {
    const auth = locallyReadyAuth()
    const { host, window, record } = await killedMidTurn(() => {})
    await waitFor(() => record().phase === 'recorded', 'the rejected life to stop')
    await host.checkProviderAuth('claude', 'brobot')
    expect(auth.probes()).toBe(0)
    const result = await executeRuntimeCommand(host, window.sink, {
      kind: 'checkProviderAuth',
      provider: 'claude',
      profileId: 'brobot',
      probe: true,
    })
    expect(auth.probes()).toBe(1)
    expect(result).toEqual(auth.ready)
    expect(await host.checkProviderAuth('claude', 'brobot')).toEqual(auth.ready)
    expect(auth.probes()).toBe(1)
  })

  it('a successful turn on the new login clears the provider refusal without resuming an interrupted conversation', async () => {
    const auth = locallyReadyAuth()
    const { host, window, sessionId, record } = await killedMidTurn(() => {})
    await waitFor(() => record().phase === 'recorded', 'the rejected life to stop')
    expect((await host.checkProviderAuth('claude', 'brobot')).state).toBe('stale')
    const stopped = eventsOf(sessionId)
    authChanges = []

    machineLogin = 'test-login-after-account-switch'
    const fresh = await host.createSession(launch(), window.sink)
    await host.send(fresh.sessionId, 'a turn on the new login', window.sink)
    launches[1]!.fq.emit(sdkInit('provider-B', join(dir, 'cwd')))
    launches[1]!.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    await waitFor(
      () =>
        eventsOf(fresh.sessionId).some(
          (event) => event.type === 'turn' && event.state === 'completed',
        ),
      'the new login to complete a turn',
    )

    expect(await host.checkProviderAuth('claude', 'brobot')).toEqual(auth.ready)
    expect(authChanges).toContainEqual({ what: 'login', provider: 'claude' })
    expect(auth.probes()).toBe(0)
    expect(launches).toHaveLength(2)
    expect(eventsOf(sessionId)).toEqual(stopped)
  })

  it('a failed manual probe stays nonReady and cannot clear a measured rejection', async () => {
    locallyReadyAuth()
    authOps = {
      ...authOps!,
      probe: async () => ({ state: 'unknown', reason: 'The fake check failed.' }),
    }
    const { host, record } = await killedMidTurn(() => {})
    await waitFor(() => record().phase === 'recorded', 'the rejected life to stop')
    expect(await host.checkProviderAuth('claude', 'brobot', true)).toEqual({
      state: 'unknown',
      reason: 'The fake check failed.',
    })
    expect((await host.checkProviderAuth('claude', 'brobot')).state).toBe('stale')
  })

  it('a probe started before a newer rejection cannot clear that newer fact', async () => {
    const auth = locallyReadyAuth()
    let resolveProbe!: (state: typeof auth.ready) => void
    let started = false
    authOps = {
      ...authOps!,
      probe: async () => {
        started = true
        return new Promise((resolve) => {
          resolveProbe = resolve
        })
      },
    }
    const { host, window, sessionId, record } = await killedMidTurn(() => {})
    await waitFor(() => record().phase === 'recorded', 'the first rejected life to stop')
    const checking = host.checkProviderAuth('claude', 'brobot', true)
    await waitFor(() => started, 'the manual probe to begin')
    await host.send(sessionId, 'another fake turn', window.sink)
    launches[1]!.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    launches[1]!.fq.emit(refused())
    await waitFor(
      () =>
        eventsOf(sessionId).filter((event) => event.type === 'error' && event.cause === 'auth')
          .length === 2,
      'the newer refusal',
    )
    resolveProbe(auth.ready)
    expect((await checking).state).toBe('stale')
    expect((await host.checkProviderAuth('claude', 'brobot')).state).toBe('stale')
  })

  it('one human message after an auth stop and sign-in resumes the original conversation exactly once', async () => {
    const { host, window, sessionId, record } = await killedMidTurn(() => {})
    const deciding = (host as unknown as { aReopenIsBeingDecidedFor: Map<string, number> })
      .aReopenIsBeingDecidedFor
    await waitFor(
      () => record().phase === 'recorded' && !deciding.has(sessionId),
      'the auth stop and its reopen decision to finish',
    )
    expect(eventsOf(sessionId)).toContainEqual({
      type: 'error',
      message: REVOKED,
      fatal: true,
      cause: 'auth',
    })
    expect(launches).toHaveLength(1)
    const beforeSignIn = eventsOf(sessionId)

    machineLogin = 'test-login-after-sign-in'
    await host.send(sessionId, 'continue after signing in', window.sink)
    expect(launches).toHaveLength(2)
    const resumed = launches[1]!
    expect(resumed.options.resume).toBe('provider-A')
    expect(resumed.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe(machineLogin)
    resumed.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
    await waitFor(
      () => resumed.fq.sent.length === 1,
      'the human message to reach the resumed conversation',
    )
    expect(resumed.fq.sent).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({
          content: expect.stringContaining('continue after signing in'),
        }),
      }),
    ])
    resumed.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
    await waitFor(() => endedTurns(sessionId, 'completed').length === 2, 'the second turn')
    expect(eventsOf(sessionId).slice(0, beforeSignIn.length)).toEqual(beforeSignIn)
    expect(inputsOf(sessionId, 'continue after signing in')).toHaveLength(1)
    expect(launches).toHaveLength(2)
    expect(deciding.size).toBe(0)
  })

  it.each(['immediate', 'after-finalize'] as const)(
    'a login change between classification and the host read has one recovery and balances its decision (%s)',
    async (timing) => {
      let releaseHostRead!: () => void
      const hostReadGate = new Promise<void>((resolve) => {
        releaseHostRead = resolve
      })
      const reads: (string | null)[] = []
      let decisionDuringHostRead: number | undefined
      const { host, window, sessionId, record } = await killedMidTurn(() => {
        readMachineLogin = async () => {
          if (reads.length === 0) {
            reads.push(machineLogin)
            return machineLogin
          }
          if (reads.length === 1) {
            machineLogin = 'test-login-moved-before-host-check'
            const current = machineLogin
            reads.push(current)
            decisionDuringHostRead = (
              hosts[0] as unknown as { aReopenIsBeingDecidedFor: Map<string, number> }
            ).aReopenIsBeingDecidedFor.get('sess_d004')
            if (timing === 'after-finalize') await hostReadGate
            return current
          }
          reads.push(machineLogin)
          return machineLogin
        }
      })
      const deciding = (host as unknown as { aReopenIsBeingDecidedFor: Map<string, number> })
        .aReopenIsBeingDecidedFor
      try {
        await waitFor(
          () => reads.length >= 2,
          'classification and the host check to read different logins',
        )
        expect(reads.slice(0, 2)).toEqual([
          'test-token-at-launch',
          'test-login-moved-before-host-check',
        ])
        expect(decisionDuringHostRead).toBe(1)
        expect(eventsOf(sessionId)).toContainEqual({
          type: 'error',
          message: REVOKED,
          fatal: true,
          cause: 'auth',
        })
        if (timing === 'after-finalize') {
          await waitFor(
            () => record().phase === 'recorded',
            'the old life to finalize before its read returns',
          )
          expect(deciding.get(sessionId)).toBe(1)
          releaseHostRead()
        }
        await waitFor(() => !deciding.has(sessionId), 'the raced reopen decision to balance')
        expect(launches.length).toBeLessThanOrEqual(2)
        expect(eventsOf(sessionId).filter((event) => event.type === 'reopened')).toHaveLength(
          launches.length - 1,
        )

        await host.send(sessionId, 'continue after the login race', window.sink)
        expect(launches).toHaveLength(2)
        const resumed = launches[1]!
        expect(resumed.options.resume).toBe('provider-A')
        expect(resumed.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe(
          'test-login-moved-before-host-check',
        )
        resumed.fq.emit(sdkInit('provider-A', join(dir, 'cwd')))
        await waitFor(() => resumed.fq.sent.length === 1, 'one human message after the race')
        expect(resumed.fq.sent).toEqual([
          expect.objectContaining({
            message: expect.objectContaining({
              content: expect.stringContaining('continue after the login race'),
            }),
          }),
        ])
        resumed.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
        await waitFor(() => endedTurns(sessionId, 'completed').length === 2, 'the second turn')
        expect(launches).toHaveLength(2)
        expect(deciding.size).toBe(0)
      } finally {
        releaseHostRead()
      }
    },
  )

  // ⚑ **T-002 · `1004 M13`**: only a death the LOGIN caused is reopened on a renewed one. A child
  // that died another way while the login happened to be renewed keeps today's stop: the line
  // would name a cause that is not true.
  it('a death that was not the sign-in, on a renewed login: today’s stop, and no reopen', async () => {
    const { sessionId, record } = await killedMidTurn(() => {
      machineLogin = 'test-token-renewed-elsewhere'
    }, 'the-stream-ended')
    await waitFor(
      () => record().phase === 'recorded' && holdsTheRecordedHandover(record()),
      'the window’s record to end, drawn from the ledger',
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(launches).toHaveLength(1)
    expect(eventsOf(sessionId).some((event) => event.type === 'reopened')).toBe(false)
  })

  it('🔴 an expired login the person’s Claude Code renews: reopened on the renewed one', async () => {
    let renewals = 0
    renewal = async () => {
      if (machineLogin !== null) return 'not-needed'
      renewals++
      machineLogin = 'test-token-renewed-by-claude-code'
      return 'renewed'
    }
    const { sessionId, record } = await killedMidTurn(() => {
      machineLogin = null
    })
    await waitFor(() => launches.length === 2, 'the reopen on the renewed login')
    expect(renewals).toBe(1)
    expect(launches[1]?.options.resume).toBe('provider-A')
    expect(launches[1]?.options.env?.['CLAUDE_CODE_OAUTH_TOKEN']).toBe(
      'test-token-renewed-by-claude-code',
    )
    expect(eventsOf(sessionId)).toContainEqual({
      type: 'reopened',
      because: 'the-sign-in-was-renewed',
    })
    // The person is told, once, that their Claude Code renewed the login.
    const launched = eventsOf(sessionId).filter((event) => event.type === 'launched')
    expect(launched.at(-1)).toEqual({ type: 'launched', loginRenewed: CLAUDE_LOGIN_RENEWED })
    expect(launched.filter((event) => 'loginRenewed' in event)).toHaveLength(1)
    await waitFor(
      () =>
        record().control.items.some(
          (item) => item.kind === 'notice' && item.text === CLAUDE_LOGIN_RENEWED,
        ),
      'the line saying the login was renewed',
    )
  })

  it('deleting a stopped conversation cannot release its still-running recovery renewal', async () => {
    let release!: () => void
    let entered!: () => void
    let renewalFinished = false
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const began = new Promise<void>((resolve) => {
      entered = resolve
    })
    renewal = async () => {
      if (machineLogin !== null) return 'not-needed'
      entered()
      await held
      renewalFinished = true
      return 'not-renewed'
    }
    const { host, sessionId } = await killedMidTurn(() => {
      machineLogin = null
    })
    let shutdown: Promise<void> | undefined
    try {
      await began
      expect(
        await host.deleteConversation(sessionId, ['records'], new RecordingSink('webContents:1')),
      ).toMatchObject({
        done: true,
        removed: ['records'],
      })
      expect(ledger.recordedOne(sessionId)).toBeNull()
      let shutdownFinished = false
      shutdown = host.closeAll().finally(() => {
        shutdownFinished = true
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(shutdownFinished).toBe(false)
      expect(renewalFinished).toBe(false)
    } finally {
      release()
      await shutdown
    }
    expect(renewalFinished).toBe(true)
    expect(launches).toHaveLength(1)
  })

  it('🔴 a start on an expired login has it renewed first, and its first row says so', async () => {
    machineLogin = null
    let renewals = 0
    renewal = async () => {
      if (machineLogin !== null) return 'not-needed'
      renewals++
      machineLogin = 'test-token-renewed-by-claude-code'
      return 'renewed'
    }
    const host = buildHost()
    const window = new Window(host)
    const renderer = createRendererStore(window.bridge())
    const sessionId = await renderer.create(launch())
    if (sessionId === null) throw new Error('the conversation never opened')
    expect(renewals).toBe(1)
    expect(eventsOf(sessionId)).toContainEqual({
      type: 'launched',
      loginRenewed: CLAUDE_LOGIN_RENEWED,
    })
  })

  it('⛔ a model-list read never renews: it says the login’s own sentence, and a start renews it', async () => {
    machineLogin = null
    let renewals = 0
    renewal = async () => {
      renewals++
      return 'renewed'
    }
    const host = buildHost()
    const list = await host.modelList('claude')
    expect(renewals).toBe(0)
    expect(JSON.stringify(list)).toContain('the login has expired (this test’s sentence)')
  })

  it('a key saved: the login is not renewed, and no reopen', async () => {
    keySaved = true
    let renewals = 0
    renewal = async () => {
      renewals++
      return 'renewed'
    }
    const { record } = await killedMidTurn(() => {
      machineLogin = null
    })
    const launched = launches.length
    await waitFor(
      () => record().phase === 'recorded' && holdsTheRecordedHandover(record()),
      'the window’s record to end, drawn from the ledger',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(renewals).toBe(0)
    expect(launches).toHaveLength(launched)
  })

  it('an expired login Claude Code could not renew: today’s stop, and no reopen', async () => {
    renewal = async () => 'not-renewed'
    const { sessionId, record } = await killedMidTurn(() => {
      machineLogin = null
    })
    await waitFor(
      () => record().phase === 'recorded' && holdsTheRecordedHandover(record()),
      'the window’s record to end, drawn from the ledger',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(launches).toHaveLength(1)
    expect(eventsOf(sessionId).some((event) => event.type === 'reopened')).toBe(false)
  })

  it('an expired or missing login: today’s stop, and no reopen', async () => {
    const { sessionId, record } = await killedMidTurn(() => {
      machineLogin = null
    })
    await waitFor(
      () => record().phase === 'recorded' && holdsTheRecordedHandover(record()),
      'the window’s record to end, drawn from the ledger',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(launches).toHaveLength(1)
    expect(eventsOf(sessionId).some((event) => event.type === 'reopened')).toBe(false)
  })
})
