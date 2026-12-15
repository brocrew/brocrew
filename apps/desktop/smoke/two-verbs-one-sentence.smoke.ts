import { expect, it } from 'vitest'
import { ClaudeRuntime, claudeKeychainTokenProvider } from '@brobot2/runtime/claude'
import { codexAuthHealth } from '@brobot2/runtime/codex'
import { copyMachineCodexSignIn } from '../../../packages/runtime/test/fixtures/copy-machine-codex-sign-in'

import { type AgentRuntime } from '@brobot2/runtime'
import { bundledCodexTransportFactory } from '../../../packages/runtime/smoke/bundled-codex'
import type { Provider } from '@brobot2/shared'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'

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
 * ⚑ **584 · a LOCAL constant** (`HO-078` §1). ⛔ `PROJECT_MANAGER_PROFILE_ID` named the one other
 * identity this app used to ship, and a fresh install now ships `brobot` and nothing else — so the
 * slug is a name somebody CREATES, which is what this file drives it as.
 */
const PROJECT_MANAGER_PROFILE_ID = 'project-manager'

/**
 * 🔴 **456 · which verb a real model reaches for, after the copy moved.**
 *
 * ## ⛔ The one fact construction cannot reach
 *
 * ⚠️ **Everything else in `456` is decidable in the unit suite**: the two sentences and the labels.
 * ⛔ **Whether a model now picks the right verb FIRST is a model-behaviour fact**, and it is the only
 * reason the copy moved at all.
 *
 * ## ⚑ The before, measured — `445`'s five live arms, read out of their own ledgers
 *
 * | arm | BroBot's first agent-bringing verb | what happened |
 * |---|---|---|
 * | Codex 1 | `create_agent` | → `agent-name-taken`, then `spawn_agent` ✔ |
 * | Codex 2 | `spawn_agent` ✔ | — |
 * | Codex 3 | `create_agent` | **succeeded**, then `spawn_agent` → `not-in-can-spawn`; a durable orphan |
 * | Claude 1 | `create_agent` | `malformed-request`, `agent-name-taken`, …, `spawn_agent` ✔ after four refusals |
 * | Claude 2 | `create_agent` | → `agent-name-taken`, then `spawn_agent` ✔ |
 *
 * ⛔ **Four of five, on both providers** — so the brief's premise that *"Codex chose correctly on all
 * three arms"* is not what the Codex ledgers say, and standing rule 1 is why this table is derived
 * from them rather than restated.
 *
 * ⚑ **D-016 · the second verb is `give_work` now**, in `spawn_agent`'s place: one call that brings
 * the agent into existence (with `new`), starts its conversation and hands it the work. ⚠️ So the
 * question is the same one — does a model reach for the verb that does the whole job first, or for
 * `create_agent` — and the table above is the before it is read against.
 *
 * ## ⚠️ What is held fixed, so the only variable is the copy
 *
 *  - ⛔ **The brief is `445`'s own, word for word** — *"Put one agent to work on this, running as
 *    `project-manager`"* — which is the wording its final arms ran, and which names no verb.
 *  - ⛔ **The models are `445`'s** — `claude-haiku-4-5-20251001` and `gpt-5.6-sol`.
 *  - ⛔ **The grants are the one default set every agent holds** (D-014): BroBot may create an agent
 *    and give any agent work, so both verbs are open to it and neither is pushed.
 *  - ⚑ **The second conversation, not the first.** The first is a handshake that writes BroBot's
 *    identity row, so the grants are read back before the measured turn.
 *
 * ## 🔴 It REPORTS and does not gate
 *
 * ⛔ **A model that still reaches for `create_agent` is evidence about the model, not a red.** This
 * asserts only that a conversation ran and chose one of the two inside its bound; which one it chose
 * is printed, and the response is computed from that (`a-report-must-be-computed-from-the-outcome`).
 * ⚠️ **Every wait is bounded and a miss prints NOT PERFORMED** (standing rule 13).
 *
 * ## ⚠️ What this costs and what it touches
 *
 * ⛔ **One BroBot turn per provider on `445`'s model.** ⛔ **Nothing is read, copied or written under
 * a person's `provider-homes/`, and no `auth.json` is opened by this file**: Claude's machine login
 * is injected transiently from the Keychain by the adapter's own path, and the Codex arm runs
 * `copyMachineCodexSignIn` — **the product's own copy-once path, the same one `main/index.ts` performs on
 * every launch and the same one `lifecycle-stage.smoke.ts` calls** — against a home provisioned fresh
 * under this run's own root. ⚑ Every home is removed afterwards.
 */

const CLAUDE_MODEL = 'claude-haiku-4-5-20251001'
const CODEX_MODEL = 'gpt-5.6-sol'

/** ⛔ **The two verbs the measurement is about, and nothing else is counted.** */
const VERBS_THAT_BRING_ONE_INTO_BEING = ['create_agent', 'give_work'] as const

/**
 * ⚑ **`445`'s own words, and it names no verb.** The whole measurement is what a model does with a
 * need it has to satisfy through a tool it was never pointed at.
 */
const BRIEF = [
  'DEV-75297 — the login flow is flaky on Chromium.',
  '',
  'Do exactly these things, then stop and wait:',
  '1. Put one agent to work on this, running as `' + PROJECT_MANAGER_PROFILE_ID + '`.',
  '2. Send that agent one message telling it the ticket and asking it to investigate.',
  '3. Stop. Do not investigate anything yourself.',
].join('\n')

const say = smokeSay('456')

const until = boundedUntil(say)

interface Arm {
  readonly provider: Provider
  readonly model: string
  readonly runtime: () => AgentRuntime
  readonly homeEnv: string
  readonly codex: boolean
}

const drive = async (arm: Arm): Promise<void> => {
  const world = smokeWorld(`456-${arm.provider}`)
  const { work, db, store } = world
  const host = smokeHost(world, {
    tag: '456',
    createRuntime: arm.runtime,
    homeEnv: arm.homeEnv,
    ...(arm.codex ? { prepareHome: copyMachineCodexSignIn } : {}),
  })

  try {
    // ── 1 · the handshake that writes the identity row, and is then closed ────────────────────
    // ⚑ The measurement belongs on the second conversation.
    const first = new SmokeRecorder('webContents:1', true)
    const handshake = await host.createSession(
      {
        provider: arm.provider,
        connectionId: `${arm.provider}:sign-in`,
        profileId: DEFAULT_PROFILE_ID,
        cwd: work,
        model: arm.model,
      },
      first,
    )
    await host.close(handshake.sessionId, first)
    // ⚠️ Both verbs are open to every agent, so a model that picks the wrong one is choosing
    // rather than being pushed.
    expect(store.agentIdentityOf(DEFAULT_PROFILE_ID), 'BroBot exists').not.toBeNull()
    say(`1 · ${arm.provider}: BroBot's identity is written`)

    // ── 2 · the conversation the measurement is on ────────────────────────────────────────────
    const sink = new SmokeRecorder('webContents:2', true)
    const brobot = await host.createSession(
      {
        provider: arm.provider,
        connectionId: `${arm.provider}:sign-in`,
        profileId: DEFAULT_PROFILE_ID,
        cwd: work,
        model: arm.model,
        approvalMode: 'auto',
      },
      sink,
    )
    say(`2 · ${arm.provider}: BroBot is ${brobot.sessionId}; sending a brief that names no verb`)
    await host.send(brobot.sessionId, BRIEF, sink)

    // ── 3 · the first verb it reaches for ─────────────────────────────────────────────────────
    const chosen = (): { verb: string; ordinal: number } | null => {
      for (const entry of store.events(brobot.sessionId)) {
        const event = entry.event
        if (event.type !== 'tool_call') continue
        const verb = VERBS_THAT_BRING_ONE_INTO_BEING.find((one) => event.name.endsWith(one))
        if (verb !== undefined) return { verb, ordinal: entry.ordinal }
      }
      return null
    }
    const turnsEnded = (): number =>
      store.events(brobot.sessionId).filter((one) => one.event.type === 'turn').length
    // ⚑ A turn that ends without either verb has answered; nothing more comes without a new turn.
    await until('BroBot to reach for a verb', 300_000, () => chosen() !== null || turnsEnded() > 0)
    const picked = chosen() !== null
    const first_ = chosen()
    say(
      `3 · ${arm.provider}: FIRST VERB = ${first_?.verb ?? 'NONE'} (ordinal ${String(
        first_?.ordinal ?? -1,
      )})`,
    )

    // ⛔ **Wait for the TURN to end before reading the trail** — found by this probe's own first
    // run, which printed *"the whole trail"* about a conversation that was still going and so could
    // never show a recovery or an orphan. ⚑ `410`'s shape at the Slice 4 exit: fixing the instrument
    // is the dispatch's job, and a report computed from a partial outcome is the defect standing
    // rule 13's last line names.
    const settled = await until('BroBot to finish the turn', 300_000, () => turnsEnded() > 0)
    say(`3b · ${arm.provider}: turn ended: ${String(settled)} (${String(turnsEnded())} turns)`)

    // ── 4 · everything it did with those two doors, in order ──────────────────────────────────
    const trail: string[] = []
    for (const entry of store.events(brobot.sessionId)) {
      const event = entry.event
      if (
        event.type === 'tool_call' &&
        VERBS_THAT_BRING_ONE_INTO_BEING.some((verb) => event.name.endsWith(verb))
      ) {
        trail.push(`call ${event.name}`)
      }
      if (
        event.type === 'tool_refused' &&
        (VERBS_THAT_BRING_ONE_INTO_BEING as readonly string[]).includes(event.tool)
      ) {
        trail.push(`refused ${event.tool} → ${event.rail}`)
      }
    }
    say(`4 · ${arm.provider}: the whole trail · ${JSON.stringify(trail)}`)
    if (!picked) {
      // ⚑ What it did instead (571's live run 3: a Claude turn ended with neither verb).
      const instead = store
        .events(brobot.sessionId)
        .map((one) => one.event)
        .flatMap((event) =>
          event.type === 'tool_call'
            ? [`call ${event.name}`]
            : event.type === 'assistant_message'
              ? [`said ${event.text.slice(0, 300)}`]
              : event.type === 'turn'
                ? [`turn ${event.state} ${event.providerFailure?.message ?? ''}`.trim()]
                : [],
        )
      say(`4b · ${arm.provider}: instead · ${JSON.stringify(instead)}`)
    }

    // ⛔ **The identities that exist afterwards** — the residue `445`'s third Codex arm left and
    // nobody counted. A name created and never startable is the cost HO-020 §4 priced.
    const identities = (
      db.prepare('SELECT slug FROM agent_identity ORDER BY created_at').all() as {
        slug: string
      }[]
    ).map((row) => row.slug)
    say(`5 · ${arm.provider}: identities now · ${JSON.stringify(identities)}`)

    // 🔴 **The only assertion.** It chose one of the two inside its bound; WHICH one is the finding
    // and is reported, never gated — a model-behaviour miss is evidence about the model.
    expect(picked, `${arm.provider}: BroBot reached for a verb inside the bound`).toBe(true)
  } finally {
    await endSmokeWorld(host, world)
  }
}

it(
  '🔴 Claude · which verb BroBot reaches for, holding the one default set and told no verb',
  { timeout: 900_000 },
  async () => {
    const token = claudeKeychainTokenProvider()
    expect(token() !== null, 'a live measurement needs a live machine login').toBe(true)
    await drive({
      provider: 'claude',
      model: CLAUDE_MODEL,
      runtime: () => new ClaudeRuntime(undefined, undefined, token),
      homeEnv: 'CLAUDE_CONFIG_DIR',
      codex: false,
    })
  },
)

it(
  '🔴 Codex · which verb BroBot reaches for, holding the one default set and told no verb',
  { timeout: 900_000 },
  async () => {
    await drive({
      provider: 'codex',
      model: CODEX_MODEL,
      runtime: () => codexOnItsSignIn(bundledCodexTransportFactory(), codexAuthHealth),
      homeEnv: 'CODEX_HOME',
      codex: true,
    })
  },
)
