import type { TranscriptEvent } from '../src/shared/conversation-events'
import { expect, it } from 'vitest'
import { CODEX_TOOL_NAMING, codexAuthHealth } from '@brobot2/runtime/codex'
import { copyMachineCodexSignIn } from '../../../packages/runtime/test/fixtures/copy-machine-codex-sign-in'
import { qualify } from '@brobot2/shared/tool-naming'
import { type AgentRuntime } from '@brobot2/runtime'
import { bundledCodexTransportFactory } from '../../../packages/runtime/smoke/bundled-codex'
import { runEvidence } from '../../../packages/runtime/smoke/run-paths'
import { AGENT_TOOL_SERVER } from '../src/main/runtime/tool-families/catalog'

import {
  boundedUntil,
  endSmokeWorld,
  smokeHost,
  SmokeRecorder,
  smokeSay,
  smokeWorld,
} from './live-smoke-kit'
import { codexOnItsSignIn } from './codex-on-its-sign-in'
/**
 * 🔴 **348 · a REAL Codex child calls a BroBot tool, gives another agent work, and talks to it.**
 *
 * ⚑ **D-016 · the verb is `give_work`**, which starts the other agent's conversation and hands it
 * the work as its first turn, where `348` spawned a child with `spawn_agent` and then spoke to it.
 * The rig still asks for two calls — the give, then a note — so the second verb is still measured.
 *
 * ⛔ **`347` performed this on Claude and left the Codex half empty**: *"A Codex child gets none."*
 * This is that half. The published tools now reach Codex through this app's MCP server
 * (`core-mcp.ts`), so a call comes back as an `mcpToolCall` item on the brobot server.
 *
 * ## ⚠️ What this costs, and what it touches
 *
 * Three real Codex children on the CHEAP model — the child's because a person chose it for its
 * agent, since a give names no model — and Codex runs on the signed-in plan: `210`'s ruling stands,
 * *"it exposed no incremental dollar charge, so I will not invent one."*
 *
 * Every provider home is created under the run’s temporary root and removed in `finally`;
 * personal `provider-homes/` and `:9444` are untouched. Authentication is the exception: a
 * Codex child requires `auth.json`, has no Keychain route, and this fixture uses no
 * `OPENAI_API_KEY`. `copyMachineCodexSignIn` copies the machine login into each temporary home,
 * as `smoke:codex` does, and those copies are removed with the homes.
 *
 * ## ⚑ The `ask` half is NOT here, and that is deliberate
 *
 * Under `ask` these calls publish a permission card and wait for a person, exactly as the Claude
 * adapter's do — nobody is watching a smoke run, so this parent runs `auto` for the same reason
 * `347`'s did. The card path is pinned by `codex-agent-tools.test.ts`, where a test can answer it.
 */

/** The cheap Codex model every probe in this repository uses. */
const CHEAP = 'gpt-5.6-luna'
/** ⛔ Model-unprompted and appearing nowhere else, so a match cannot be an echo of the prompt. */
const MARKER = `BROBOT_348_CHILD_${process.pid}`

const say = smokeSay()

const until = boundedUntil(say, {
  stepMs: 500,
  sampleFirst: true,
  missed: (what, ms) => `   … gave up waiting for ${what} after ${String(ms)}ms`,
})

it(
  '🔴 a real Codex child calls mcp__brobot__give_work, then mcp__brobot__message_agent',
  { timeout: 600_000 },
  async () => {
    const world = smokeWorld('codex-agent-spawns-agent')
    const { work, store } = world
    const host = smokeHost(world, {
      tag: '348',
      createRuntime: (): AgentRuntime =>
        codexOnItsSignIn(bundledCodexTransportFactory(), codexAuthHealth),
      homeEnv: 'CODEX_HOME',
      prepareHome: copyMachineCodexSignIn,
    })

    const window = new SmokeRecorder('webContents:1')
    try {
      // ── 1 · bring the identity into being, the only way anything can ────────────────────────
      // ⛔ Started and closed with no turn sent: a handshake, and no model tokens spent.
      const worker0 = await host.createSession(
        { provider: 'codex', profileId: 'worker', cwd: work, model: CHEAP },
        window,
      )
      await host.close(worker0.sessionId, window)
      // ⚑ **D-016 · the model the child runs on is a person's choice for its agent** — a give takes
      // no model. ⚑ Made through the person's own door, which checks it against the list Codex gives
      // (`model/list`: no thread, no turn).
      const chose = await host.setAgentModelAndEffort('worker', {
        provider: 'codex',
        model: CHEAP,
        effort: null,
      })
      expect(chose, 'a person chose the child’s model').toMatchObject({ ok: true })
      say(`1 · identity 'worker' exists (session ${worker0.sessionId}, closed), on ${CHEAP}`)

      // ── 2 · a parent that may give it work ──────────────────────────────────────────────────
      const parentSink = new SmokeRecorder('webContents:2')
      const parent = await host.createSession(
        { provider: 'codex', profileId: 'pm', cwd: work, model: CHEAP, approvalMode: 'auto' },
        parentSink,
      )
      say(`2 · parent ${parent.sessionId} running, pm may give worker work`)

      // ── 3 · one turn, naming the tools by intent and not by hand ────────────────────────────
      const before = new Set(host.sessionIds)
      await host.send(
        parent.sessionId,
        `You are running inside an app that gives you tools for managing other agents. ` +
          `Give the agent "worker" one piece of work, titled "348 live demonstration", whose brief ` +
          `is: wait for my next message. Then send that agent a note whose text is exactly: ` +
          `reply with ${MARKER}. Do those two things and then stop. Do not use any other tool.`,
        parentSink,
      )
      say('3 · turn sent; waiting for the parent to give a child work…')

      const appeared = await until('a child session', 300_000, () =>
        host.sessionIds.some((id) => !before.has(id)),
      )
      const child = host.sessionIds.find((id) => !before.has(id))
      say(`   child: ${child ?? 'NONE'}`)

      expect(appeared, 'the parent started a child').toBe(true)
      expect(child, 'a child session id').toBeDefined()

      // ── 4 · what the two transcripts say ────────────────────────────────────────────────────
      /** ⛔ Re-read every time, never captured once — `347`'s own defect, and its comment. */
      const parentToolCalls = (): string[] =>
        store
          .events(parent.sessionId)
          .map((one) => one.event)
          .filter(
            (one): one is Extract<TranscriptEvent, { type: 'tool_call' }> =>
              one.type === 'tool_call',
          )
          .map((one) => one.name)

      // ⛔ **The whole qualified name, and the prefix is the measurement.** Codex reaches this app's
      // tools through its MCP server, so a call is recorded as Codex's own naming applied to this
      // app's server (`mcp__brobot__give_work`, 850). A row that says only `tool` here is `327`'s
      // defect, and a bare `give_work` or another server's tool is not this app's call.
      const ours = (tool: string): string => qualify(CODEX_TOOL_NAMING, AGENT_TOOL_SERVER, tool)
      await until('give_work in the parent transcript', 120_000, () =>
        parentToolCalls().some((name) => name.includes('give_work')),
      )
      say(`4 · parent tool calls after the give: ${JSON.stringify(parentToolCalls())}`)
      expect(parentToolCalls()).toContain(ours('give_work'))

      const called = await until('message_agent in the parent transcript', 300_000, () =>
        parentToolCalls().some((name) => name.includes('message_agent')),
      )
      // ⛔ **The note's own marker, not any turn.** Since D-016 the give's brief is the child's first
      // turn, so a `user_turn` or `message_queued` is there before the note is sent (850, run 3).
      const spokeTo = await until('the note to reach the child', 120_000, () =>
        JSON.stringify(store.events(child!).map((one) => one.event)).includes(MARKER),
      )
      const childEvents = store.events(child!).map((one) => one.event)
      const childText = JSON.stringify(childEvents)
      const parentResults = store
        .events(parent.sessionId)
        .map((one) => one.event)
        .filter(
          (one): one is Extract<TranscriptEvent, { type: 'tool_result' }> =>
            one.type === 'tool_result',
        )
        .map((one) => `${one.ok ? 'ok' : 'failed'}: ${one.summary.slice(0, 200)}`)
      say(`   parent tool calls, final: ${JSON.stringify(parentToolCalls())}`)
      say(`   parent tool results: ${JSON.stringify(parentResults)}`)
      say(`   child event kinds: ${JSON.stringify(childEvents.map((one) => one.type))}`)
      say(`   child ledger carries the marker: ${childText.includes(MARKER)}`)

      expect(called, 'the parent called message_agent').toBe(true)
      expect(parentToolCalls()).toContain(ours('message_agent'))
      expect(spokeTo, 'the child was given the message').toBe(true)
      expect(childText).toContain(MARKER)

      // ── 5 · what the ledger keeps: the parent, and the piece ────────────────────────────────
      const startedBy = store.parentOf(child!)
      const pieces = store.piecesOwnedBy(child!)
      say(
        `5 · started by ${String(startedBy)}; pieces ${JSON.stringify(pieces.map((one) => one.label))}`,
      )
      expect(startedBy).toBe(parent.sessionId)
      expect(pieces).toHaveLength(1)
      expect(pieces[0]?.giver).toBe(parent.sessionId)
      expect(pieces[0]?.title).toContain('348')

      say(`✅ a Codex child gave ${child} work and spoke to it, live.`)
      say(`   evidence: ${runEvidence('348-live.txt')}`)
    } finally {
      await endSmokeWorld(host, world)
    }
  },
)
