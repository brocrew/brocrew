import { CountingRuntime, restartWorld } from './lib/restart-world'
import { registerOpenConversationCases } from './helpers/restart-open-conversation-cases'
import { registerRestartDeliveryCases } from './helpers/restart-delivery-cases'
import { registerRestartWorkNoticeCases } from './helpers/restart-work-notice-cases'

import { waitFor } from './lib/f093-host'
import { callOn } from './helpers/call-tool'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ClaudeRuntime, claudeProjectDirName } from '@brobot2/runtime/claude'
import {
  CODEX_PROTOCOL_VERSION,
  CodexRuntime,
  createSpawnTransportFactory,
} from '@brobot2/runtime/codex'
import { ResumeError } from '@brobot2/runtime'
import { FakeLaunchGate } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import type { SendReceipt } from '../src/shared/tool-outcome'
import {
  A_CODEX_THREAD,
  aCodexThatRefuses,
} from '../../../packages/runtime/test/fixtures/a-codex-that-refuses'

/**
 * 🔴 **692 · a restart keeps what was open** (PM ruling R34).
 *
 * A graceful quit can stop idle conversations without erasing them from the next launch.
 * Relaunch must retain the root conversation and its helpers in the conversation list.
 *
 * ⛔ **R34a** — only what the QUIT closed comes back: a conversation a person closed, one that ended
 * on its own, one whose provider failed and one an agent ended stay closed. **R34b** — it comes back
 * OPEN and nothing runs that nobody asked for: its provider starts when something is sent to it,
 * never at the launch. **R34c** — a quit that could not record (a crash, a kill) falls back to
 * closed.
 *
 * ⚑ **Real host, real SQLite ledger, real migrations, real rails.** The only double is the provider,
 * subclassed to count every launch and keep the toolsets the host handed out — so "no provider
 * started" is a count of `start`/`resume` calls the HOST made, not an absence of events.
 *
 * ⚠️ **Each relaunch builds its own `SessionStore` over the same database** — the next launch's
 * repairs exclude what another live host in this process holds, and a restart that shared the
 * store would measure that exclusion instead (`a-next-launch-test-needs-its-own-store-object`).
 *
 * ⚑ **D-017 — what moved under this file.** R1: every delivery starts its recipient, asking every
 * rail a MESSAGE meets first and no launch rail. R2: a conversation is reachable and listed however
 * it stopped (`startable`), so the parent-only clause is gone. R3: a
 * stop ends nothing, and a message held at a quit waits for the next start. ⚠️ `keptOpenAcrossAQuit`
 * — the window's fact — stays on the quit's own stamp, so the rail rows below are unchanged.
 *
 * The rail lists conversations uniformly, showing `running` beside their state rather than an
 * open/closed distinction. Relaunch lists stopped conversations and starts none. A stop moves
 * no piece: only the interrupted turn determines what the giver is told and the person’s band
 * says. §2 and §6–§8 cover messages held at quit.
 */

describe('692 · a restart keeps what was open', () => {
  const world = restartWorld()
  const { theFourOpen, quitAndRelaunch, listed, buildHost, personPresses } = world

  registerOpenConversationCases(world)

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §3 · R34a — only what the QUIT closed
  // ───────────────────────────────────────────────────────────────────────────────────────────

  describe('§3 · R34a, D-017b — however it stopped, a conversation is listed as its neighbours are', () => {
    it('⚑ a conversation a person closed before the quit is listed as its neighbours are — nothing runs any', async () => {
      const { lead, children } = await theFourOpen()
      const { sessionId: closedByAPerson } = await world.host.createSession(
        { provider: 'claude', profileId: 'lead-2', approvalMode: 'ask', cwd: world.root },
        world.window,
      )
      await world.host.close(closedByAPerson, world.window)
      await quitAndRelaunch()

      expect(listed(closedByAPerson)).toEqual({ running: 'not-running' })
      expect(listed(lead)).toEqual({ running: 'not-running' })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    // ⛔ **`a child its parent ended before the quit stays closed` retired with `end_agent` (D-017,
    // commit 3)** — nothing ends a conversation now.

    it('⚑ a conversation whose provider failed before the quit is listed as the ones the quit stopped', async () => {
      const { children } = await theFourOpen()
      const failing = world.launched.at(-1)?.handle
      if (failing === undefined) throw new Error('no child handle')
      failing.simulateError('the provider fell over', true)
      const failed = children.at(-1) as string
      await waitFor(() => listed(failed)?.running === 'not-running', 'the failed child to end')
      await quitAndRelaunch()

      expect(listed(failed)).toEqual({ running: 'not-running' })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    it('⚑ a conversation a person was CLOSING when the quit began is listed as the ones the quit stopped', async () => {
      const { lead, children } = await theFourOpen()
      // ⛔ **Not awaited** — the quit lands while the person's Close is still tearing it down.
      const closing = world.host.close(lead, world.window)
      await quitAndRelaunch()
      await closing
      expect(listed(lead)).toEqual({ running: 'not-running' })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    it('⚑ a conversation whose provider failed IN PLACE — errored, not yet torn down — is listed as the ones the quit stopped', async () => {
      const { lead, children } = await theFourOpen()
      const failing = world.launched.at(-1)?.handle
      if (failing === undefined) throw new Error('no child handle')
      failing.simulateError('the provider fell over', true)
      // ⛔ **The quit in the same tick**, before the stream's end reaches the finalizer — so the slot
      // is still registered, its status is `errored`, and nothing is tearing it down yet.
      await quitAndRelaunch()
      expect(listed(children[2])).toEqual({ running: 'not-running' })
      expect(listed(lead)).toEqual({ running: 'not-running' })
    })

    it('⚑ a stopped conversation being REOPENED when the quit began is left with nothing running — it never started', async () => {
      const { sessionId } = await world.host.createSession(
        { provider: 'claude', profileId: 'reopened-late', approvalMode: 'ask', cwd: world.root },
        world.window,
      )
      await world.host.close(sessionId, world.window)
      await quitAndRelaunch()
      expect(listed(sessionId)).toEqual({ running: 'not-running' })
      // ⛔ **Held inside the launch**, so the quit finds a reservation with no provider behind it.
      world.gate = new FakeLaunchGate()
      world.host = buildHost()
      const reopening = world.host.resumeSession(sessionId, world.window).catch(() => 'refused')
      await waitFor(() => (world.gate?.held ?? 0) > 0, 'the reopen to be inside its launch')
      await quitAndRelaunch()
      await reopening
      expect(listed(sessionId)).toEqual({ running: 'not-running' })
    })

    it('⚑ a conversation whose provider ENDED on its own, not yet torn down, is listed as the ones the quit stopped', async () => {
      const { lead, children } = await theFourOpen()
      const ending = world.launched.at(-1)?.handle
      if (ending === undefined) throw new Error('no child handle')
      // ⛔ **The provider stops itself and the quit lands in the same tick** — before the stream's
      // end reaches the finalizer, so the slot is registered and its handle already says `ended`.
      void ending.close()
      await quitAndRelaunch()
      expect(listed(children[2])).toEqual({ running: 'not-running' })
      expect(listed(lead)).toEqual({ running: 'not-running' })
    })

    it('⚑ a person’s Close of one the quit stopped starts nothing — and it is listed the same after another quit', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const before = world.launched.length
      await world.host.close(children[0], world.window)
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(listed(lead)).toEqual({ running: 'not-running' })
      await quitAndRelaunch()
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(world.launched.length - before).toBe(0)
    })

    const expectFailedMessageWake = async (tools: AgentToolset, child: string): Promise<void> => {
      const said = await callOn(tools, 'message_agent', { agent: child, text: 'are you there' })
      expect(said, JSON.stringify(said)).toMatchObject({
        outcome: 'ok',
        receipt: { recipient: { id: child, state: { kind: 'cannot-run' } } },
      })
    }

    it('a lost provider session leaves the same conversation recorded and starts no replacement', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      // ⛔ **The provider forgets what it issued** — a conversation its files no longer hold.
      world.issued.forgetAll()
      const before = world.store
        .recorded()
        .map(({ sessionId }) => sessionId)
        .sort()
      const said = await callOn(tools, 'message_agent', {
        agent: children[0],
        text: 'are you there',
      })
      expect(said, JSON.stringify(said)).toMatchObject({
        outcome: 'ok',
        receipt: {
          recorded: { kind: 'message', id: expect.any(String) },
          recipient: {
            id: children[0],
            state: { kind: 'cannot-run', cause: { code: 'provider-file-missing' } },
          },
        },
      })
      expect(world.store.messagesWaitingIn(children[0])).toContainEqual(
        expect.objectContaining({
          messageId: (said.receipt as SendReceipt).recorded.id,
          text: 'are you there',
          authorship: expect.objectContaining({ relayedFrom: lead }),
        }),
      )
      expect(
        world.store
          .recorded()
          .map(({ sessionId }) => sessionId)
          .sort(),
      ).toEqual(before)
      expect(world.store.replacements()).toEqual([])
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(listed(children[1])).toEqual({ running: 'not-running' })
    })

    it('⛔ …but a start that failed for a reason of THIS attempt leaves it as it was, to be tried again', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      CountingRuntime.failTheNextResume = new Error('the app-server closed its pipe')
      await expectFailedMessageWake(tools, children[0])
      // ⚑ **Still open**: nothing about the conversation was learned — only that this start failed.
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    /**
     * 🔴 **706 · …and a CODEX thread its app-server no longer has is let go too** (`705` F-3).
     *
     * ⚑ **The error is the real adapter's**: `CodexRuntime.resume` over the product's own
     * `createSpawnTransportFactory`, against a `codex` that refuses `thread/resume` with the bytes
     * `probe:codex-lost-thread` measured on the bundled `0.146.0`. ⛔ **Measured on `main`: kept
     * open** — the refusal rides as `cause`, and the host let go only of a causeless `ResumeError`,
     * so every press failed again, forever. ⚠️ The row it is handed to is a Claude one: the host's
     * reading of a refused resume is the same for every provider, and what differs is the error.
     */
    const aCodexResumeRefused = async (scenario: 'no-rollout' | 'died'): Promise<unknown> => {
      const home = join(world.userData, `codex-706-${scenario}`, 'home')
      const cwd = join(world.userData, `codex-706-${scenario}`, 'cwd')
      mkdirSync(home, { recursive: true })
      mkdirSync(cwd, { recursive: true })
      const codex = aCodexThatRefuses(
        join(world.userData, `codex-706-${scenario}`, 'bin'),
        scenario,
        CODEX_PROTOCOL_VERSION,
        cwd,
      )
      const refused = await new CodexRuntime(createSpawnTransportFactory(codex))
        .resume(
          { provider: 'codex', sessionId: A_CODEX_THREAD, cwd, rotation: 0 },
          { providerHome: home },
        )
        .then(
          () => null,
          (error: unknown) => error,
        )
      expect(refused).toBeInstanceOf(ResumeError)
      // ⚑ The premise both arms stand on: each carries its cause, so *"has a cause"* cannot tell them apart.
      expect((refused as Error).cause).toBeInstanceOf(Error)
      return refused
    }

    it('a Codex no-rollout reply becomes the same typed missing-session failure', async () => {
      const lost = await aCodexResumeRefused('no-rollout')
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      CountingRuntime.theNextResumeThrows = lost
      const said = await callOn(tools, 'message_agent', {
        agent: children[0],
        text: 'are you there',
      })
      expect(said, JSON.stringify(said)).toMatchObject({
        outcome: 'ok',
        receipt: {
          recipient: {
            id: children[0],
            state: { kind: 'cannot-run', cause: { code: 'provider-file-missing' } },
          },
        },
      })
      expect(world.store.replacements()).toEqual([])
      expect(listed(children[0])).toEqual({ running: 'not-running' })
      expect(listed(children[1])).toEqual({ running: 'not-running' })
    })

    it('🔴 706 · …and a PERSON’s press finds it out the same way', async () => {
      const lost = await aCodexResumeRefused('no-rollout')
      const { children } = await theFourOpen()
      await quitAndRelaunch()
      CountingRuntime.theNextResumeThrows = lost
      await expect(world.host.resumeSession(children[0], world.window)).rejects.toMatchObject({
        cause: { unavailable: 'its-session-is-gone', cause: lost },
      })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    it('⛔ 706 · …but a Codex app-server that DIED in the resume — the adapter’s own error — leaves it as it was, to be tried again', async () => {
      const died = await aCodexResumeRefused('died')
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      const tools = await personPresses(lead)
      CountingRuntime.theNextResumeThrows = died
      await expectFailedMessageWake(tools, children[0])
      // ⚑ **Still open**: an app-server that died says nothing about the conversation.
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    // Windows chmod cannot construct a POSIX permission denial.
    it.skipIf(process.platform === 'win32')(
      '⛔ 706 · …and a CLAUDE home its own probe could not READ — the adapter’s own error — leaves it as it was',
      async () => {
        // ⚠️ **`706` review** — Claude's probe was `existsSync`, which answers *"not there"* for a file
        // it could not read; on `main` that was *"session not found"* and the conversation was let go.
        // ⚑ **The folder the working folder names is the one it cannot read**, and `projects/` itself
        // is listable — so the probe's own doubt is all that stands between it and a never (the `706`
        // review, round four: an unreadable `projects/` is ALSO refused by its listing).
        const home = join(world.userData, 'claude-706-unreadable')
        const projects = join(home, 'projects', claudeProjectDirName(world.root))
        mkdirSync(projects, { recursive: true })
        chmodSync(projects, 0o000)
        let unreadable: unknown
        try {
          unreadable = await new ClaudeRuntime()
            .resume(
              { provider: 'claude', sessionId: 'sess_706', cwd: world.root, rotation: 0 },
              { providerHome: home },
            )
            .then(
              () => null,
              (error: unknown) => error,
            )
        } finally {
          chmodSync(projects, 0o755)
        }
        expect(unreadable).toBeInstanceOf(ResumeError)
        const { lead, children } = await theFourOpen()
        await quitAndRelaunch()
        const tools = await personPresses(lead)
        CountingRuntime.theNextResumeThrows = unreadable
        await expectFailedMessageWake(tools, children[0])
        expect(listed(children[0])).toEqual({ running: 'not-running' })
      },
    )

    it('⚑ a person’s Close while it is STARTING — pressed, then closed before it arrived — leaves nothing running', async () => {
      const { lead, children } = await theFourOpen()
      await quitAndRelaunch()
      world.gate = new FakeLaunchGate()
      const pressing = world.host.resumeSession(lead, world.window).catch(() => 'cancelled')
      await waitFor(() => (world.gate?.held ?? 0) > 0, 'the press to be inside its launch')
      await world.host.close(lead, world.window)
      await pressing
      expect(listed(lead)).toEqual({ running: 'not-running' })
      await quitAndRelaunch()
      expect(listed(lead)).toEqual({ running: 'not-running' })
      expect(listed(children[0])).toEqual({ running: 'not-running' })
    })

    // ⛔ **`its parent’s end while its start is in flight leaves it closed` retired with `end_agent`
    // (D-017, commit 3)** — nothing ends a conversation now.

    it('⚑ the quit records its open conversations before teardown starts', async () => {
      const { lead, children } = await theFourOpen()
      const quitting = world.store
      const seenWhenWritten: string[][] = []
      const write = quitting.closedByTheQuit.bind(quitting)
      quitting.closedByTheQuit = (ids, at) => {
        // The open list is saved while these conversations are still running, before drains.
        seenWhenWritten.push(
          [lead, ...children].filter(
            (id) => quitting.resumable().find((row) => row.sessionId === id)?.status !== 'ended',
          ),
        )
        write(ids, at)
      }
      await quitAndRelaunch()
      expect(seenWhenWritten).toEqual([[lead, ...children]])
      expect(listed(lead)).toEqual({ running: 'not-running' })
    })
  })

  registerRestartDeliveryCases(world)
  registerRestartWorkNoticeCases(world)
})
