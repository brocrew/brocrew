import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AgentToolset, AuthState, StartOptions } from '@brobot2/runtime'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ProviderAuthOps } from '../src/main/connections/auth-operations'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { assistantKeptIn, assistantTextIn } from '../src/main/update-settings'
import { agentName } from '../src/shared/runtime-ipc'
import { aSignInRecord } from './helpers/a-door'
import { CapturingRuntime, RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const world = hostsOverAScratchDatabase('brobot2-comes-with-', {
  synthetic: true,
  idsAcrossHosts: true,
})
const TEXT = 'You are the person’s own assistant.'
/** As every workspace has them, whether anything is set up on them or not. */
const BUILT_IN = (['claude', 'codex'] as const).flatMap((provider): ProviderConnection[] => [
  aSignInRecord(provider),
  {
    ...aSignInRecord(provider),
    id: `${provider}:api-key`,
    name: 'API key',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
  },
])

const SIGNED_IN: AuthState = { state: 'usable', login: 'account', expiresAt: null }
const NOT_SIGNED_IN: AuthState = { state: 'absent', reason: 'Not signed in.' }
const SERVER_AWAY: AuthState = {
  state: 'unknown',
  reason: 'It can’t be reached.',
  server: 'cannot-connect',
}

class Starts extends CapturingRuntime {
  readonly options: StartOptions[] = []
  override start(options: StartOptions) {
    this.options.push(options)
    return super.start(options)
  }
}

/**
 * A host on this test's workspace, where only `signedIn` can run anything. The sign-in of one that
 * is `held` is on this computer, whatever a check of it says.
 */
function aHost({
  signedIn = ['claude', 'codex'] as readonly Provider[],
  held = signedIn,
  added = NOT_SIGNED_IN,
  notChecked = [],
  keyOn = [],
  text = () => TEXT,
  records = BUILT_IN,
}: {
  signedIn?: readonly Provider[]
  held?: readonly Provider[]
  /** How the sign-in a person added stands. */
  added?: AuthState
  notChecked?: readonly Provider[]
  keyOn?: readonly Provider[]
  text?: () => string
  records?: readonly ProviderConnection[]
} = {}) {
  const runtimes = { claude: new Starts('claude'), codex: new Starts('codex') }
  const host = world.host({
    createRuntime: (provider) => runtimes[provider as keyof typeof runtimes],
    askWindow: async () => ({ done: true, says: 'It is open.' }),
    assistant: assistantKeptIn(world.dir),
    assistantText: text,
    records,
    apiKeys: {
      status: (provider: Provider, connection = `${provider}:api-key`) => {
        const set = keyOn.includes(provider) && connection === `${provider}:api-key`
        return { provider, set, inUse: set, setAt: set ? 1 : null }
      },
    },
    providerAuth: {
      credentialHome: (provider: Provider) => join(world.dir, provider),
      check: async (
        provider: Provider,
        _profile: string,
        _signal: AbortSignal,
        connection?: ProviderConnection,
      ) =>
        connection?.id === 'second'
          ? added
          : signedIn.includes(provider)
            ? SIGNED_IN
            : notChecked.includes(provider)
              ? { state: 'unknown', reason: 'The check took too long.' }
              : NOT_SIGNED_IN,
    } as unknown as ProviderAuthOps,
  })
  vi.spyOn(host['deps'].door.connections, 'list').mockImplementation((provider) =>
    held
      .filter((one) => one === provider)
      .map((one) => ({
        ...aSignInRecord(one),
        kind: `${one}-subscription`,
        status: { state: 'unknown', reason: 'Not checked yet.' },
      })),
  )
  return { host, runtimes }
}

const window = () => new RecordingSink('webContents:1')
/** One more of Claude, which a person added. */
function aSecondSignIn(): ProviderConnection {
  const second = { ...aSignInRecord('claude'), id: 'second', name: 'Second' }
  world.db
    .prepare(
      'INSERT INTO provider_connection(id, provider, name, auth_method, credential_source) VALUES(?,?,?,?,?)',
    )
    .run(second.id, 'claude', second.name, second.authMethod, second.credentialSource)
  return second
}
/** A person's last new conversation ran on this connection of Claude. */
async function lastStartedOn(host: RuntimeHost, connectionId: string): Promise<void> {
  await executeRuntimeCommand(host, window(), {
    kind: 'createSession',
    provider: 'claude',
    connectionId,
    profileId: 'brobot',
    approvalMode: 'ask',
    cwd: world.dir,
    model: 'fake-claude-a',
  })
  const usual = async () => (await host.providerLaunchChoices('claude')).defaultConnectionId
  await expect.poll(usual).toBe(connectionId)
  await expect.poll(() => host['agentBookAndModels'].usualProvider()).toBe('claude')
}
async function started(host: RuntimeHost): Promise<string> {
  const stands = await host.startAssistant()
  if (!('on' in stands) || stands.conversation === null) throw new Error('There is no assistant')
  return stands.conversation
}
const agentOf = (conversation: string) => world.store.recordedOne(conversation)!.profileId!
const rulesOf = (slug: string) => world.store.ownInstructionsOf(slug).versions[0]?.text
const names = (tools: AgentToolset | undefined) => tools?.tools.map(({ name }) => name) ?? []
const byThePerson = (slug: string, text: string, stands = 0) =>
  world.store.writeOwnInstructions(
    {
      profileSlug: slug,
      text,
      whoWroteIt: 'a-person',
      by: { who: 'a-person' },
      conversation: null,
      said: null,
      broughtBack: null,
      expectedVersion: stands,
    },
    1,
  )

it('is made at the first press, once and without a question, and answers', async () => {
  const { host, runtimes } = aHost()
  expect(host.assistantStands()).toEqual({ on: true, conversation: null })
  expect(await host.agentIdentities()).not.toHaveProperty('assistant')
  expect(world.store.agentIdentities()).toEqual([])

  const [first, second] = await Promise.all([started(host), started(host)])
  expect(second).toBe(first)
  expect(await started(host)).toBe(first)
  expect(host.assistantStands()).toEqual({ on: true, conversation: first })
  expect(runtimes.claude.options, 'nothing runs yet').toEqual([])

  const agents = world.store.agentIdentities()
  expect(agents.map(({ slug }) => agentName(slug, agents))).toEqual(['Assistant'])
  const agent = agentOf(first)
  expect(rulesOf(agent)).toBe(TEXT)
  expect(world.store.instructionUnread(agent).unread).toBe(false)
  expect((await host.agentIdentities()).assistant).toEqual({ conversation: first, agent })

  const sink = window()
  await host.reopenForAPerson(first, sink, null)
  expect(runtimes.claude.options).toMatchObject([{ model: 'sonnet', reasoningEffort: 'low' }])
  expect(names(runtimes.claude.options[0]!.agentTools)).toContain('write_for_person')
  await host.send(first, 'Who is working?', sink)
  await expect.poll(() => sink.types()).toContain('assistant_message')
})

it('starts what a person said to it before it ever ran', async () => {
  const { host } = aHost()
  const conversation = await started(host)
  const sink = window()
  expect(await host.startAndSend(conversation, 'Who is working?', sink)).toHaveProperty('sent')
  await expect.poll(() => sink.types()).toContain('assistant_message')
})

it('runs on what a new conversation would start with where Claude is not signed in', async () => {
  const { host } = aHost({ signedIn: ['codex'] })
  const conversation = await started(host)
  const { provider } = world.store.recordedOne(conversation)!
  const { model } = world.store.findLive(conversation)!
  const { startsOn } = (await host.providerLaunchChoices('codex')).list
  expect({ provider, model }).toEqual({ provider: 'codex', model: startsOn!.model })
})

it('runs on this computer’s own sign-in, wherever a person last started a conversation', async () => {
  const { host } = aHost({ records: [...BUILT_IN, aSecondSignIn()] })
  await lastStartedOn(host, 'second')

  const conversation = await started(host)
  expect(world.store.connectionOf(conversation)).toBe('claude:sign-in')
  expect(world.store.whatItRunsOn(conversation)).toMatchObject({
    model: 'sonnet',
    reasoningEffort: 'low',
  })
})

it('runs on Claude where its sign-in is here, without waiting for a check of it', async () => {
  const { host } = aHost({ signedIn: ['codex'], held: ['claude', 'codex'] })
  const checked = vi.spyOn(host, 'checkProviderAuth')
  const conversation = await started(host)
  expect(world.store.connectionOf(conversation)).toBe('claude:sign-in')
  expect(world.store.whatItRunsOn(conversation)).toMatchObject({ model: 'sonnet' })
  expect(checked).not.toHaveBeenCalled()
})

it.each([
  ['a sign-in that is ready', { signedIn: ['codex'] }, 'codex:sign-in'],
  ['a sign-in that has not answered', { notChecked: ['codex'] }, 'codex:sign-in'],
  ['nothing else, so on the key', {}, 'claude:api-key'],
] as const)('runs on a key last: %s', async (_what, standing, connection) => {
  const { host } = aHost({ signedIn: [], keyOn: ['claude'], ...standing })
  expect(world.store.connectionOf(await started(host))).toBe(connection)
})

it.each([
  ['claude:api-key', 'NOT_SIGNED_IN', ['codex'], 'codex:sign-in'],
  ['claude:api-key', 'SIGNED_IN', [], 'second'],
  ['second', 'SERVER_AWAY', ['codex'], 'codex:sign-in'],
  ['claude:sign-in', 'SERVER_AWAY', ['codex'], 'codex:sign-in'],
] as const)(
  'after a conversation on %s, with the added one %s and signed in to %j, runs on %s',
  async (last, added, signedIn, connection) => {
    const records = [...BUILT_IN, aSecondSignIn()]
    const stands = { SIGNED_IN, NOT_SIGNED_IN, SERVER_AWAY }[added]
    const { host } = aHost({ signedIn, held: [], added: stands, keyOn: ['claude'], records })
    await lastStartedOn(host, last)
    expect(world.store.connectionOf(await started(host))).toBe(connection)
  },
)

it('leaves no agent behind when its text cannot be read or kept', async () => {
  const failing = [
    () => {
      throw new Error('It cannot be read.')
    },
    () => 'x'.repeat(20_001),
  ]
  let text: () => string = failing[0]!
  const { host } = aHost({ text: () => text() })
  for (text of failing) {
    await expect(host.startAssistant()).rejects.toThrow()
    expect(world.store.agentIdentities()).toEqual([])
  }
  text = () => TEXT
  expect(agentOf(await started(host))).toBe('assistant')
})

it('is not made where nothing is signed in, and is at the next press once something is', async () => {
  const nothing = aHost({ signedIn: [] }).host
  expect(await nothing.startAssistant()).toEqual({ noProvider: true })
  expect(world.store.agentIdentities()).toEqual([])
  await nothing.closeAll()
  expect(await started(aHost().host)).toEqual(expect.any(String))
})

it('goes when it is switched off, and is the same one when it is switched on again', async () => {
  const { host } = aHost()
  const conversation = await started(host)
  const apart = (await host.agentIdentities()).assistant
  expect(host.switchAssistant(false)).toEqual({ on: false, conversation: null })
  expect(await host.startAssistant()).toEqual({ on: false, conversation: null })
  expect((await host.agentIdentities()).assistant, 'still in none of the lists').toEqual(apart)
  await host.closeAll()

  const { host: later } = aHost()
  expect(later.assistantStands()).toEqual({ on: false, conversation: null })
  expect(later.switchAssistant(true)).toEqual({ on: true, conversation })
  expect(world.store.agentIdentities()).toHaveLength(1)
})

it('takes newer rules of the app, and leaves those a person wrote', async () => {
  let text = TEXT
  const { host } = aHost({ text: () => text })
  const agent = agentOf(await started(host))
  text = 'You are the person’s own assistant, and brief.'
  await host.assistantAsTheWindowOpens()
  expect(rulesOf(agent)).toBe(text)
  await host.assistantAsTheWindowOpens()
  expect(world.store.ownInstructionsOf(agent).versions).toHaveLength(2)

  byThePerson(agent, 'Call me captain.', 2)
  await host.assistantAsTheWindowOpens()
  expect(rulesOf(agent)).toBe('Call me captain.')
  byThePerson(agent, '', 3)
  await host.assistantAsTheWindowOpens()
  expect(rulesOf(agent)).toBe(text)

  const { conversation } = host.assistantStands()
  text = 'x'.repeat(20_001)
  expect(await host.assistantAsTheWindowOpens()).toEqual({ on: true, conversation })
  expect(rulesOf(agent), 'too long to be kept').not.toBe(text)
})

/** A conversation with an agent a person made, as the person does it in the window. */
async function byHand(host: RuntimeHost, profileId: string): Promise<string> {
  const { sessionId } = await host.createSession(
    { provider: 'claude', profileId, cwd: world.dir, model: 'fake-claude-a' },
    window(),
  )
  return sessionId
}

it.each(['helper', 'assistant'])(
  'is the %s a person had prepared and chosen in an older build',
  async (helper) => {
    const { host } = aHost()
    await host.createAgent({ slug: helper, provider: null }, window())
    await host.setAgentDisplayName(helper, 'Zelda')
    byThePerson(helper, 'You help me.')
    const conversation = await byHand(host, helper)
    // As 0.2.102 keeps the choice.
    writeFileSync(join(world.dir, 'assistant.json'), JSON.stringify({ sessionId: conversation }))

    expect(await host.assistantAsTheWindowOpens()).toEqual({ on: true, conversation })
    expect(await started(host)).toBe(conversation)
    const agents = world.store.agentIdentities()
    expect(agents.map(({ slug }) => agentName(slug, agents))).toEqual(['Zelda'])
    expect(rulesOf(helper)).toBe('You help me.')
    expect((await host.agentIdentities()).assistant).toEqual({ conversation, agent: helper })
    host.switchAssistant(false)
    expect(host.switchAssistant(true)).toEqual({ on: true, conversation })
  },
)

it('gives no rules to an agent that never had any, though this is its only conversation', async () => {
  const { host } = aHost()
  const conversation = await byHand(host, 'helper')
  writeFileSync(join(world.dir, 'assistant.json'), JSON.stringify({ sessionId: conversation }))
  expect(await host.assistantAsTheWindowOpens()).toEqual({ on: true, conversation })
  expect(world.store.ownInstructionsOf('helper').versions).toEqual([])
  await byHand(host, 'helper')
  await host.assistantAsTheWindowOpens()
  expect(world.store.ownInstructionsOf('helper').versions).toEqual([])
  expect((await host.agentIdentities()).assistant).toEqual({ conversation })
})

it('has the newest rules too when it is switched on again after an update', async () => {
  let text = TEXT
  const { host } = aHost({ text: () => text })
  const agent = agentOf(await started(host))
  host.switchAssistant(false)
  text = 'You are the person’s own assistant, and brief.'
  await host.assistantAsTheWindowOpens()
  expect(host.switchAssistant(true).on).toBe(true)
  expect(rulesOf(agent)).toBe(text)
})

it('leaves an agent with other conversations in the lists, and its rules alone', async () => {
  const { host } = aHost()
  const conversation = await byHand(host, 'helper')
  await byHand(host, 'helper')
  writeFileSync(join(world.dir, 'assistant.json'), JSON.stringify({ sessionId: conversation }))
  expect(await host.assistantAsTheWindowOpens()).toEqual({ on: true, conversation })
  expect((await host.agentIdentities()).assistant).toEqual({ conversation })
  expect(rulesOf('helper')).toBeUndefined()
})

it('leaves an agent of its own role whole that was prepared and never chosen', async () => {
  const { host } = aHost()
  const maker = await byHand(host, 'maker')
  await host.createAgentFor(
    maker,
    { slug: 'assistant', provider: null },
    { ownerId: agentCallerId(maker) },
    'You were prepared.',
  )
  const theirs = await byHand(host, 'assistant')
  const prepared = () => world.store.agentIdentityOf('assistant')
  const was = prepared()

  const conversation = await started(host)
  expect(agentOf(conversation)).toBe('assistant-2')
  const agents = world.store.agentIdentities()
  expect(agentName('assistant-2', agents)).toBe('Assistant')
  expect((await host.agentIdentities()).assistant).toEqual({ conversation, agent: 'assistant-2' })
  expect(prepared()).toEqual(was)
  expect(rulesOf('assistant')).toBe('You were prepared.')
  expect(agentOf(theirs)).toBe('assistant')
})

it('is made again by the same agent once its conversation is deleted', async () => {
  const { host } = aHost()
  await host.createAgent({ slug: 'assistant', provider: null }, window())
  const first = await started(host)
  const agent = agentOf(first)
  expect(agent, 'not under a name somebody has').toBe('assistant-2')
  expect(await host.deleteConversation(first, ['records'], window())).toMatchObject({ done: true })
  expect(host.assistantStands()).toEqual({ on: true, conversation: null })
  const second = await started(host)
  expect(second).not.toBe(first)
  expect(agentOf(second)).toBe(agent)
})

it.each([
  ['nothing', null, { on: true, conversation: null }],
  ['one chosen in an older build', { sessionId: 'a' }, { on: true, conversation: 'a' }],
  ['one taken back in an older build', { sessionId: null }, { on: false, conversation: null }],
])('reads %s', (_what, file, stands) => {
  if (file !== null) writeFileSync(join(world.dir, 'assistant.json'), JSON.stringify(file))
  expect(assistantKeptIn(world.dir).read()).toEqual(stands)
})

it('keeps what an older build reads as its own choice, on and off', () => {
  const kept = assistantKeptIn(world.dir)
  const olderReads = () =>
    (JSON.parse(readFileSync(join(world.dir, 'assistant.json'), 'utf8')) as { sessionId: unknown })
      .sessionId
  for (const on of [true, false]) {
    kept.write({ on, conversation: 'a' })
    expect(olderReads()).toBe(on ? 'a' : null)
    expect(kept.read()).toEqual({ on, conversation: 'a' })
  }
})

it('has its text from the file beside the settings of all workspaces, else the one it ships', () => {
  const shipped = join(world.dir, 'shipped.md')
  writeFileSync(shipped, 'Shipped.\n')
  const settings = join(world.dir, 'shared', 'settings.json')
  expect(assistantTextIn(settings, shipped)).toBe('Shipped.')
  mkdirSync(join(world.dir, 'shared'))
  const own = join(world.dir, 'shared', 'assistant.md')
  writeFileSync(own, '\n')
  expect(assistantTextIn(settings, shipped)).toBe('Shipped.')
  writeFileSync(own, 'Mine.\n')
  expect(assistantTextIn(settings, shipped)).toBe('Mine.')
})
