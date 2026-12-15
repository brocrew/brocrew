import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import {
  profileBundleSpans,
  thisConversationSpans,
  type InstructionContext,
} from '../src/main/runtime/factory-text'
import { agentCallerId, toolsToldInTextFor } from '../src/main/runtime/agent-tools'
import { readSessionInstructions } from '../src/main/runtime/instructions'
import { publishProfileBundle } from '../src/main/runtime/profile-bundle'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { aSignInRecord } from './helpers/a-door'

const on = (provider: Provider, model = `fake-${provider}-a`) => ({
  provider,
  connectionId: `${provider}:sign-in`,
  model,
})

describe('one normal agent on both providers', () => {
  let world: AServiceWorld
  beforeEach(() => {
    world = aServiceWorld({ holderReminders: 'declined' })
    world.anAgent('draft-reader', 'normal', 'claude')
  })
  afterEach(async () => {
    await world.cleanUp()
    vi.restoreAllMocks()
  })

  const caller = async (host: RuntimeHost) =>
    (
      await host.createSession(
        {
          profileId: 'review-lead',
          provider: 'claude',
          connectionId: 'claude:sign-in',
          model: 'fake-claude-a',
          reasoningEffort: 'medium',
          cwd: world.folder,
          approvalMode: 'auto',
        },
        world.window,
      )
    ).sessionId

  it('keeps the saved provider and recorded conversation on an addressed give', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const first = await world.gives(host, giver, 'draft-reader', on('claude'))
    expect(first.ok).toBe(true)
    if (!first.ok) throw new Error(first.refusal.reason)
    const again = await world.gives(host, giver, 'draft-reader', { to: first.owner })
    expect(again).toMatchObject({ ok: true, owner: first.owner })
    expect(world.store.recordedOne(first.owner)?.provider).toBe('claude')
    expect(world.store.providerOf('draft-reader')).toBe('claude')
    expect(world.startedIn.filter((path) => path.endsWith('/draft-reader/codex'))).toEqual([])
  })

  it('creates and reuses separate conversations without changing the saved provider or old row', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const claude = await world.gives(host, giver, 'draft-reader', on('claude'))
    const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
    expect(claude.ok).toBe(true)
    expect(codex.ok).toBe(true)
    if (!claude.ok || !codex.ok) throw new Error('give refused')
    expect(codex.owner).not.toBe(claude.owner)
    expect(world.store.recordedOne(claude.owner)?.provider).toBe('claude')
    expect(world.store.recordedOne(codex.owner)?.provider).toBe('codex')
    expect(world.store.providerOf('draft-reader')).toBe('claude')
    expect(await world.gives(host, giver, 'draft-reader', { to: codex.owner })).toMatchObject({
      ok: true,
      owner: codex.owner,
    })
    expect(await world.gives(host, giver, 'draft-reader', { to: claude.owner })).toMatchObject({
      ok: true,
      owner: claude.owner,
    })
    expect(world.startedAs.filter((profile) => profile === 'draft-reader')).toHaveLength(2)
  })

  it('starts on another provider when the give names it, its connection and its model', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const first = await world.gives(host, giver, 'draft-reader', on('claude'))
    const named = await world.gives(host, giver, 'draft-reader', on('codex'))
    expect(named.ok).toBe(true)
    if (!first.ok || !named.ok) throw new Error('give refused')
    expect(named.owner).not.toBe(first.owner)
    expect(named.runsOn).toMatchObject({ provider: 'codex', model: 'fake-codex-a' })
    expect(world.store.recordedOne(first.owner)?.provider).toBe('claude')
    expect(world.store.providerOf('draft-reader')).toBe('claude')
    const again = await world.gives(host, giver, 'draft-reader', {
      to: named.owner,
      model: 'fake-codex-a',
    })
    expect(again).toMatchObject({ ok: true, owner: named.owner })
  })

  it('shares one identity’s standing rules with its Claude and Codex conversations', async () => {
    const rules = 'Keep fictional review findings concise.\nName the evidence for each finding.'
    const written = world.store.writeOwnInstructions(
      {
        profileSlug: 'draft-reader',
        text: rules,
        whoWroteIt: 'a-person',
        by: { who: 'a-person' },
        conversation: null,
        said: null,
        broughtBack: null,
      },
      world.clock++,
    )
    expect(written?.version).toBe(1)
    const seen: { provider: string; configured: string | null; path: string; text: string }[] = []
    const host = world.aHost({
      readInstructions: (provider, cwd, providerHome, context) => {
        const composed = profileBundleSpans(context, provider)
        const bundle = publishProfileBundle(provider, providerHome, composed.text)
        const read = readSessionInstructions({
          provider,
          cwd,
          providerHome,
          home: join(world.folder, 'fictional-home'),
          bundle,
          bundleComposed: composed,
          thisConversation: thisConversationSpans(context),
        })
        if (context.profileSlug === 'draft-reader') {
          if (read.profileFile === null || read.profileFile.refused !== null) {
            throw new Error('the fictional profile bundle was refused')
          }
          seen.push({
            provider,
            configured: context.configured ?? null,
            path: read.profileFile.path,
            text: readFileSync(read.profileFile.path, 'utf8'),
          })
        }
        return {
          instructions: read.instructions,
          systemHint: read.systemHint ?? undefined,
          ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
          memoryLoaded: null,
        }
      },
    })
    const giver = await caller(host)
    const claude = await world.gives(host, giver, 'draft-reader', on('claude'))
    const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
    expect(claude.ok && codex.ok).toBe(true)
    if (!claude.ok || !codex.ok) throw new Error('give refused')
    expect(claude.owner).not.toBe(codex.owner)
    expect(seen.map(({ provider, configured }) => ({ provider, configured }))).toEqual([
      { provider: 'claude', configured: rules },
      { provider: 'codex', configured: rules },
    ])
    for (const read of seen) {
      expect(read.path).toContain(join('provider-homes', 'draft-reader', read.provider))
      expect(read.text).toContain(rules)
    }
    expect(world.store.ownInstructionsOf('draft-reader').versions).toHaveLength(1)
    expect(world.store.providerOf('draft-reader')).toBe('claude')
  })

  it.each(['codex', 'person'] as const)(
    'shares one notes page and sealed launch versions across providers with a %s writer',
    async (writerProvider) => {
      const textOne = 'Keep observations about the fictional catalogue in one place.'
      const textTwo = 'Name the fictional catalogue revision beside each observation.'
      const rules = 'Keep fictional review findings concise.'
      world.store.writeOwnInstructions(
        {
          profileSlug: 'draft-reader',
          text: rules,
          whoWroteIt: 'a-person',
          by: { who: 'a-person' },
          conversation: null,
          said: null,
          broughtBack: null,
        },
        world.clock++,
      )
      const captures: {
        provider: 'claude' | 'codex'
        context: InstructionContext
        bundle: ReturnType<typeof profileBundleSpans>
        lead: ReturnType<typeof thisConversationSpans>
        read: ReturnType<typeof readSessionInstructions>
        profileText: string
      }[] = []
      const starts = vi.spyOn(FakeRuntime.prototype, 'start')
      const resumes = vi.spyOn(FakeRuntime.prototype, 'resume')
      const host = world.aHost({
        readInstructions: (provider, cwd, providerHome, context) => {
          const bundle = profileBundleSpans(context, provider)
          const lead = thisConversationSpans(context, toolsToldInTextFor(provider), provider)
          const published = publishProfileBundle(provider, providerHome, bundle.text)
          const read = readSessionInstructions({
            provider,
            cwd,
            providerHome,
            home: join(world.folder, 'fictional-home'),
            bundle: published,
            bundleComposed: bundle,
            thisConversation: lead,
          })
          if (context.profileSlug === 'draft-reader') {
            if (read.profileFile === null || read.profileFile.refused !== null)
              throw new Error('the fictional profile bundle was refused')
            captures.push({
              provider,
              context,
              bundle,
              lead,
              read,
              profileText: readFileSync(read.profileFile.path, 'utf8'),
            })
          }
          return {
            instructions: read.instructions,
            systemHint: read.systemHint ?? undefined,
            ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
            memoryLoaded: read.memoryLoaded,
            profileFile: read.profileFile,
            context,
          }
        },
      })
      // The person saves the one note; empty text removes it.
      const personSave = (said: { expectedVersion: number; text: string; why: string }) =>
        host.saveOwnNotes(
          'draft-reader',
          {
            ...said,
            noteId:
              world.store.currentOwnNotesOf('draft-reader')?.notes.find((one) => one.text !== null)
                ?.id ?? null,
            title: 'Notes',
            text: said.text === '' ? null : said.text,
          },
          world.window,
        )
      const saved = await personSave({
        expectedVersion: 0,
        text: textOne,
        why: 'Keep the fictional catalogue revision.',
      })
      expect(saved).not.toBeNull()
      const v1 = saved!.version
      const savedProvider = world.store.providerOf('draft-reader')
      const giver = await caller(host)
      const claude = await world.gives(host, giver, 'draft-reader', on('claude'))
      const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
      expect(claude.ok && codex.ok).toBe(true)
      if (!claude.ok || !codex.ok) throw new Error('give refused')
      const owners = { claude: claude.owner, codex: codex.owner }
      expect(owners.claude).not.toBe(owners.codex)
      const bindings = world.db
        .prepare(
          'SELECT id, agent_identity_id AS identity FROM provider_session WHERE id IN (?, ?)',
        )
        .all(owners.claude, owners.codex) as { id: string; identity: string | null }[]
      expect(bindings).toHaveLength(2)
      expect(bindings[0]!.identity).not.toBeNull()
      expect(new Set(bindings.map(({ identity }) => identity)).size).toBe(1)
      const launches = (owner: string) =>
        world.ledger(owner).flatMap((event) => (event.type === 'launched' ? [event] : []))
      const settle = async (owner: string, through: number) => {
        const answered = new Set<string>()
        await vi.waitFor(async () => {
          const events = world.ledger(owner)
          const from = events.map((event) => event.type === 'user_turn').lastIndexOf(true)
          for (const event of events.slice(from + 1)) {
            if (event.type === 'permission_request' && !answered.has(event.id)) {
              answered.add(event.id)
              await host.respondPermission(owner, event.id, { outcome: 'allow' }, world.window)
            }
          }
          expect(world.ledger(owner).filter((event) => event.type === 'turn')).toHaveLength(through)
        })
      }
      for (const owner of Object.values(owners)) await settle(owner, 1)
      const originals = [...captures]
      expect(originals.map(({ provider }) => provider)).toEqual(['claude', 'codex'])
      const checkLaunch = async (provider: 'claude' | 'codex', version: number, text: string) => {
        const owner = owners[provider]
        const capture = captures.filter((read) => read.provider === provider).at(-1)!
        expect(capture.context.ownNotes).toMatchObject({ version, text })
        expect(launches(owner).at(-1)!.given).toMatchObject({ ownNotesVersion: version })
        expect(await host.whatThisAgentWasGiven(owner)).toMatchObject({ ownNotesVersion: version })
        expect(world.store.recordedOne(owner)?.provider).toBe(provider)
        const sent = provider === 'claude' ? capture.read.systemHint : capture.read.firstTurnLead
        if (text !== '') expect(sent).toContain('> ' + text)
        if (provider === 'claude') {
          expect(capture.lead.spans.some((span) => span.heading === 'Your own notes')).toBe(false)
          if (text !== '') {
            expect(sent!.indexOf(rules)).toBeLessThan(sent!.indexOf('## Your own notes'))
            expect(sent!.match(/^## Your own notes$/gm)).toHaveLength(1)
          } else expect(sent).not.toContain('## Your own notes')
        } else {
          expect(capture.lead.spans[0]?.heading).toBe('Your own notes')
          expect(capture.profileText).not.toContain('## Your own notes')
          expect(capture.profileText).not.toContain(textOne)
          expect(capture.profileText).not.toContain(textTwo)
          expect(sent!.match(/^## Your own notes$/gm)).toHaveLength(1)
          if (text === '') expect(sent).toContain('Your own notes are empty.')
        }
      }
      for (const provider of ['claude', 'codex'] as const) await checkLaunch(provider, v1, textOne)
      const claudeStart = starts.mock.calls
        .map(([options]) => options)
        .find((options) => options.providerHome.endsWith(join('draft-reader', 'claude')))
      expect(claudeStart?.systemHint).toContain('> ' + textOne)
      for (const provider of ['claude', 'codex'] as const) {
        const sent = world.ledger(owners[provider]).find((event) => event.type === 'user_turn')
        if (provider === 'codex') {
          expect(sent?.type === 'user_turn' ? sent.sent : '').toContain('> ' + textOne)
        }
      }
      const writer = owners[writerProvider === 'person' ? 'claude' : writerProvider]
      const update = {
        expectedVersion: v1,
        text: textTwo,
        why: 'Record the next fictional revision.',
      }
      // An agent sets one note by title; the person saves it by its id.
      const note = (text: string) => ({ title: 'Notes', note: text })
      let v2: number
      if (writerProvider === 'person') {
        const written = await personSave(update)
        expect(written).not.toBeNull()
        v2 = written!.version
      } else {
        const written = await host.writeOwnNotes(
          writer,
          { ...update, ...note(textTwo) },
          { ownerId: agentCallerId(writer) },
        )
        expect(written.ok).toBe(true)
        if (!written.ok) throw new Error('notes write refused')
        v2 = written.result.version
        expect(written.result.previousVersion).toBe(v1)
      }
      expect(v2).toBeGreaterThan(v1)
      for (const owner of Object.values(owners))
        expect(
          await host.readOwnNotes(owner, undefined, { ownerId: agentCallerId(owner) }),
        ).toMatchObject({
          ok: true,
          result: { profile: 'draft-reader', version: v2, text: textTwo },
        })
      for (const capture of originals)
        expect(capture.context.ownNotes).toMatchObject({ version: v1, text: textOne })
      expect(claudeStart?.systemHint).toContain('> ' + textOne)
      expect(claudeStart?.systemHint).not.toContain(textTwo)
      for (const provider of ['claude', 'codex'] as const) {
        const owner = owners[provider]
        // A give starts unwatched; use the real person takeover before a window closes it.
        host.claimSession(owner, world.window)
        await host.close(owner, world.window)
        await host.resumeSession(owner, world.window)
        expect(launches(owner).at(-1)?.given?.ownNotesVersion).toBe(v1)
        const resumed = resumes.mock.calls
          .map(([, options]) => options)
          .filter((options) => options.providerHome.endsWith(join('draft-reader', provider)))
          .at(-1)
        if (provider === 'claude') expect(resumed?.systemHint).toBe(claudeStart?.systemHint)
        else expect(resumed?.systemHint).toBeUndefined()
        await host.send(owner, 'Continue with the current catalogue revision.', world.window)
        await settle(owner, 2)
        const sent = world
          .ledger(owner)
          .filter((event) => event.type === 'user_turn')
          .at(-1)
        expect(sent?.sent).toContain(textTwo)
        expect(sent?.sent).toContain('Your own note “Notes” (changed at')
      }
      const clear = {
        expectedVersion: v2,
        text: '',
        why: 'Clear the fictional notes.',
      }
      let v3: number
      if (writerProvider === 'person') {
        const cleared = await personSave(clear)
        expect(cleared).not.toBeNull()
        v3 = cleared!.version
      } else {
        // Claiming the window does not revoke this live owner's own-notes write authority.
        const cleared = await host.writeOwnNotes(
          writer,
          { ...clear, ...note('') },
          { ownerId: agentCallerId(writer) },
        )
        expect(cleared.ok).toBe(true)
        if (!cleared.ok) throw new Error('notes clear refused')
        v3 = cleared.result.version
      }
      expect(v3).toBeGreaterThan(v2)
      for (const provider of ['claude', 'codex'] as const) {
        await host.close(owners[provider], world.window)
        await host.resumeSession(owners[provider], world.window)
        expect(launches(owners[provider]).at(-1)?.given?.ownNotesVersion).toBe(v1)
        await host.send(owners[provider], 'Continue with the empty notes page.', world.window)
        await settle(owners[provider], 3)
        const clearedOptions = resumes.mock.calls
          .map(([, options]) => options)
          .filter((options) => options.providerHome.endsWith(join('draft-reader', provider)))
          .at(-1)
        if (provider === 'claude') expect(clearedOptions?.systemHint).toBe(claudeStart?.systemHint)
        const turn = world
          .ledger(owners[provider])
          .filter((event) => event.type === 'user_turn')
          .at(-1)
        expect(turn?.sent).toContain('This note was removed.')
        expect(launches(owners[provider]).map((launch) => launch.given?.ownNotesVersion)).toEqual([
          v1,
          v1,
          v1,
        ])
      }
      for (const capture of originals)
        expect(capture.context.ownNotes).toMatchObject({ version: v1, text: textOne })
      expect(
        host.agentOwnNotes('draft-reader')?.history.map(({ change }) => change.version),
      ).toEqual([v3, v2, v1])
      expect(world.store.providerOf('draft-reader')).toBe(savedProvider)
    },
  )

  it('uses the saved provider when the named model is shared, and honors an explicit provider', async () => {
    vi.spyOn(FakeRuntime.prototype, 'listModels').mockResolvedValue([
      { id: 'shared-fictional', label: 'Shared fictional', isDefault: true },
    ])
    const host = world.aHost()
    const giver = await caller(host)
    const implicit = await world.gives(host, giver, 'draft-reader', {
      connectionId: 'claude:sign-in',
      model: 'shared-fictional',
    })
    const explicit = await world.gives(host, giver, 'draft-reader', on('codex', 'shared-fictional'))
    expect(implicit).toMatchObject({ ok: true, runsOn: { provider: 'claude' } })
    expect(explicit).toMatchObject({ ok: true, runsOn: { provider: 'codex' } })
  })

  it('checks a named model against an existing conversation when a legacy identity has two providers and no saved default', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    expect((await world.gives(host, giver, 'draft-reader', on('claude'))).ok).toBe(true)
    const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
    if (!codex.ok) throw new Error('give refused')
    expect(await host.setAgentProvider('draft-reader', null)).toMatchObject({ provider: null })
    await host.closeAll()
    vi.spyOn(FakeRuntime.prototype, 'listModels').mockResolvedValue([
      { id: 'shared-fictional', label: 'Shared fictional', isDefault: true },
    ])
    const next = world.aHost()
    await next.reopenForAPerson(giver, world.window, null)
    expect(
      await world.gives(next, giver, 'draft-reader', {
        to: codex.owner,
        model: 'shared-fictional',
      }),
    ).toMatchObject({ ok: true, owner: codex.owner, runsOn: { model: 'shared-fictional' } })
  })

  it('a person can start the other provider with a model while old conversations and the saved provider stay put', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const original = await world.gives(host, giver, 'draft-reader', on('claude'))
    if (!original.ok) throw new Error('give refused')
    const other = await host.createSession(
      {
        provider: 'codex',
        profileId: 'draft-reader',
        connectionId: 'codex:sign-in',
        model: 'fake-codex-a',
        cwd: world.folder,
        approvalMode: 'ask',
      },
      world.window,
    )
    expect(world.store.recordedOne(other.sessionId)?.provider).toBe('codex')
    expect(world.store.recordedOne(original.owner)?.provider).toBe('claude')
    expect(world.store.providerOf('draft-reader')).toBe('claude')
  })

  it('passes an unlisted model to the explicitly requested provider', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const given = await world.gives(host, giver, 'draft-reader', on('codex', 'fake-claude-a'))
    expect(given).toMatchObject({ ok: true })
    if (!given.ok) throw new Error('give refused')
    expect(world.store.recordedOne(given.owner)?.provider).toBe('codex')
    expect(world.store.findLive(given.owner)?.model).toBe('fake-claude-a')
  })

  it('keeps three concurrent new conversations separate across providers', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    let release!: () => void
    world.startsWait = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = [
      world.gives(host, giver, 'draft-reader', on('claude')),
      world.gives(host, giver, 'draft-reader', on('codex')),
      world.gives(host, giver, 'draft-reader', on('codex')),
    ]
    try {
      await vi.waitFor(() =>
        expect(world.startedAs.filter((p) => p === 'draft-reader')).toHaveLength(3),
      )
    } finally {
      release()
    }
    const [claude, codex, repeated] = await Promise.all(pending)
    expect(claude?.ok && codex?.ok && repeated?.ok).toBe(true)
    if (!claude?.ok || !codex?.ok || !repeated?.ok) throw new Error('give refused')
    expect(new Set([claude.owner, codex.owner, repeated.owner]).size).toBe(3)
    expect(world.store.recordedOne(claude.owner)?.provider).toBe('claude')
    expect(world.store.recordedOne(codex.owner)?.provider).toBe('codex')
    expect(world.store.recordedOne(repeated.owner)?.provider).toBe('codex')
  })

  it('keeps a service on its single provider and permanently refuses a conflicting choice with its model list', async () => {
    world.anAgent('room-booker', 'service', 'claude')
    const host = world.aHost()
    const giver = await caller(host)
    const first = await world.gives(host, giver, 'room-booker', on('claude'))
    const same = await world.gives(host, giver, 'room-booker', { provider: 'claude' })
    expect(first.ok && same.ok).toBe(true)
    if (!first.ok || !same.ok) throw new Error('give refused')
    expect(same.owner).toBe(first.owner)
    const before = world.conversationsRecorded()
    const refused = await world.gives(host, giver, 'room-booker', { provider: 'codex' })
    expect(refused).toMatchObject({
      ok: false,
      refusal: {
        rail: 'service-provider-is-fixed',
        permanence: 'permanent',
        retryable: false,
        detail: { provider: 'claude', choices: ['fake-claude-a', 'fake-claude-b'] },
      },
    })
    expect(world.conversationsRecorded()).toBe(before)
  })

  it('keeps both addressed conversations when another is added later and the host restarts', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const claude = await world.gives(host, giver, 'draft-reader', on('claude'))
    const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
    expect(claude.ok && codex.ok).toBe(true)
    if (!claude.ok || !codex.ok) throw new Error('give refused')
    expect(await world.gives(host, giver, 'draft-reader', on('codex'))).toMatchObject({
      ok: true,
    })
    expect(await world.gives(host, giver, 'draft-reader', { to: claude.owner })).toMatchObject({
      ok: true,
      owner: claude.owner,
    })
    await host.closeAll()
    const next = world.aHost()
    await next.reopenForAPerson(giver, world.window, null)
    expect(await world.gives(next, giver, 'draft-reader', { to: codex.owner })).toMatchObject({
      ok: true,
      owner: codex.owner,
    })
    expect(await world.gives(next, giver, 'draft-reader', { to: claude.owner })).toMatchObject({
      ok: true,
      owner: claude.owner,
    })
  })

  it('reaches an existing conversation while another provider is starting a new one', async () => {
    const host = world.aHost()
    const giver = await caller(host)
    const claude = await world.gives(host, giver, 'draft-reader', on('claude'))
    const codex = await world.gives(host, giver, 'draft-reader', on('codex'))
    expect(claude.ok && codex.ok).toBe(true)
    if (!claude.ok || !codex.ok) throw new Error('setup refused')
    let release = () => {}
    world.startsWait = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = world.gives(host, giver, 'draft-reader', on('claude'))
    void pending.catch(() => {})
    let ordinary: PromiseSettledResult<Awaited<ReturnType<typeof world.gives>>> | undefined
    const delivery = world.gives(host, giver, 'draft-reader', { to: codex.owner }).then(
      (value) => {
        ordinary = { status: 'fulfilled', value }
      },
      (reason) => {
        ordinary = { status: 'rejected', reason }
      },
    )
    try {
      await vi.waitFor(() => expect(ordinary).toBeDefined())
      expect(ordinary).toMatchObject({
        status: 'fulfilled',
        value: { ok: true, owner: codex.owner },
      })
      expect(world.store.recordedOne(claude.owner)?.provider).toBe('claude')
      expect(world.store.recordedOne(codex.owner)?.provider).toBe('codex')
      expect(world.store.providerOf('draft-reader')).toBe('claude')
    } finally {
      release()
      world.startsWait = null
      await Promise.allSettled([pending, delivery])
    }
    expect(await pending).toMatchObject({ ok: true })
  })

  it('refuses another service provider before its first birth', async () => {
    world.anAgent('room-booker', 'service', 'claude')
    const host = world.aHost()
    const giver = await caller(host)
    const before = world.conversationsRecorded()
    const refused = await world.gives(host, giver, 'room-booker', {
      ...on('codex'),
      connectionId: 'claude:sign-in',
    })
    expect(refused).toMatchObject({
      ok: false,
      refusal: {
        rail: 'service-provider-is-fixed',
        permanence: 'permanent',
        detail: { provider: 'claude', choices: ['fake-claude-a', 'fake-claude-b'] },
      },
    })
    expect(world.conversationsRecorded()).toBe(before)
    expect(world.startedAs).toEqual(['review-lead'])
  })

  it.each(['warm', 'cold', 'slow', 'slow with only a model named'] as const)(
    'lists the first choices for a service with no provider when the model list is %s',
    async (catalogue) => {
      world.anAgent('room-booker', 'service', 'claude')
      expect(world.store.setAgentProvider('room-booker', null)).toBe(true)
      const host = world.aHost()
      const giver = await caller(host)
      vi.spyOn(host.connectionReads(), 'list').mockReturnValue(
        (['claude', 'codex'] as const).map((provider) => ({
          ...aSignInRecord(provider),
          kind: 'subscription',
          status: { state: 'usable', expiresAt: null },
        })),
      )
      await host.modelList('claude', undefined, 'claude:sign-in')
      if (catalogue === 'warm') await host.modelList('codex', undefined, 'codex:sign-in')
      const before = world.conversationsRecorded()
      expect(world.listedOn.filter((provider) => provider === 'codex')).toHaveLength(
        catalogue === 'warm' ? 1 : 0,
      )
      const namedModel = catalogue === 'slow with only a model named'
      const slow = namedModel || catalogue === 'slow'
      const give = () =>
        world.gives(host, giver, 'room-booker', namedModel ? { model: 'fake-codex-a' } : {})
      let answered: Awaited<ReturnType<typeof give>> | undefined
      if (slow) {
        let release = () => {}
        world.listsWait = new Promise<void>((resolve) => {
          release = resolve
        })
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
          const pending = give().then((reply) => {
            answered = reply
          })
          await vi.advanceTimersByTimeAsync(60_000)
          expect(answered, 'the refusal must settle while the list is still pending').toBeDefined()
          await pending
        } finally {
          release()
          world.listsWait = null
          vi.useRealTimers()
        }
      } else {
        answered = await give()
      }
      expect(answered).toMatchObject({
        ok: false,
        refusal: {
          rail: 'name-the-connection-and-model',
          detail: { missing: namedModel ? ['connectionId'] : ['connectionId', 'model'] },
          reason: expect.stringContaining('codex:sign-in'),
        },
      })
      expect(answered?.ok === false && answered.refusal.reason).toContain('fake-claude-a')
      expect(answered?.ok === false && answered.refusal.reason).toContain(
        slow ? 'could not be read in time' : 'fake-codex-a',
      )
      expect(world.listedOn.filter((provider) => provider === 'codex')).toHaveLength(1)
      expect(world.conversationsRecorded()).toBe(before)
      expect(world.store.piecesGivenBy(giver)).toEqual([])
      expect(world.store.providerOf('room-booker')).toBeNull()
      expect(world.startedAs).toEqual(['review-lead'])
    },
  )

  it('refuses a first service give when its named provider disagrees with the connection', async () => {
    world.anAgent('room-booker', 'service', 'claude')
    const host = world.aHost()
    const giver = await caller(host)
    const refused = await world.gives(host, giver, 'room-booker', {
      ...on('codex'),
      provider: 'claude',
    })
    expect(refused).toMatchObject({
      ok: false,
      refusal: {
        rail: 'malformed-request',
        reason: expect.stringContaining(
          'This connection belongs to Codex; the request named Claude.',
        ),
      },
    })
    expect(world.startedAs).toEqual(['review-lead'])
  })
})
