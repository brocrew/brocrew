import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthUnavailableError } from '@brobot2/runtime'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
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

  it('reopens the idle ones, saying nothing, when a start had to renew an ended login', async () => {
    const host = buildHost()
    const sink = new RecordingSink()
    const idle: string[] = []
    for (const one of [0, 1]) {
      const { sessionId } = await host.createSession(launch(), sink)
      await host.send(sessionId, 'first', sink)
      announced.add(`provider-${one}`)
      const started = launches.at(-1)!
      started.fq.emit(
        frame({
          type: 'system',
          subtype: 'init',
          session_id: `provider-${one}`,
          cwd: join(scratch.dir, 'cwd'),
        }),
      )
      started.fq.emit(frame({ type: 'result', subtype: 'success', is_error: false }))
      await pollUntil(
        () => eventsOf(sessionId).some((event) => event.type === 'turn'),
        'the first turn to end',
        { attempts: 400, intervalMs: 5 },
      )
      idle.push(sessionId)
    }
    const before = launches.length

    machineLogin = null
    await host.createSession(launch(), sink)
    expect(machineLogin).toBe('test-token-renewed')

    await pollUntil(() => launches.length === before + 1 + idle.length, 'the idle ones to reopen', {
      attempts: 400,
      intervalMs: 5,
    })
    for (const sessionId of idle) {
      expect(eventsOf(sessionId).filter((event) => event.type === 'reopened')).toEqual([
        { type: 'reopened' },
      ])
    }
    const resumed = launches.slice(before + 1)
    expect(resumed.map((one) => one.options.resume).sort()).toEqual(['provider-0', 'provider-1'])
    expect(resumed.map((one) => one.options.env?.['CLAUDE_CODE_OAUTH_TOKEN'])).toEqual([
      'test-token-renewed',
      'test-token-renewed',
    ])
  })
})
