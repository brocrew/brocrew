import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ClaudeRuntime } from '@brobot2/runtime/claude'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { loginRenewal } from '../src/main/connections/claude/subscription'
import { claudeLoginRenewer } from '../../../packages/runtime/src/claude/login-renewal'
import { callAs } from './helpers/call-tool'
import { giverStallNotices } from './helpers/giver-notice-host'
import { waitFor } from './helpers/test-timing'
import { FakeQuery, refused, Window } from './lib/a-window-over-a-host'
import { newConversationGive } from './lib/give-fixture'
import { syntheticProviderHome } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { sdkInit } from './lib/scripted-claude-query'

// Real host, ledger and Claude adapter over scripted SDK frames and a made-up sign-in.

describe('a person stops what waits for Resume after a sign-in change', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-kept-carry-on-', { synthetic: true })

  /** A Codex giver, and its Claude helper whose turn on that work waits for Resume on a renewed sign-in. */
  async function workKeptForResume(during?: 'stopTurns' | 'endProcesses', renew = true) {
    const cwd = join(scratch.dir, 'cwd')
    mkdirSync(cwd)
    const claudes: { query: FakeQuery; resumes: boolean }[] = []
    let login = 'fictional-token'
    const renewLogin = claudeLoginRenewer({
      findProgram: () => '/fictional/cli',
      env: {},
      readLogin: async () =>
        JSON.stringify({
          claudeAiOauth: { accessToken: login, expiresAt: Date.now() + 3_600_000 },
        }),
      run: async () => {
        if (during !== undefined) await pressed
        if (!renew) return { code: 1, timedOut: false }
        login = 'fictional-token-renewed'
        return { code: 0, timedOut: false }
      },
    })
    let release!: () => void
    const pressed = new Promise<void>((resolve) => (release = resolve))
    const homes = syntheticProviderHome(() => scratch.dir)
    const host = scratch.host({
      createRuntime: (provider) =>
        provider === 'codex'
          ? new FakeRuntime(provider)
          : new ClaudeRuntime(
              ({ prompt, options }) => {
                const query = new FakeQuery()
                claudes.push({ query, resumes: options.resume !== undefined })
                query.cli.listen(
                  (async function* () {
                    for await (const message of prompt) {
                      query.sent.push(message)
                      yield message
                    }
                  })(),
                )
                return query as never
              },
              async () => true,
              () => login,
              async () => login,
            ),
      prepareProviderHome: homes,
      providerHomePath: homes,
      resolveCwd: () => cwd,
      loginRenewal: (provider) =>
        provider === 'claude' ? loginRenewal({ renewLogin }) : undefined,
    })
    vi.spyOn(host, 'afterALaunch').mockResolvedValue(undefined)
    const { sink } = new Window(host)
    const { sessionId: giver } = await host.createSession({ provider: 'codex', cwd }, sink)
    const given = await callAs(host, giver, 'give_work', {
      ...newConversationGive('brobot', 'Count the spoons', 'Count them twice.'),
      connectionId: 'claude:sign-in',
      model: 'default',
    })
    expect(given, JSON.stringify(given)).toMatchObject({ outcome: 'ok' })
    const holder = String(given['agent'])
    // Reading the model list starts Claude too, and hands it nothing.
    const briefed = () => claudes.find(({ query }) => query.sent.length === 1)?.query
    await waitFor(() => briefed() !== undefined, 'the brief to arrive')
    const cut = briefed()!
    cut.emit(sdkInit('provider-A', cwd))
    await host.pause('pause', sink)
    cut.emit(refused())
    if (during !== undefined) {
      await waitFor(
        () => scratch.store.newestOfType?.(holder, 'work_recovery') != null,
        'the renewal to begin',
      )
      await host.pause(during, sink)
      release()
    }
    if (renew) {
      const again = () => claudes.find(({ resumes }) => resumes)?.query
      await waitFor(() => again() !== undefined, 'the reopening on the renewed sign-in')
      again()!.emit(sdkInit('provider-A', cwd))
    }
    await waitFor(() => {
      const recovery = scratch.store.newestOfType?.(holder, 'work_recovery')?.event
      return recovery?.type === 'work_recovery' && recovery.phase !== 'pending'
    }, 'the reopening to be decided')
    return { host, sink, giver, holder, reopened: claudes.find(({ resumes }) => resumes)?.query }
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 200))

  it('continues once when resumed without telling the giver', async () => {
    const { host, sink, giver, reopened } = await workKeptForResume()
    await settled()
    expect(giverStallNotices(scratch.store, giver)).toEqual([])
    await host.pause('resume', sink)
    await waitFor(() => reopened?.sent.length === 1, 'the turn to carry on')
    await settled()
    expect(reopened?.sent).toHaveLength(1)
    expect(giverStallNotices(scratch.store, giver)).toEqual([])
  })

  it('tells the giver when a restart leaves no continuation for Resume', async () => {
    const { host, giver } = await workKeptForResume()
    await settled()
    expect(giverStallNotices(scratch.store, giver)).toEqual([])
    await host.closeAll()
    const next = scratch.host()
    await next.resumeSession(giver, new Window(next).sink)
    await waitFor(
      () => giverStallNotices(scratch.store, giver).length === 1,
      'the abandoned turn to be reported',
    )
    expect(giverStallNotices(scratch.store, giver)).toEqual([expect.stringContaining('refused')])
  })

  it('tells the giver when the refused sign-in cannot be renewed, even while paused', async () => {
    const { giver } = await workKeptForResume(undefined, false)
    await waitFor(
      () => giverStallNotices(scratch.store, giver).length > 0,
      'the refusal to be reported',
    )
    expect(giverStallNotices(scratch.store, giver)[0]).toContain('refused')
  })

  it.each([
    ['Stop now once it is kept', 'stopTurns', false],
    ['Emergency stop once it is kept', 'endProcesses', false],
    ['Stop now during the renewal', 'stopTurns', true],
    ['Emergency stop during the renewal', 'endProcesses', true],
  ] as const)('%s tells the giver, once, that a person stopped it', async (_, stop, during) => {
    const { host, sink, giver, reopened } = await workKeptForResume(during ? stop : undefined)
    if (!during) await host.pause(stop, sink)
    await host.pause('resume', sink)
    await settled()
    expect(reopened?.sent).toEqual([])
    expect(giverStallNotices(scratch.store, giver)).toEqual([expect.stringContaining('a person')])
  })
})
