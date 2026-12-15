import { aToolWatchingWorld } from './lib/tool-watching-world'
import { describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { SPAWN_RAILS, permanenceOf, retryableOf } from '../src/main/runtime/spawn-rails'

/**
 * 🔴 **486 · the doors our own verbs do not need** (HO-031 §2.4 and §2.5).
 *
 * ## ⛔ §2.4 · a project manager had to ask a human for permission to answer its own parent
 *
 * ⚑ **BroBot's own session report, §2.9**: *"The PM then needed human approval for `ls`, for
 * `Write`, and even for `mcp__brobot__reply_to_parent` — it had to ask permission to answer me."*
 *
 * > ⛔ **"The brobot tools are gated by RAILS. Permissions are for acts that reach outside this
 * > app."** ⚠️ *"Double-gating them means every task needs a human click to close, which breaks the
 * > loop the tools exist to make."* ⚑ *"The rails already answer* may you *for each of these verbs,
 * > and they answer it better than a permission card can."*
 *
 * 🔴 **Since 15 Dec 2026 no verb of ours asks a person first**, on either provider. The person
 * decided "none of BroCrew's tools ask": the rails are each verb's whole gate.
 */

describe('486 · the doors our own verbs do not need', () => {
  const world = aToolWatchingWorld({
    prefix: '486',
    clockStart: Date.UTC(2031, 0, 1),
    aPersonIsBehindIt: false,
    makeRuntime: (provider, { issued }) => new FakeRuntime(provider, { sessions: issued }),
    resources: true,
  })
  const { bringIdentityIntoBeing, toolsOf } = world

  const anAgentRunning = (profileId: string) => world.anAgentRunning(profileId, 'work')

  describe('§2 · a malformed call is told its shape', () => {
    it('🔴 create_agent · a provider that is not a provider is refused as malformed, naming the field', async () => {
      const worker = await anAgentRunning('worker')
      const shaped = await toolsOf(worker).call('create_agent', {
        profile_slug: 'helper',
        provider: 'DEV-75297',
      })
      expect(shaped['rail']).toBe('malformed-request')
      expect(JSON.stringify(shaped['detail'])).toContain('provider')
    })

    it('⛔ message_agent · a call with no target and no text is refused as malformed', async () => {
      const worker = await anAgentRunning('worker')
      expect((await toolsOf(worker).call('message_agent', { kind: 'follow-up' }))['rail']).toBe(
        'malformed-request',
      )
    })
  })

  describe('§3 · creating an agent', () => {
    it('🔴 the tool tells a taken name from a free one', async () => {
      await bringIdentityIntoBeing('taken')
      const worker = await anAgentRunning('worker')
      const tools = toolsOf(worker)
      expect((await tools.call('create_agent', { profile_slug: 'taken' }))['rail']).toBe(
        'agent-name-taken',
      )
      expect(
        (await tools.call('create_agent', { profile_slug: 'nobody-has-this-name' }))['outcome'],
      ).toBe('ok')
      expect(world.store.agentIdentityOf('nobody-has-this-name')?.createdBy).toEqual({
        by: 'an-agent',
        agent: 'worker',
      })
    })

    it('🔴 …and the HOST door tells them apart too, writing nothing for a taken name', async () => {
      await bringIdentityIntoBeing('taken')
      const worker = await anAgentRunning('worker')
      const by = { ownerId: agentCallerId(worker) }
      const said = (slug: string) => ({
        slug,
        displayName: null,
        provider: null,
      })
      const before = world.store.agentIdentities().length
      expect(await world.host.createAgentFor(worker, said('taken'), by, null)).toMatchObject({
        ok: false,
        rail: 'agent-name-taken',
      })
      expect(world.store.agentIdentities()).toHaveLength(before)
      expect(
        (await world.host.createAgentFor(worker, said('nobody-has-this-name'), by, null)).ok,
      ).toBe(true)
    })
  })

  describe('§4 · the permanence that describes the wall it came from', () => {
    it('⛔ the piece rail is `permanent`, and the rail a person can clear is not', () => {
      // 🔴 **The paired negative, and it is what makes this a repricing rather than a sweep.**
      // `not-your-parent` is not a column on anybody's sheet — who may command a conversation is
      // `mayCommand`'s, which no switch, capability or card changes — so no person-facing control
      // clears it, and it keeps the word this dispatch took off its neighbours.
      // ⚑ `726` · R92 removed `cwd-outside-parent`, the folder rail this line used to pin, and D-016
      // removed `not-your-project`, the placement rail that pinned it after; the parent rail one row
      // over carries the same argument.
      // ⚑ **D-016** — `not-your-parent` went with `spawn_agent`; the give's own parent rail is the
      // PIECE it is given under, and which pieces a caller holds is on nobody's sheet either.
      expect(permanenceOf('no-piece-you-hold-by-that-name')).toBe('permanent')
      // 🔴 **`499` · this line read `spawn-must-prompt` → `permanent`, and BOTH halves moved.**
      // ⛔ `366` priced it `permanent` because *"there is no switch, capability, card or setting
      // anywhere in this app that makes a spawned `auto` legal"* — and HO-036 is that switch: the
      // parent's own approvals button makes the identical call succeed, so it reads
      // `until-a-person-changes-it`.
      expect(permanenceOf('folder-unusable')).toBe('until-a-person-changes-it')
      expect(retryableOf('folder-unusable')).toBe(false)
      const words = new Set(SPAWN_RAILS.map((rail) => permanenceOf(rail)))
      expect([...words].sort()).toEqual(['permanent', 'until-a-person-changes-it'])
    })
  })
})
