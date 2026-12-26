import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthUnavailableError } from '@brobot2/runtime'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { SignInReopens } from '../src/main/runtime/host-split/signin-reopens'
import { prepareOnTheLogin } from '../src/main/connections/claude/subscription'
import { RecordingSink } from './lib/host-fixture'
import { ClaudeQueryDouble } from './lib/scripted-claude-query'
import { pollUntil } from './helpers/test-timing'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

// Real host, ledger and Claude adapter over scripted SDK frames and a synthetic machine login.

const frame = (value: Record<string, unknown>): SDKMessage => value as unknown as SDKMessage

describe('a launch that renews the login moves the idle conversations that hold the old one', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-launch-renews-')
  let machineLogin: string | null
  let launches: { fq: ClaudeQueryDouble; options: Options }[]
  let announced: Set<string>
  let nextId: number

  const buildHost = (): RuntimeHost => {
    const { dir } = scratch
    const built = scratch.host({
      createRuntime: () =>
        new ClaudeRuntime(
          (params) => {
            const fq = new ClaudeQueryDouble()
            launches.push({ fq, options: params.options })
            fq.cli.listen(
              (async function* () {
                for await (const message of params.prompt) yield message
              })(),
            )
            return fq as never
          },
          async (sessionId) => announced.has(sessionId),
          () => machineLogin,
          async () => machineLogin,
        ),
      prepareProviderHome: () => {
        if (machineLogin === null)
          throw new AuthUnavailableError('claude', 'the login has expired (this test’s sentence)')
        const home = join(dir, 'homes', 'claude')
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: () => join(dir, 'homes', 'claude'),
      resolveCwd: () => join(dir, 'cwd'),
      newSessionId: () => `fictional-session-${nextId++}`,
      loginRenewal: (provider) =>
        provider === 'claude'
          ? {
              launchLabel: 'Claude sign-in renewal',
              renew: async () => {
                if (machineLogin !== null) return 'not-needed'
                machineLogin = 'test-token-renewed'
                return 'renewed'
              },
              prepare: prepareOnTheLogin,
            }
          : undefined,
      readProviderConfig: (_which, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
    vi.spyOn(built, 'afterALaunch').mockResolvedValue(undefined)
    return built
  }

  beforeEach(() => {
    machineLogin = 'test-token-at-launch'
    launches = []
    announced = new Set()
    nextId = 0
  })

  const launch = () => ({
    provider: 'claude' as const,
    cwd: join(scratch.dir, 'cwd'),
    connectionId: 'claude:sign-in',
    model: 'default',
    reasoningEffort: 'medium',
  })

  const eventsOf = (id: string) => scratch.store.events(id).map((entry) => entry.event)

  const waitFor = (seen: () => boolean, what: string) =>
    pollUntil(seen, what, { attempts: 400, intervalMs: 5 })

  const reopensOf = (id: string) => eventsOf(id).filter((event) => event.type === 'reopened')

  /** `count` conversations, each with one finished turn, each on the login the test began with. */
  async function idleConversations(host: RuntimeHost, sink: RecordingSink, count: number) {
    const lives: { sessionId: string; fq: ClaudeQueryDouble }[] = []
    for (let one = 0; one < count; one++) {
      const { sessionId } = await host.createSession(launch(), sink)
      await host.send(sessionId, 'first', sink)
      announced.add(`provider-${one}`)
      const { fq } = launches.at(-1)!
      fq.emit(
        frame({
          type: 'system',
          subtype: 'init',
          session_id: `provider-${one}`,
          cwd: join(scratch.dir, 'cwd'),
        }),
      )
      fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
      await waitFor(
        () => eventsOf(sessionId).some((event) => event.type === 'turn'),
        'the first turn to end',
      )
      lives.push({ sessionId, fq })
    }
    return lives
  }

  it('reopens the idle ones, saying nothing, when a start had to renew an ended login', async () => {
    const host = buildHost()
    const sink = new RecordingSink()
    const idle = (await idleConversations(host, sink, 2)).map((life) => life.sessionId)
    const before = launches.length

    machineLogin = null
    await host.createSession(launch(), sink)
    expect(machineLogin).toBe('test-token-renewed')

    await waitFor(() => launches.length === before + 1 + idle.length, 'the idle ones to reopen')
    for (const sessionId of idle) expect(reopensOf(sessionId)).toEqual([{ type: 'reopened' }])
    const resumed = launches.slice(before + 1)
    expect(resumed.map((one) => one.options.resume).sort()).toEqual(['provider-0', 'provider-1'])
    expect(resumed.map((one) => one.options.env?.['CLAUDE_CODE_OAUTH_TOKEN'])).toEqual([
      'test-token-renewed',
      'test-token-renewed',
    ])
  })

  it('reopens each idle one once, and shows no sign-in bar, when busy ones recover after that renewal', async () => {
    const rounds = vi.spyOn(SignInReopens.prototype, 'reopenTheIdleOnTheNewLogin')
    const host = buildHost()
    const sink = new RecordingSink()
    const [one, another, ...busy] = await idleConversations(host, sink, 4)
    for (const { sessionId } of busy) await host.send(sessionId, 'run the long job', sink)

    machineLogin = null
    await host.createSession(launch(), sink)
    await waitFor(
      () => [one!, another!].every(({ sessionId }) => reopensOf(sessionId).length > 0),
      'the first round',
    )
    for (const { sessionId, fq } of busy) {
      fq.emit(
        frame({
          type: 'assistant',
          message: {
            role: 'assistant',
            model: '<synthetic>',
            content: [{ type: 'text', text: 'API Error: 401 OAuth access token has expired.' }],
          },
          error: 'authentication_failed',
        }),
      )
      await waitFor(() => reopensOf(sessionId).length > 0, 'the busy one to recover')
    }
    await waitFor(() => rounds.mock.calls.length === 3, 'a round for the start and each recovery')
    await Promise.all(rounds.mock.results.map((round) => round.value as Promise<void>))
    rounds.mockRestore()

    for (const { sessionId } of [one!, another!])
      expect(reopensOf(sessionId)).toEqual([{ type: 'reopened' }])
    for (const { sessionId } of busy)
      expect(reopensOf(sessionId)).toEqual([
        { type: 'reopened', because: 'the-sign-in-was-renewed' },
      ])
    // A reopen that says nothing puts no sign-in bar on screen either, not even while it closes.
    expect(
      sink.livenessMessages
        .filter(({ sessionId }) => [one!.sessionId, another!.sessionId].includes(sessionId))
        .filter(({ liveness }) => liveness.signInSuperseded === true),
    ).toEqual([])
  })
})
