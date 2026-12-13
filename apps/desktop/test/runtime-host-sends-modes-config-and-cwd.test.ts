import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type StartOptions } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { SessionRef } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { type ResumableSession, type SessionStore } from '../src/main/db/session-store'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { RuntimeHost } from './helpers/test-host'
import type { CreateSessionInput } from '../src/shared/runtime-ipc'
import { waitFor } from './lib/runtime-host-sink-fixture'

/**
 * The host, driven end to end against `FakeRuntime`: send anyway mid-turn, approval mode, the agent
 * config rows and the recorded workspace cwd. Split from `runtime-host.test.ts` with every test name unchanged.
 */

/**
 * Sending during a running turn composes interrupt, wait for terminalization, then send.
 * `SessionMachine` allows only one live turn per session; racing another send would violate
 * that invariant.
 */
describe('RuntimeHost.sendInterrupting — send anyway, mid-turn (074)', () => {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-host-interrupt-'))
  let host: RuntimeHost
  let sink: RecordingSink
  let holdFirst: boolean

  beforeEach(() => {
    let counter = 0
    holdFirst = false
    sink = new RecordingSink()
    host = new RuntimeHost({
      store: NULL_SESSION_STORE,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new (class extends FakeRuntime {
          override async start(options: StartOptions) {
            const handle = await super.start(options)
            if (holdFirst) handle.holdNextTurn()
            return handle
          }
        })(provider),
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: `${provider} config model`,
        authNote: null,
        files: [],
      }),
    })
  })
  afterEach(async () => {
    await host.closeAll()
  })

  it('interrupts the running turn, then sends — the plain send would have waited behind it', async () => {
    holdFirst = true
    const created = await host.createSession({ provider: 'claude' }, sink)
    await host.send(created.sessionId, 'first', sink)
    await waitFor(() => sink.types().includes('user_turn'), 'the first turn to be recorded')

    // A plain send here does not start a turn — that is the trap the user was in. ⚠️ **It was
    // REFUSED until 670**, with the adapter's sentence; since 670 a send that loses to a running
    // turn is HELD, so it waits behind ordinary work, and interrupting is still the only
    // way to have it now.
    await host.send(created.sessionId, 'held while it works', sink)
    expect(
      sink.messages.some(
        (m) => m.event.type === 'message_queued' && m.event.text === 'held while it works',
      ),
    ).toBe(true)
    expect(
      sink.messages.filter((m) => m.event.type === 'status' && m.event.state === 'working'),
    ).toHaveLength(1)
    // ⚑ **Taken back, so what follows measures the interrupt alone** (670, from the review): a held
    // message left in the mailbox would flush after the interrupt and open a second `working` of
    // its own, and the wait below could be met without `second` ever being handed over.
    const held = sink.messages.find(
      (m) => m.event.type === 'message_queued' && m.event.text === 'held while it works',
    )?.event
    if (held?.type !== 'message_queued' || held.messageId === undefined) {
      throw new Error('the plain send was not held')
    }
    await host.cancelQueuedMessage(created.sessionId, held.messageId, sink)

    await host.sendInterrupting(created.sessionId, 'second', { ownerId: 'agent:sess_peer' })

    // The first turn ended as interrupted, and the second turn really started.
    //
    // ⚠️ **Awaited rather than asserted (064).** `sendInterrupting` returns as soon as the HANDLE
    // reports idle, and the handle's status is set the moment the event is pushed — the pump that
    // carries those events to the sink is a separate loop. So this was always a race between the
    // terminal `turn` reaching the sink and the next line running; it happened to win. Adding one
    // event to the Fake's turn (the `working` a real adapter publishes when a card is answered) was
    // enough to lose it. Waiting is what the assertion meant all along.
    await waitFor(
      () => sink.messages.some((m) => m.event.type === 'turn' && m.event.state === 'interrupted'),
      'the first turn to end as interrupted',
    )
    await waitFor(
      () =>
        sink.messages.filter((m) => m.event.type === 'status' && m.event.state === 'working')
          .length >= 2,
      'the second turn to start working',
    )
    // ⚑ **And the words that started it were the replacement's.**
    expect(
      sink.messages.some((m) => m.event.type === 'user_turn' && m.event.text === 'second'),
    ).toBe(true)
  })

  it('falls through to a plain send when the session is already idle', async () => {
    const created = await host.createSession({ provider: 'claude' }, sink)
    await host.sendInterrupting(created.sessionId, 'only message', sink)
    await waitFor(() => sink.types().includes('assistant_message'), 'the turn to run')
    // Nothing was interrupted — there was nothing to interrupt.
    expect(
      sink.messages.some((m) => m.event.type === 'turn' && m.event.state === 'interrupted'),
    ).toBe(false)
  })

  it('rejects for an unknown session, like every other host command', async () => {
    await expect(host.sendInterrupting('nope', 'hi', sink)).rejects.toThrow()
  })
})

// ⚑ **D-017b · the provider process line (076) is gone** — `SessionLiveness.process` said whether a
// provider process runs and which pid it has, which is a process fact `05` rule 5 keeps off every
// surface; its four tests went with it (the Info row that drew it, `session-process`, is gone too).

/**
 * Auto-approve mode at the boundary (078). The dangerous mode must be reachable ONLY by asking for
 * it by name — everything else, including a malformed value crossing the wire, resolves to `ask`.
 */
describe('RuntimeHost — approval mode (078)', () => {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-host-yolo-'))

  function yoloHost(store: SessionStore = NULL_SESSION_STORE) {
    let counter = 0
    const started: StartOptions[] = []
    const host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => {
        const runtime = new FakeRuntime(provider)
        const start = runtime.start.bind(runtime)
        runtime.start = async (opts) => {
          started.push(opts)
          return start(opts)
        }
        return runtime
      },
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: `${provider} config model`,
        authNote: null,
        files: [],
      }),
    })
    return { host, started }
  }

  it('OMITTED approvalMode resolves to ask — the safe default at the contract boundary', async () => {
    const { host, started } = yoloHost()
    const created = await host.createSession({ provider: 'claude' }, new RecordingSink())
    expect(started[0]?.approvalMode).toBe('ask')
    expect(created.approvalMode).toBe('ask')
    // Every session states its mode (082): a blank that means "ask" is not a disclosure, and it
    // left a checked yolo box next to a running ask-session looking like yolo was broken.
    expect(created.approvalNote).toBe('approvals: Ask')
    await host.closeAll()
  })

  it('auto is passed through and disclosed, with the Codex sandbox called out', async () => {
    const { host, started } = yoloHost()
    const created = await host.createSession(
      { provider: 'codex', approvalMode: 'auto' },
      new RecordingSink(),
    )
    expect(started[0]?.approvalMode).toBe('auto')
    expect(created.approvalMode).toBe('auto')
    // The approved panel wording is Ask/Auto; provider behaviour and sandbox claims stay the same.
    expect(created.approvalNote).toContain('Auto')
    expect(created.approvalNote, 'the old word is gone, not merely joined').not.toContain('AUTO')
    // ⚠️ …and it says what is not asked rather than what is not shown. *"No prompts"* described the
    // app's own cards and stopped there — the reading that let *"Bash raises a card in every mode"*
    // stand in `confinement.ts` for three dispatches.
    expect(created.approvalNote).toContain('nothing is asked')
    expect(created.approvalNote, 'Codex also loses its sandbox').toContain('sandbox OFF')
    await host.closeAll()
  })

  it('Claude auto discloses no sandbox claim — it has no separate sandbox axis', async () => {
    const { host } = yoloHost()
    const created = await host.createSession(
      { provider: 'claude', approvalMode: 'auto' },
      new RecordingSink(),
    )
    expect(created.approvalNote).toContain('Auto')
    expect(created.approvalNote).not.toContain('AUTO')
    expect(created.approvalNote).not.toContain('sandbox')
    await host.closeAll()
  })

  it('an ASK session says so — the mode is never invisible (082)', async () => {
    const { host } = yoloHost()
    for (const provider of ['claude', 'codex'] as Provider[]) {
      const created = await host.createSession({ provider }, new RecordingSink())
      expect(created.approvalNote, provider).toBe('approvals: Ask')
      // Neutral, not a warning: only the unattended mode shouts.
      expect(created.approvalNote).not.toContain('⚠')
    }
    await host.closeAll()
  })

  it('a malformed mode can never reach auto — it resolves to ask', async () => {
    const { host, started } = yoloHost()
    await host.createSession(
      { provider: 'codex', approvalMode: 'AUTO' as 'auto' },
      new RecordingSink(),
    )
    expect(started[0]?.approvalMode).toBe('ask')
    await host.closeAll()
  })

  it('switching mid-conversation reports what is RUNNING and what is pending, separately (034)', async () => {
    const { host } = yoloHost()
    const sink = new RecordingSink()
    const created = await host.createSession({ provider: 'codex' }, sink)
    const disclosure = await host.setApprovalMode(created.sessionId, 'auto', sink)

    // The Fake honours the same next-turn contract as the real adapters, so nothing has moved yet.
    expect(disclosure.approvalMode, 'still what the session is running under').toBe('ask')
    expect(disclosure.pendingApprovalMode).toBe('auto')
    expect(disclosure.approvalNote).toBe('approvals: Ask · Auto from your next message')
    await host.closeAll()
  })

  it('…and once a turn adopts it, the disclosure becomes the plain warning again (034)', async () => {
    const { host } = yoloHost()
    const sink = new RecordingSink()
    const created = await host.createSession({ provider: 'codex' }, sink)
    await host.setApprovalMode(created.sessionId, 'auto', sink)
    await host.send(created.sessionId, 'go', sink)

    const after = await host.setApprovalMode(created.sessionId, 'auto', sink)
    expect(after.approvalMode).toBe('auto')
    expect(after.pendingApprovalMode, 'nothing outstanding').toBeNull()
    expect(after.approvalNote).toContain('sandbox OFF')
    await host.closeAll()
  })

  it('PUSHES the change, because the turn that adopts it answers no command (034)', async () => {
    // Caught by the UI smoke, not by a unit test: the mode moves inside the handle when a turn
    // starts, and no command returns at that moment. Without a push the header sat on "AUTO from
    // your next message" for the whole turn that actually adopted it — which reads exactly like a
    // switch that did not work, on the one control where that doubt matters most.
    const { host } = yoloHost()
    const sink = new RecordingSink()
    const created = await host.createSession({ provider: 'codex' }, sink)
    const approvals = (): (string | undefined)[] =>
      sink.liveness.map((l) => JSON.stringify(l.approval)).filter(Boolean)

    await host.setApprovalMode(created.sessionId, 'auto', sink)
    expect(sink.liveness.at(-1)?.approval).toEqual({
      approvalMode: 'ask',
      // Nothing has been granted wholesale, and the disclosure says so rather than omitting it
      // (058): an absent field would be indistinguishable from an older host that could not answer.
      blanketGrants: [],
      pendingApprovalMode: 'auto',
      approvalNote: 'approvals: Ask · Auto from your next message',
    })

    const before = approvals().length
    await host.send(created.sessionId, 'go', sink)
    expect(sink.liveness.at(-1)?.approval?.approvalMode, 'the turn adopted it').toBe('auto')
    expect(sink.liveness.at(-1)?.approval?.pendingApprovalMode).toBeNull()
    expect(approvals().length, 'exactly one push for the adoption').toBe(before + 1)

    // …and a change that changes nothing says nothing: the channel is re-rendered from.
    const quiet = sink.liveness.length
    await host.setApprovalMode(created.sessionId, 'auto', sink)
    expect(sink.liveness.length).toBe(quiet)
    await host.closeAll()
  })

  it('says so IMMEDIATELY when the mode change did not persist (034 review)', async () => {
    // Every other durable write in the host sits inside a call that reports the failure in the same
    // step. This one did not, and the command is exactly the one where that matters: setting yolo
    // and walking away is an ordinary thing to do, and it is the case where no further turn or
    // provider event would ever arrive to carry the notice. The session would come back in the mode
    // the user tried to leave, with nothing anywhere having said the write failed.
    const { host } = yoloHost({
      ...NULL_SESSION_STORE,
      setApprovalMode: () => {
        throw new Error('database is locked')
      },
    })
    const sink = new RecordingSink()
    const created = await host.createSession({ provider: 'codex' }, sink)
    const before = sink.messages.filter((m) => m.event.type === 'error').length

    await expect(host.setApprovalMode(created.sessionId, 'auto', sink)).rejects.toThrow(
      /could not save/,
    )

    const notices = sink.messages.filter((m) => m.event.type === 'error')
    expect(notices.length, 'reported by the command itself, not by the next turn').toBe(before + 1)
    const notice = notices.at(-1)?.event
    expect(notice).toMatchObject({ fatal: false })
    expect(notice && 'message' in notice ? notice.message : '').toMatch(/could not save/)
    await host.closeAll()
  })
})

/**
 * The agent rows on the info panel (081). The host composes them so the renderer never learns that
 * Claude has no reasoning knob while Codex does.
 */
describe('RuntimeHost — the agent config rows (081)', () => {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-host-agent-'))

  function hostWith(
    agentInfo:
      { model?: string; reasoningEffort?: string; reasoningEffortReported?: boolean } | undefined,
  ) {
    let counter = 0
    return new RuntimeHost({
      store: NULL_SESSION_STORE,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => {
        const runtime = new FakeRuntime(provider)
        const start = runtime.start.bind(runtime)
        runtime.start = async (opts) => {
          const handle = await start(opts)
          Object.defineProperty(handle, 'agentInfo', { get: () => agentInfo })
          return handle
        }
        return runtime
      },
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: `${provider} config model`,
        authNote: null,
        files: [],
      }),
    })
  }

  async function rows(
    provider: Provider,
    agentInfo: Parameters<typeof hostWith>[0],
    /** ⚑ D-042 · what the launch names — nothing, by default, and R1 then names it. */
    named: Omit<CreateSessionInput, 'provider'> = {},
  ) {
    const sink = new RecordingSink()
    const host = hostWith(agentInfo)
    const created = await host.createSession({ provider, ...named }, sink)
    await host.close(created.sessionId, sink)
    await waitFor(() => sink.liveness.length > 0, 'a liveness message')
    await host.closeAll()
    return sink.liveness[0]?.agent ?? []
  }

  it('a REPORTED effort is shown as fact — Codex describes the thread it is running', async () => {
    expect(
      await rows('codex', {
        model: 'gpt-5.1-codex',
        reasoningEffort: 'high',
        reasoningEffortReported: true,
      }),
    ).toEqual([
      { label: 'model', value: 'gpt-5.1-codex' },
      { label: 'reasoning', value: 'high' },
    ])
  })

  it('a REQUESTED effort is marked as one — the provider never confirmed it (024)', async () => {
    // Claude accepts `Options.effort` but echoes nothing back (its `init` carries model/cwd/tools
    // and no effort), and the SDK documents a silent downgrade on models that do not support the
    // level. So the value is our request, and saying it plainly is the only honest option.
    expect(
      await rows('claude', {
        model: 'claude-opus-4-8',
        reasoningEffort: 'high',
        reasoningEffortReported: false,
      }),
    ).toEqual([
      { label: 'model', value: 'claude-opus-4-8' },
      { label: 'reasoning', value: 'high (requested)' },
    ])
  })

  it('no effort at all still reads "not reported" — the old hard-coded n/a is gone (024)', async () => {
    // `n/a` claimed the provider HAS no such setting. That was false for both providers, and it is
    // a much stronger claim than "nothing has been reported".
    //
    // ⚑ **D-042 · "no effort at all" is now a MODEL's fact, not a launch's** (R1: every launch names
    // its effort). A launch naming nothing runs at `high` by name — the A, which says its request —
    // so the honest empty needs a model whose own list row offers no levels (the Fake's `-b` row,
    // as Claude's `haiku`): R1 names it none, and nothing was asked to report.
    const asked = await rows('claude', { model: 'claude-opus-4-8' })
    expect(asked).toEqual([
      { label: 'model', value: 'claude-opus-4-8' },
      { label: 'reasoning', value: 'medium (requested)' },
    ])
    const shown = await rows('claude', { model: 'fake-claude-b' }, { model: 'fake-claude-b' })
    expect(shown).toEqual([
      { label: 'model', value: 'fake-claude-b' },
      { label: 'reasoning', value: '…' },
    ])
    expect(JSON.stringify([asked, shown])).not.toContain('n/a')
  })

  it('shows a neutral placeholder before the provider reports — never a guessed default', async () => {
    // ⚑ **D-042 moved this from `…` to a NAMED request** (R1). A Codex launch that names nothing
    // runs on the row Codex's own `model/list` marks `isDefault`, at that row's own default effort —
    // the Fake's `-a` row at `medium` — so before the provider reports, the rows say that request,
    // marked as one. ⛔ Still never a GUESSED default: it is the provider's own answer, by name.
    const shown = await rows('codex', undefined)
    expect(shown.map((r) => r.value)).toEqual(['fake-codex-a (requested)', 'medium (requested)'])
    // Specifically: it must not fall back to the config-file model, which is a different thing.
    expect(shown.some((r) => r.value.includes('config model'))).toBe(false)
  })
})

/**
 * The workspace, through the host (Slice 2 · 006) — and the PO's open question: a conversation's
 * cwd is chosen at create, RECORDED, and replayed on resume. It is never re-derived, so a resumed
 * conversation reopens the same directory even if the default has since moved.
 */
describe('RuntimeHost — the workspace cwd is recorded and replayed (006)', () => {
  const userData = mkdtempSync(join(tmpdir(), 'brobot2-host-workspace-'))
  const workspace = join(userData, 'brobot-workspace')

  function hostWith(
    resolveCwd: (sessionId: string, requested?: string) => string,
    store: typeof NULL_SESSION_STORE = NULL_SESSION_STORE,
  ) {
    let counter = 0
    const started: { cwd: string; systemHint?: string; provider: Provider }[] = []
    const resumed: SessionRef[] = []
    /** What the RESUME path was handed (158) — the half that was `undefined` from 056 to 158. */
    const resumedHints: (string | undefined)[] = []
    const host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => {
        const runtime = new FakeRuntime(provider)
        const start = runtime.start.bind(runtime)
        runtime.start = async (opts) => {
          started.push({ cwd: opts.cwd, systemHint: opts.systemHint, provider })
          return start(opts)
        }
        const resume = runtime.resume.bind(runtime)
        runtime.resume = async (ref, options) => {
          resumed.push(ref)
          resumedHints.push(options.systemHint)
          return resume(ref, options)
        }
        return runtime
      },
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd,
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: `${provider} config model`,
        authNote: null,
        files: [],
      }),
      // The 006 shape, now expressed through 158's seam: one directory, one provider, one string.
      // What the real composition root does is read files (see `instructions.test.ts`); what the
      // HOST owes is to pass whatever it is given to both launch paths, and that is what this stub
      // isolates.
      readInstructions: (provider, cwd) => {
        const hint =
          cwd === workspace && provider === 'claude' ? 'workspace instructions' : undefined
        return {
          instructions: hint
            ? {
                agentMemory: [],
                injected: [
                  {
                    kind: 'workspace-instructions' as const,
                    path: join(workspace, 'CLAUDE.md'),
                    text: hint,
                    bytes: hint.length,
                    truncated: false,
                  },
                ],
                provider: [],
                refused: [],
                note: 'read at launch',
                recallsReported: false,
                writesReported: false,
                composed: null,
              }
            : {
                injected: [],
                agentMemory: [],
                provider: [],
                refused: [],
                note: '',
                recallsReported: false,
                writesReported: false,
                composed: null,
              },
          systemHint: hint,
        }
      },
    })
    return { host, started, resumed, resumedHints }
  }

  it("a new conversation's recorded cwd is the workspace", async () => {
    const { host, started } = hostWith(() => workspace)
    const created = await host.createSession({ provider: 'codex' }, new RecordingSink())
    expect(started[0]?.cwd).toBe(workspace)
    // The ref the session is recorded under carries that same cwd — this is what resume replays.
    expect(created.ref?.cwd).toBe(workspace)
    await host.closeAll()
  })

  it('RESUME reopens the RECORDED cwd, even after the default has moved (the PO question)', async () => {
    // The answer to "does an agent's working directory persist across resume?": it is recorded on
    // the session's ref at create and REPLAYED — never re-derived. A later launch whose default cwd
    // has moved must not drag an existing conversation along with it.
    const ref = { provider: 'codex' as const, sessionId: 'th_1', cwd: workspace, rotation: 0 }
    const recorded = {
      sessionId: 'sess_1',
      provider: 'codex' as const,
      ref,
      cwd: workspace,
      status: 'idle' as const,
      approvalMode: 'ask' as const,
      profileId: 'default',
      model: 'fake-codex-a',
      updatedAt: Date.now(),
    }
    const moved = join(userData, 'somewhere-else')
    const { host, started, resumed } = hostWith(() => moved, {
      ...NULL_SESSION_STORE,
      find: (sessionId: string) =>
        sessionId === recorded.sessionId ? (recorded as unknown as ResumableSession) : null,
    } as typeof NULL_SESSION_STORE)

    // The Fake honestly refuses a ref it never issued (034) — irrelevant here: the property under
    // test is what the HOST handed the adapter, captured before that refusal.
    await expect(host.resumeSession(recorded.sessionId, new RecordingSink())).rejects.toThrow()

    expect(resumed[0]?.cwd, 'resume replays the recorded cwd').toBe(workspace)
    expect(resumed[0]?.cwd, 'and never the moved default').not.toBe(moved)
    expect(started, 'resume must not go through the create path').toHaveLength(0)
    await host.closeAll()
  })

  it('Claude gets the instructions injected; Codex does not (it reads AGENTS.md itself)', async () => {
    const { host, started } = hostWith(() => workspace)
    const claude = await host.createSession({ provider: 'claude' }, new RecordingSink())
    const codex = await host.createSession({ provider: 'codex' }, new RecordingSink())
    expect(started[0]?.systemHint).toBe('workspace instructions')
    expect(started[1]?.systemHint).toBeUndefined()
    // ⛔ **And the renderer is told the SAME thing the model was** (158). The pair is the point: an
    // injection the user cannot see is exactly what this ticket is about, so asserting the adapter
    // got the text without asserting the disclosure carries it would re-open the hole one layer up.
    expect(claude.instructions.injected.map((i) => i.text)).toEqual(['workspace instructions'])
    expect(codex.instructions.injected, 'nothing injected ⇒ nothing to show').toEqual([])
    await host.closeAll()
  })

  it('⛔ the instructions are re-applied on RESUME — the half 156 named as missing', async () => {
    // *"A start-only append would make the developer forget who they are after reopening."* Every
    // conversation reopened between 056 and 158 came back without them: `ResumeOptions` had no
    // field to carry one and this path passed none.
    const ref = { provider: 'claude' as const, sessionId: 'th_1', cwd: workspace, rotation: 0 }
    const recorded = {
      sessionId: 'sess_1',
      provider: 'claude' as const,
      ref,
      cwd: workspace,
      status: 'idle' as const,
      approvalMode: 'ask' as const,
      profileId: 'default',
      model: 'fake-claude-a',
      updatedAt: Date.now(),
    }
    const { host, resumedHints } = hostWith(() => workspace, {
      ...NULL_SESSION_STORE,
      find: (sessionId: string) =>
        sessionId === recorded.sessionId ? (recorded as unknown as ResumableSession) : null,
    } as typeof NULL_SESSION_STORE)

    // As above: the Fake refuses a ref it never issued, and what is under test is what the host
    // handed the adapter before that refusal.
    await expect(host.resumeSession(recorded.sessionId, new RecordingSink())).rejects.toThrow()
    expect(resumedHints[0], 'the reopen carries what the launch carried').toBe(
      'workspace instructions',
    )
    await host.closeAll()
  })

  it('…and a resume that reads nothing sends nothing — no fabricated hint', async () => {
    // The paired negative. `readInstructions` returns `undefined` for a cwd that is not the
    // workspace, and the resume must pass that through rather than inventing text to fill a field
    // that now exists.
    const elsewhere = join(userData, 'some-other-repo')
    const ref = { provider: 'claude' as const, sessionId: 'th_2', cwd: elsewhere, rotation: 0 }
    const recorded = {
      sessionId: 'sess_2',
      provider: 'claude' as const,
      ref,
      cwd: elsewhere,
      status: 'idle' as const,
      approvalMode: 'ask' as const,
      profileId: 'default',
      model: 'fake-claude-a',
      updatedAt: Date.now(),
    }
    const { host, resumedHints } = hostWith(() => elsewhere, {
      ...NULL_SESSION_STORE,
      find: (sessionId: string) =>
        sessionId === recorded.sessionId ? (recorded as unknown as ResumableSession) : null,
    } as typeof NULL_SESSION_STORE)

    await expect(host.resumeSession(recorded.sessionId, new RecordingSink())).rejects.toThrow()
    expect(resumedHints).toEqual([undefined])
    await host.closeAll()
  })
})
