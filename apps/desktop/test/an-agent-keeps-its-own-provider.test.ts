import { newConversationGive } from './lib/give-fixture'
import { expectRecordedCannotRun, expectTaskKept } from './lib/recorded-send'
import type { SessionInstructions } from '../src/shared/instruction-contracts'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthUnavailableError, type AgentToolset, type StartOptions } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import { NoCodexSignInOnThisComputerError, codexAuthStateFrom } from '@brobot2/runtime/codex'
import { copyMachineCodexSignIn } from '../../../packages/runtime/test/fixtures/copy-machine-codex-sign-in'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, type RuntimeEventSink } from './helpers/test-host'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { DEFAULT_PROFILE_ID, type RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'
import { aSignInRecord } from './helpers/a-door'
import { callOn } from './helpers/call-tool'

/**
 * An agent keeps its default: a give can select another conversation's provider. One
 * nobody saved a provider for takes it from its own conversations that started; one whose
 * conversations ran on both is a person's to choose; and one nothing has run takes it at its first
 * start, and keeps it.
 *
 * Real host, real SQLite ledger, real migrations. The providers are doubles that record which
 * provider each start ran on; every Codex sign-in file here is a fake one in a scratch folder.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

const NOTHING_INJECTED: SessionInstructions = {
  injected: [],
  agentMemory: [],
  provider: [],
  refused: [],
  note: '',
  recallsReported: false,
  writesReported: true,
  composed: null,
}

class Sink implements RuntimeEventSink {
  readonly aPersonIsBehindIt = true
  readonly messages: RuntimeEventMessage[] = []
  alive = true
  constructor(readonly ownerId: string) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(): void {}
}

class WatchingRuntime extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly handed: AgentToolset[],
    private readonly started: Provider[],
    sessions: FakeProviderSessions,
  ) {
    super(provider, { sessions })
  }
  override async start(options: StartOptions): ReturnType<FakeRuntime['start']> {
    const handle = await super.start(options)
    this.started.push(this.provider)
    if (options.agentTools) this.handed.push(options.agentTools)
    return handle
  }
}

describe('through the host: a give never changes an agent’s provider', () => {
  let userData: string
  let work: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let sessions: FakeProviderSessions
  let handed: AgentToolset[]
  let started: Provider[]
  let counter: number
  let window: Sink
  let clock: number
  let homeFails: (provider: Provider, profileId: string) => Error | null
  let prepared: string[]
  const tick = (): number => clock++

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-its-provider-'))
    work = mkdtempSync(join(tmpdir(), 'brobot2-its-provider-work-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 5_000_000
    store = createSessionStore(db, tick)
    counter = 0
    handed = []
    started = []
    homeFails = () => null
    prepared = []
    sessions = new FakeProviderSessions()
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new WatchingRuntime(provider, handed, started, sessions),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const failed = homeFails(provider, profileId ?? DEFAULT_PROFILE_ID)
        if (failed !== null) throw failed
        prepared.push(`${profileId ?? DEFAULT_PROFILE_ID}/${provider}`)
        const home = join(userData, 'provider-homes', 'default', profileId ?? 'default', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_${String(++counter)}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
      readInstructions: () => ({
        instructions: NOTHING_INJECTED,
        systemHint: undefined,
        memoryLoaded: null,
      }),
    })
    window = new Sink('webContents:1')
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  })

  const on = (provider: Provider, model = `fake-${provider}-a`) => ({
    connectionId: `${provider}:sign-in`,
    model,
  })

  const personOpens = async (profileId: string, provider: Provider): Promise<string> => {
    const { sessionId } = await host.createSession(
      {
        provider,
        profileId,
        cwd: work,
        approvalMode: 'ask',
        ...on(provider),
        reasoningEffort: 'medium',
      },
      window,
    )
    return sessionId
  }

  /** A giver on this provider, and the toolset its launch was handed. */
  const aGiverOn = async (provider: Provider): Promise<AgentToolset> => {
    await personOpens(DEFAULT_PROFILE_ID, provider)
    const tools = handed.at(-1)
    if (tools === undefined) throw new Error('no launch was handed a toolset')
    return tools
  }

  const give = (
    tools: AgentToolset,
    profile: string,
    over: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> =>
    callOn(tools, 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile,
      title: 'The work',
      brief: 'the work',
      ...('to' in over ? {} : { to: 'new', conversation_title: 'The work' }),
      ...over,
    })

  const providerOfSession = (sessionId: string): unknown =>
    (
      db.prepare('SELECT provider FROM provider_session WHERE id = ?').get(sessionId) as
        { provider: string } | undefined
    )?.provider

  const conversationsOf = (slug: string): number =>
    (
      db
        .prepare(
          `SELECT count(*) AS n FROM provider_session s JOIN agent_identity i
             ON s.agent_identity_id = i.id WHERE i.slug = ?`,
        )
        .get(slug) as { n: number }
    ).n

  const piecesGiven = (): number =>
    (
      db.prepare('SELECT count(*) AS n FROM work WHERE parent_id IS NOT NULL').get() as {
        n: number
      }
    ).n

  /**
   * An agent whose conversations started on these providers, as a database from before an agent
   * kept its provider holds it: nothing saved for it.
   */
  const anAgentThatRanOn = async (slug: string, providers: readonly Provider[]): Promise<void> => {
    await host.createAgent({ slug, displayName: null, provider: null })
    for (const provider of providers) {
      await host.close(await personOpens(slug, provider), window)
      db.prepare('UPDATE agent_identity SET provider = NULL WHERE slug = ?').run(slug)
    }
  }

  const runsOnInTheRoster = (slug: string): unknown =>
    host.agentIdentities().use.find((one) => one.slug === slug)?.runsOn

  describe('an agent nobody saved a provider for takes it from its own conversations', () => {
    it('a Codex giver starts a Claude-only agent on Claude, and nothing of Codex is started for it', async () => {
      await anAgentThatRanOn('ana', ['claude', 'claude'])
      expect(store.providerOf('ana')).toBeNull()
      expect(runsOnInTheRoster('ana')).toEqual({ provider: 'claude', from: 'its-conversations' })
      const giver = await aGiverOn('codex')
      started.length = 0

      const given = await give(giver, 'ana', on('claude'))

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(given['started']).toBe(true)
      expect(providerOfSession(String(given['agent']))).toBe('claude')
      expect(started).toEqual(['claude'])
      // ⚑ …and it is saved at that start, so no later giver can move it.
      expect(store.providerOf('ana')).toBe('claude')
    })

    it('a Claude giver starts a Codex-only agent on Codex', async () => {
      await anAgentThatRanOn('ida', ['codex'])
      const giver = await aGiverOn('claude')
      started.length = 0

      const given = await give(giver, 'ida', on('codex'))

      expect(providerOfSession(String(given['agent']))).toBe('codex')
      expect(started).toEqual(['codex'])
      expect(store.providerOf('ida')).toBe('codex')
    })

    it('a conversation that never started does not count, so a failed start cannot move it', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      const never = await personOpens('ana', 'codex')
      await host.close(never, window)
      db.prepare('UPDATE provider_session SET external_ref = NULL WHERE id = ?').run(never)
      db.prepare("UPDATE agent_identity SET provider = NULL WHERE slug = 'ana'").run()
      expect(runsOnInTheRoster('ana')).toEqual({ provider: 'claude', from: 'its-conversations' })

      const given = await give(await aGiverOn('codex'), 'ana', on('claude'))

      expect(providerOfSession(String(given['agent']))).toBe('claude')
    })

    it('a provider saved for it wins over its conversations', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      await host.setAgentProvider('ana', 'codex')

      const given = await give(await aGiverOn('claude'), 'ana', on('codex'))

      expect(providerOfSession(String(given['agent']))).toBe('codex')
    })

    it('list_profiles says the provider it runs on, from its conversations', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      const listed = await callOn(await aGiverOn('codex'), 'list_profiles', {})
      const ana = (listed['profiles'] as { profile: string; provider: unknown }[]).find(
        (one) => one.profile === 'ana',
      )
      expect(ana?.provider).toBe('claude')
    })
  })

  describe('a give naming a model preserves the saved provider and existing conversations', () => {
    it('a model of another provider starts its conversation while the recorded and saved providers stay put', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      const giver = await aGiverOn('codex')
      const before = { conversations: conversationsOf('ana'), pieces: piecesGiven() }

      const old = store.conversationsOf('ana').map((one) => one.conversation)
      const given = await give(giver, 'ana', { ...on('codex'), provider: 'codex' })

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('codex')
      expect(given['runs_on']).toMatchObject({ model: 'fake-codex-a' })
      for (const conversation of old) expect(providerOfSession(conversation)).toBe('claude')
      expect({ conversations: conversationsOf('ana'), pieces: piecesGiven() }).toEqual({
        conversations: before.conversations + 1,
        pieces: before.pieces + 1,
      })
      expect(store.providerOf('ana')).toBe('claude')
    })

    it('a model of its own provider is taken, from a giver on the other one', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      const given = await give(await aGiverOn('codex'), 'ana', on('claude', 'fake-claude-b'))

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('claude')
      expect(given['runs_on']).toMatchObject({ model: 'fake-claude-b' })
    })
  })

  describe('give_work names each list as this app last read it', () => {
    const described = (tools: AgentToolset, tool: string, field: string): string => {
      const input = tools.tools.find((one) => one.name === tool)?.input as
        Record<string, { readonly description?: string }> | undefined
      return input?.[field]?.description ?? ''
    }

    it('keeps discovery hints and passes an unlisted model to the provider', async () => {
      await host.modelList('claude')
      await host.modelList('codex')
      await anAgentThatRanOn('ana', ['claude'])
      const before = await aGiverOn('codex')
      expect(described(before, 'give_work', 'model')).toContain(
        ' Models to choose from, as last read — Claude: fake-claude-a, fake-claude-b · Codex: fake-codex-a, fake-codex-b.',
      )
      expect(described(before, 'give_work', 'effort')).toContain(
        ' Efforts each model offers, as last read — Claude: low, medium, high for fake-claude-a; none for fake-claude-b · Codex: low, medium, high for fake-codex-a; none for fake-codex-b.',
      )

      const given = await give(before, 'ana', on('claude', 'claude-made-up'))
      expect(given['outcome']).toBe('ok')
      expect(store.findLive(String(given['agent']))?.model).toBe('claude-made-up')

      await host.addHandAddedModel('claude', 'claude-by-hand')
      const after = await aGiverOn('codex')

      expect(described(after, 'give_work', 'model')).toContain(
        ' Claude: fake-claude-a, fake-claude-b, claude-by-hand · Codex: fake-codex-a, fake-codex-b.',
      )
      expect(described(after, 'give_work', 'effort')).toContain(
        ' Claude: low, medium, high for fake-claude-a, claude-by-hand; none for fake-claude-b · Codex:',
      )
      // ⚑ A launch keeps the words it was handed.
      expect(described(before, 'give_work', 'model')).not.toContain('claude-by-hand')
      const listed = await give(after, 'ana', on('claude', 'claude-by-hand'))
      expect(listed['outcome']).toBe('ok')
      expect(store.findLive(String(listed['agent']))?.model).toBe('claude-by-hand')
    })

    it('an unknown field is refused with the fields give_work takes', async () => {
      const refused = await give(await aGiverOn('codex'), 'ana', { priority: 'high' })

      expect(refused['rail']).toBe('malformed-request')
      expect(refused['detail']).toMatchObject({
        problems: [
          '(request): unknown fields "priority" — it takes only profile, title, brief, definition_of_done, folder, to, conversation_title, under, provider, connectionId, resources, inputs, model, effort',
        ],
      })
    })
  })

  describe('an agent whose conversations ran on both has no inferred provider', () => {
    it('refuses an unnamed start with the choices and writes nothing', async () => {
      await anAgentThatRanOn('ana', ['claude', 'claude', 'codex'])
      expect(runsOnInTheRoster('ana')).toEqual({
        provider: null,
        from: 'its-conversations-differ',
        startedOn: { claude: 2, codex: 1 },
      })
      const giver = await aGiverOn('codex')
      await host.modelList('claude')
      host.theGiveIsAsWritten = true
      const connections = vi.spyOn(host['deps'].door.connections, 'list').mockReturnValue([
        {
          ...aSignInRecord('claude'),
          kind: 'subscription',
          status: { state: 'usable', expiresAt: null },
        },
      ])
      const before = { conversations: conversationsOf('ana'), pieces: piecesGiven() }

      const refused = await give(giver, 'ana')
      connections.mockRestore()

      expect(refused).toMatchObject({
        outcome: 'refused',
        rail: 'name-the-connection-and-model',
        detail: { missing: ['connectionId', 'model'] },
      })
      expect(refused['reason']).toContain('claude:sign-in')
      expect(refused['reason']).toContain('fake-claude-a')
      expect({ conversations: conversationsOf('ana'), pieces: piecesGiven() }).toEqual(before)
      expect(store.providerOf('ana')).toBeNull()
    })

    it('a create asking for that name is told the name exists, not to choose a provider', async () => {
      await anAgentThatRanOn('ana', ['claude', 'codex'])
      const refused = await callOn(await aGiverOn('codex'), 'create_agent', { profile_slug: 'ana' })
      expect(refused['rail']).toBe('agent-name-taken')
    })

    it('starts on the named connection and model while the roster has no inferred provider', async () => {
      await anAgentThatRanOn('ana', ['claude', 'codex'])
      const giver = await aGiverOn('codex')
      expect(store.providerOf('ana')).toBeNull()

      const given = await give(giver, 'ana', on('claude'))

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('claude')
      expect(store.connectionOf(String(given['agent']))).toBe('claude:sign-in')
      expect(given['runs_on']).toMatchObject({ model: 'fake-claude-a' })
    })
  })

  describe('an agent nothing has run takes its provider at its first start, and keeps it', () => {
    it('uses the first giver’s provider when the named model is unlisted, and saves it for later gives', async () => {
      await host.createAgent({ slug: 'eve', displayName: null, provider: null })
      expect(runsOnInTheRoster('eve')).toEqual({ provider: null, from: 'nothing-yet' })

      const first = await give(await aGiverOn('codex'), 'eve', on('codex', 'no-such-model'))
      expect(providerOfSession(String(first['agent']))).toBe('codex')
      expect(store.providerOf('eve')).toBe('codex')

      // ⚑ Another giver has no conversation with eve yet, so its give starts one: on eve's.
      const second = await give(await aGiverOn('claude'), 'eve', on('codex'))
      expect(second['started']).toBe(true)
      expect(providerOfSession(String(second['agent']))).toBe('codex')
    })

    it('an explicit choice on another provider prepares only that provider for the target', async () => {
      await host.createAgent({ slug: 'eve', displayName: null, provider: null })
      mkdirSync(join(userData, 'provider-homes', 'default', 'eve'), { recursive: true })

      const given = await give(await aGiverOn('codex'), 'eve', {
        ...on('claude'),
        provider: 'claude',
      })

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('claude')
      expect(store.providerOf('eve')).toBe('claude')
      expect(prepared).not.toContain('eve/codex')
    })

    it('uses the giver’s provider when neither list holds the named model', async () => {
      await host.createAgent({ slug: 'eve', displayName: null, provider: null })

      const given = await give(await aGiverOn('codex'), 'eve', on('codex', 'no-such-model'))
      expect(given['outcome']).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('codex')
      expect(store.findLive(String(given['agent']))?.model).toBe('no-such-model')
    })

    it('a new agent with no provider yet keeps the provider its first give starts on', async () => {
      await host.createAgent({ slug: 'fresh', displayName: null, provider: null })
      expect(store.providerOf('fresh')).toBeNull()
      const given = await give(await aGiverOn('claude'), 'fresh', on('claude'))
      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(store.providerOf('fresh')).toBe('claude')
    })

    it('create_agent keeps the provider it names, else its creator’s', async () => {
      const creator = await aGiverOn('codex')
      await callOn(creator, 'create_agent', { profile_slug: 'named', provider: 'claude' })
      await callOn(creator, 'create_agent', { profile_slug: 'plain' })

      expect(store.providerOf('named')).toBe('claude')
      expect(store.providerOf('plain')).toBe('codex')
    })
  })

  describe('only a give’s start saves it, and a failed save never stops the start', () => {
    it('a person’s own launch on another provider runs there and saves nothing', async () => {
      await host.createAgent({ slug: 'eve', displayName: null, provider: null })
      const launched = await personOpens('eve', 'codex')
      expect(providerOfSession(launched)).toBe('codex')
      expect(store.providerOf('eve')).toBeNull()
    })

    it('a save the store refuses is said, and the start goes on', async () => {
      await host.createAgent({ slug: 'eve', displayName: null, provider: null })
      const giver = await aGiverOn('claude')
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(store, 'saveProviderIfNoneIsSaved').mockImplementation(() => {
        throw new Error('database or disk is full')
      })

      const given = await give(giver, 'eve', on('claude'))

      expect(given['outcome'], JSON.stringify(given)).toBe('ok')
      expect(providerOfSession(String(given['agent']))).toBe('claude')
      expect(warned.mock.calls.some((args) => String(args[0]).includes('could not keep eve'))).toBe(
        true,
      )
    })

    it('a saved value this app cannot read is no provider, and a give’s start replaces it', async () => {
      await anAgentThatRanOn('ana', ['claude'])
      db.prepare("UPDATE agent_identity SET provider = 'gemini' WHERE slug = 'ana'").run()
      expect(runsOnInTheRoster('ana')).toEqual({ provider: 'claude', from: 'its-conversations' })

      await give(await aGiverOn('codex'), 'ana', on('claude'))

      expect(store.providerOf('ana')).toBe('claude')
    })
  })

  describe('saving it never writes over a person', () => {
    it('a provider is saved only where none is', async () => {
      await host.createAgent({ slug: 'ana', displayName: null, provider: null })

      expect(store.saveProviderIfNoneIsSaved('ana', 'claude')).toBe(true)
      expect(store.providerOf('ana')).toBe('claude')

      expect(store.saveProviderIfNoneIsSaved('ana', 'codex')).toBe(false)
      expect(store.providerOf('ana')).toBe('claude')
      expect(store.saveProviderIfNoneIsSaved('nobody', 'codex')).toBe(false)
    })
  })

  describe('a stale copy of a Codex sign-in says what failed and what fixes it', () => {
    it('keeps the task when an unchanged copy of the Codex sign-in cannot be used', async () => {
      // ⚑ A fake sign-in, copied once into a scratch profile home, as a profile's first launch does.
      const source = join(userData, 'machine-codex', 'auth.json')
      const home = join(userData, 'scratch-profile-home')
      mkdirSync(dirname(source), { recursive: true })
      mkdirSync(home, { recursive: true })
      const signIn = (refresh: string): string =>
        JSON.stringify({
          auth_mode: 'chatgpt',
          tokens: { account_id: 'acct-fake', access_token: 'fake', refresh_token: refresh },
        })
      writeFileSync(source, signIn('fake-one'))
      await copyMachineCodexSignIn(home, source)
      // ⚑ The machine's sign-in renews: the copy keeps the old one, which the provider has
      // since retired.
      writeFileSync(source, signIn('fake-two'))
      await copyMachineCodexSignIn(home, source)
      // ⚑ By a digest of its bytes: a failure prints two digests, never what a file holds.
      const digestOf = (bytes: string | Buffer): string =>
        createHash('sha256').update(bytes).digest('hex').slice(0, 16)
      expect(digestOf(readFileSync(join(home, 'auth.json')))).toBe(digestOf(signIn('fake-one')))

      // ⚑ What Codex answers for such a copy: a sign-in, and no account it can use.
      const stale = codexAuthStateFrom({ authMethod: 'chatgpt' }, { account: null })
      if (stale.state !== 'stale') throw new Error(`a stale copy read as ${stale.state}`)
      homeFails = (provider, profileId) =>
        provider === 'codex' && profileId === 'reader'
          ? new AuthUnavailableError('codex', stale.reason)
          : null
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await anAgentThatRanOn('reader', [])
      await host.setAgentProvider('reader', 'codex')

      const failed = await give(await aGiverOn('codex'), 'reader', on('codex'))

      const kept = expectRecordedCannotRun(
        failed,
        'task',
        'its Codex sign-in could not be used',
        true,
      )
      expectTaskKept(store, kept)
      expect(store.recordedOne(kept.recipient.id)).toMatchObject({
        profileId: 'reader',
        provider: 'codex',
        providerSessionId: null,
      })
      expect(JSON.stringify(failed)).not.toContain(home)
    })

    it('🔴 a first start with no Codex sign-in to copy says that, and what a person can do', async () => {
      // ⚑ What a first start throws where the workspace keeps no Codex sign-in.
      const failure = new NoCodexSignInOnThisComputerError(
        'this workspace has no Codex sign-in yet',
      )
      homeFails = (provider, profileId) =>
        provider === 'codex' && profileId === 'reader' ? failure : null
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await anAgentThatRanOn('reader', [])
      await host.setAgentProvider('reader', 'codex')

      const giver = await aGiverOn('codex')
      const tool = giver.tools.find((one) => one.name === 'give_work')
      if (tool === undefined) throw new Error('give_work is missing')
      const answered = await tool.call(newConversationGive('reader', 'First work', 'Check it.'))
      const failed = answered.structured as Record<string, unknown>
      const kept = expectRecordedCannotRun(
        failed,
        'task',
        'This conversation did not start: there is no Codex sign-in for that agent to start on.',
        true,
      )
      expectTaskKept(store, kept)
      expect(answered.text).toContain(
        'but it could not start: there is no Codex sign-in for that agent to start on.',
      )
      expect(answered.text).toContain('The work is kept.')
      expect(answered.text).toContain('Ask the person to fix it, with request_action.')
      expect(answered.text).not.toContain('Not sent:')
      expect(answered.text).not.toContain('auth.json')
      expect(answered.text).not.toContain(userData)
    })
  })
})
