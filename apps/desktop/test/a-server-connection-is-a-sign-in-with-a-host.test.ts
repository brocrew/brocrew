import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compatibilityConnectionId,
  type ProviderConnection,
  type ServerTarget,
} from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { aServiceWorld } from './helpers/a-service-world'
import { aDoor, aDoorOverServers } from './helpers/a-door'
import { withAgentLaunch, type AgentToLaunch, type ServerPreparer } from '../src/main/agent-launch'
import type { AgentFolderOps } from '../src/main/prepare-agent'
import { createConnections } from '../src/main/connections/index'
import { kindViews, type RegisteredKind } from '../src/main/connections/kinds'
import type { ServerState } from '@brobot2/shared/remote-server'
import {
  theWorkFoldersALaunchCarries,
  theWorkFoldersFor,
} from '../src/main/runtime/host-split/folder-grants'
import { serverKind, type ServerLink } from '../src/main/connections/server-link'
import { serverKindFixture } from '../look/fixtures/connection-reads'
import { ApiKeys } from '../src/main/connections/secrets'
import CLAUDE_CODE_TESTED from '../src/main/providers/claude/claude-code-tested.json'

/**
 * A server is a provider's sign-in connection with one more fact, the SSH host. The host says what
 * such a row offers, how it stands and where its models come from; the Mac's own sign-in is none
 * of it. Hidden until the add form exists: these tests call the add operation directly.
 */

const sign: ProviderConnection = {
  id: compatibilityConnectionId('codex', 'sign-in'),
  provider: 'codex',
  name: 'Subscription',
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  enabled: true,
}
const server: ProviderConnection = {
  ...sign,
  id: 'server-1',
  name: 'Build box',
  sshHost: 'build-box',
}

const standing = (over: Partial<ServerState> = {}): ServerState => ({
  state: 'ready',
  reason: '',
  ...over,
})

function aLink(answer: ServerState = standing()) {
  const asked: ServerTarget[] = []
  const link: ServerLink = {
    runtime: (of) => new FakeRuntime(of.provider),
    check: async (of) => {
      asked.push(of)
      return answer
    },
    models: async (of) => {
      asked.push(of)
      return [{ id: 'gpt-fictional', label: 'Fictional' }] as never
    },
  }
  return { link, asked }
}

async function aFace() {
  const world = aServiceWorld()
  const apiKeys = await ApiKeys.open(world.folder)
  const kinds: readonly RegisteredKind[] = [
    {
      held: () => true,
      kind: {
        id: 'codex-subscription',
        provider: 'codex',
        label: 'Subscription',
        fields: [],
        prepare: async () => ({}),
        signIn: async () => ({}) as never,
      },
    },
    {
      kind: {
        id: 'codex-api-key',
        provider: 'codex',
        label: 'API key',
        fields: [{ name: 'key', label: 'API key', secret: true }],
        prepare: async () => ({}),
      },
    },
    { kind: serverKind('codex') },
  ]
  const face = createConnections({ db: world.db, apiKeys, kinds })
  return { face, world }
}

describe('adding a server', () => {
  const open: Awaited<ReturnType<typeof aFace>>[] = []
  afterEach(async () => {
    for (const one of open.splice(0)) await one.world.cleanUp()
  })
  const face = async () => {
    const made = await aFace()
    open.push(made)
    return made.face
  }
  const add = { provider: 'codex' as const, name: 'Build box', host: ' build-box ' }

  it('lists it as a sign-in connection with its host and no Mac sign-in', async () => {
    const f = await face()
    const added = f.addServer(add)
    expect(added).toMatchObject({
      provider: 'codex',
      kind: 'codex-server',
      name: 'Build box',
      host: 'build-box',
    })
    expect(f.list('codex').map((one) => one.id)).toEqual(['codex:sign-in', added.id])
    expect(f.list('codex').find((one) => one.id === added.id)).toEqual(added)
  })

  it('leaves the built-in sign-in as it was: no host, and the actions its kind offers', async () => {
    const f = await face()
    f.addServer(add)
    const builtIn = f.list('codex').find((one) => one.id === 'codex:sign-in')!
    expect(builtIn).not.toHaveProperty('host')
    expect(f.kinds('codex')[0]!.actions).toContain('sign-in')
  })

  it('draws from a kind of its own, offered to add as a Linux server', async () => {
    const f = await face()
    expect(f.kinds('codex').map((one) => one.id)).toEqual([
      'codex-subscription',
      'codex-api-key',
      'codex-server',
    ])
    const [kind] = kindViews([{ kind: serverKind('codex') }], 'codex')
    expect(kind).toEqual(serverKindFixture('codex'))
  })

  it('says what to fix when the host is blank or the name is taken', async () => {
    const f = await face()
    expect(() => f.addServer({ ...add, host: '  ' })).toThrow('Give this server an SSH host.')
    f.addServer(add)
    expect(() => f.addServer({ ...add, host: 'other' })).toThrow(
      'A connection with this name already exists.',
    )
  })

  it('renames and removes like any connection, and the built-in sign-in stays', async () => {
    const f = await face()
    const { id } = f.addServer(add)
    expect((await f.update(id, { name: 'Build server' })).name).toBe('Build server')
    await f.remove(id)
    expect(f.list('codex').map((one) => one.id)).toEqual(['codex:sign-in'])
  })

  it('brings a removed server back when its address is added again, under the name now given', async () => {
    const f = await face()
    const { id } = f.addServer(add)
    await f.remove(id)
    const again = f.addServer({ ...add, name: 'Back again' })
    expect(again).toMatchObject({ id, name: 'Back again', host: 'build-box' })
    expect(f.list('codex').map((one) => one.id)).toEqual(['codex:sign-in', id])
    // Each time, not only once.
    await f.remove(id)
    expect(f.addServer(add).id).toBe(id)
  })

  it('offers the addresses of removed servers of that provider in the form that adds one', async () => {
    const f = await face()
    const offered = () =>
      f.kinds('codex').find((one) => one.id === 'codex-server')!.fields[0]!.suggestions
    const first = f.addServer(add).id
    expect(offered()).toBeUndefined()
    const second = f.addServer({ ...add, name: 'Second', host: 'ana@other' }).id
    await f.remove(first)
    await f.remove(second)
    expect(offered()).toEqual(['ana@other', 'build-box'])
    f.addServer(add)
    expect(offered()).toEqual(['ana@other'])
  })

  it('is saved under its new address, and found again there once removed', async () => {
    const f = await face()
    const { id } = f.addServer(add)
    expect(await f.update(id, { fields: { host: ' new-box ' } })).toMatchObject({
      id,
      host: 'new-box',
    })
    await expect(f.update(id, { fields: { host: ' ' } })).rejects.toThrow(
      'Give this server an SSH host.',
    )
    await f.remove(id)
    expect(f.addServer({ ...add, name: 'Old address' }).id).not.toBe(id)
    expect(f.addServer({ ...add, host: 'new-box' }).id).toBe(id)
  })

  it('takes another user, another address or another provider for another server', async () => {
    const f = await face()
    const { id } = f.addServer({ ...add, host: 'ana@build-box' })
    await f.remove(id)
    for (const [name, host] of [
      ['Another user', 'ben@build-box'],
      ['No user', 'build-box'],
      ['Another address', 'ana@build-box-2'],
    ] as const)
      expect(f.addServer({ ...add, name, host }).id).not.toBe(id)
    expect(f.addServer({ ...add, name: 'Same', host: ' ana@build-box ' }).id).toBe(id)
  })

  it('brings back the one added last, then the one before it', async () => {
    const f = await face()
    const first = f.addServer(add).id
    const second = f.addServer({ ...add, name: 'Second' }).id
    await f.remove(first)
    await f.remove(second)
    expect(f.addServer(add).id).toBe(second)
    expect(f.addServer({ ...add, name: 'Second' }).id).toBe(first)
  })

  it('leaves the removed one removed when its new name is taken', async () => {
    const f = await face()
    const { id } = f.addServer(add)
    await f.remove(id)
    f.addServer({ ...add, name: 'Taken', host: 'other' })
    expect(() => f.addServer({ ...add, name: 'Taken' })).toThrow(
      'A connection with this name already exists.',
    )
    expect(f.addServer(add).id).toBe(id)
  })
})

describe('the door over a server connection', () => {
  const door = (link: ServerLink | undefined, records = [sign, server]) =>
    aDoorOverServers(link, records)

  it('is not reached by the Mac’s own sign-in, which only the built-in row runs on', () => {
    const d = door(undefined)
    expect([...d.reachedByTheProgramLogin('codex')]).toEqual([sign.id])
    expect(d.runsOnTheProgramLogin('codex', sign.id)).toBe(true)
    expect(d.runsOnTheProgramLogin('codex', server.id)).toBe(false)
  })

  it('stands as the server says, with its reason and the command to copy', async () => {
    const cases: [ServerState, object, boolean][] = [
      [standing(), { state: 'usable' }, true],
      [
        standing({
          state: 'not-signed-in',
          reason: 'Sign in on the server.',
          command: 'ssh -t build-box codex login',
        }),
        {
          state: 'absent',
          server: 'not-signed-in',
          reason: 'Sign in on the server.',
          command: 'ssh -t build-box codex login',
        },
        false,
      ],
      [
        standing({
          state: 'needs-admin',
          reason: 'Run this as an admin.',
          command: 'sudo loginctl enable-linger me',
        }),
        {
          state: 'absent',
          server: 'needs-admin',
          reason: 'Run this as an admin.',
          command: 'sudo loginctl enable-linger me',
        },
        false,
      ],
      [
        standing({
          state: 'cannot-connect',
          reason: 'Permission denied (publickey).',
          command: 'ssh build-box',
          linkFailed: true,
          hint: 'A fictional next step.',
        }),
        {
          state: 'unknown',
          server: 'cannot-connect',
          reason: 'Permission denied (publickey).',
          command: 'ssh build-box',
          linkFailed: true,
          hint: 'A fictional next step.',
        },
        false,
      ],
      [
        standing({
          state: 'cannot-connect',
          reason: 'A fictional line.',
          printed: 'fictional output',
        }),
        {
          state: 'unknown',
          server: 'cannot-connect',
          reason: 'A fictional line.',
          printed: 'fictional output',
        },
        false,
      ],
    ]
    for (const [answer, auth, offered] of cases) {
      const { link, asked } = aLink(answer)
      const own = await door(link).ownStanding(server.id)
      expect(own).toMatchObject({ offered, auth })
      expect(asked).toEqual([{ host: 'build-box', connection: 'server-1', provider: 'codex' }])
    }
  })

  it('says the version of Claude on the server, and how it stands against the versions tested', async () => {
    const onClaude: ProviderConnection = { ...server, id: 'server-claude', provider: 'claude' }
    const cases: [ServerState, object][] = [
      [
        standing({ version: '2.1.200' }),
        { state: 'usable', serverProgram: { version: '2.1.200', standing: 'older-than-tested' } },
      ],
      [
        standing({ version: CLAUDE_CODE_TESTED.oldest }),
        {
          state: 'usable',
          serverProgram: { version: CLAUDE_CODE_TESTED.oldest, standing: 'tested' },
        },
      ],
      [
        standing({
          state: 'not-signed-in',
          reason: 'Not signed in on the server.',
          command: 'ssh -t build-box claude auth login',
          version: '2.1.200',
        }),
        {
          state: 'absent',
          server: 'not-signed-in',
          serverProgram: { version: '2.1.200', standing: 'older-than-tested' },
        },
      ],
    ]
    for (const [answer, auth] of cases) {
      const own = await door(aLink(answer).link, [sign, onClaude]).ownStanding(onClaude.id)
      expect(own?.auth).toMatchObject(auth)
    }
    const silent = await door(aLink(standing()).link, [sign, onClaude]).ownStanding(onClaude.id)
    expect(silent?.auth).not.toHaveProperty('serverProgram')
  })

  it('says Disconnected once a server that answered loses its link, and recovers when it answers again', async () => {
    let answer: ServerState = standing()
    const link: ServerLink = { ...aLink().link, check: async () => answer }
    const d = door(link)
    const dropped = standing({
      state: 'cannot-connect',
      reason: 'ssh: no route',
      command: 'ssh build-box',
      linkFailed: true,
    })

    answer = dropped
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({
      state: 'unknown',
      server: 'cannot-connect',
      reason: 'ssh: no route',
    })

    answer = standing()
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({ state: 'usable' })

    answer = dropped
    expect((await d.ownStanding(server.id))?.auth).toEqual({
      state: 'unknown',
      server: 'disconnected',
      reason: 'Disconnected.',
    })

    answer = standing()
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({ state: 'usable' })
  })

  it('keeps what a reachable server answered after Ready, and says Disconnected only for the link', async () => {
    let answer: ServerState = standing()
    const d = door({ ...aLink().link, check: async () => answer })
    await d.ownStanding(server.id)

    answer = standing({
      state: 'cannot-connect',
      reason: 'An older version of the agent host is still running a turn.',
    })
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({
      state: 'unknown',
      server: 'cannot-connect',
      reason: 'An older version of the agent host is still running a turn.',
    })

    answer = standing({
      state: 'cannot-connect',
      reason: 'ssh: no route',
      command: 'ssh build-box',
      linkFailed: true,
    })
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({ server: 'disconnected' })
  })

  describe('its address is changed', () => {
    const NEVER = { worked: false }
    /** The door over addresses that lead to these servers; one that is left out is out of reach. */
    function moving(
      servers: Record<string, { server?: string; worked: boolean }>,
      { isRecorded = true, check }: { isRecorded?: boolean; check?: ServerLink['check'] } = {},
    ) {
      const records = [sign, server]
      const stoppedOn: string[] = []
      const link: ServerLink = {
        ...aLink().link,
        ...(check ? { check } : {}),
        look: async ({ host }) => {
          const found = servers[host]
          if (!found) throw new Error('ssh: no route')
          return { server: host, ...found }
        },
        remove: async ({ host }) => void stoppedOn.push(host),
      }
      const d = aDoorOverServers(
        link,
        records,
        undefined,
        {
          update: async (id, { fields }) => {
            records[1] = { ...server, sshHost: fields!.host! }
            return { id } as never
          },
        },
        undefined,
        () => isRecorded,
      )
      /** What the change answers; `true` when it was made. */
      const to = async (
        host: string,
        how: { anyway?: true; agentsWorking?: () => boolean } = {},
      ) => {
        const answer = await d.connections.update(server.id, { fields: { host }, ...how })
        return 'notMoved' in answer ? answer.notMoved : true
      }
      return { d, to, stoppedOn, host: () => records[1]!.sshHost }
    }
    const working = { agentsWorking: () => true }

    it('goes on as it is when the new address leads to the same server, whoever works there', async () => {
      for (const worked of [true, false]) {
        const same = { server: 'one', worked }
        const { d, to, stoppedOn, host } = moving({ 'build-box': same, 'new-name': same })
        await d.ownStanding(server.id)
        expect(await to('new-name', working)).toBe(true)
        expect(host()).toBe('new-name')
        expect(stoppedOn).toEqual([])
        expect(d.lastServerStanding(server.id)).toBeUndefined()
      }
    })

    it('asks before it goes where none of its work is, and then stops what ran on the old one', async () => {
      const { to, stoppedOn, host } = moving({ 'build-box': { worked: true }, 'other-box': NEVER })
      expect(await to('other-box')).toBe('nothing-there')
      expect(host()).toBe('build-box')
      expect(stoppedOn).toEqual([])

      expect(await to('other-box', { anyway: true })).toBe(true)
      expect(host()).toBe('other-box')
      expect(stoppedOn).toEqual(['build-box'])
    })

    it('goes back to where its work is without a question, and stops what ran on the one it leaves', async () => {
      const { to, stoppedOn } = moving({ 'build-box': { worked: true }, back: { worked: true } })
      expect(await to('back')).toBe(true)
      expect(stoppedOn).toEqual(['build-box'])
    })

    it.each([
      ['has none of its work', false],
      ['has work of it too', true],
    ])('waits for an agent on the old server when the other one %s', async (_other, worked) => {
      const { to, stoppedOn, host } = moving({
        'build-box': { worked: true },
        'other-box': { worked },
      })
      expect(await to('other-box', working)).toBe('agents-working')
      expect(await to('other-box', { ...working, anyway: true })).toBe('agents-working')
      expect(host()).toBe('build-box')
      expect(stoppedOn).toEqual([])
    })

    it('waits for an agent that began while the servers were asked', async () => {
      let begun = false
      const { to } = moving({ 'build-box': { worked: true }, 'other-box': NEVER })
      const moved = to('other-box', { anyway: true, agentsWorking: () => begun })
      begun = true
      expect(await moved).toBe('agents-working')
    })

    it('does not wait for an agent on an old server that no longer answers, nor stops anything there', async () => {
      const { to, stoppedOn, host } = moving({ 'other-box': NEVER })
      expect(await to('other-box', working)).toBe('nothing-there')
      expect(await to('other-box', { ...working, anyway: true })).toBe(true)
      expect(host()).toBe('other-box')
      expect(stoppedOn).toEqual([])
    })

    it('asks nothing for a server nobody has worked on', async () => {
      const { to, host } = moving({ 'build-box': NEVER, 'right-box': NEVER }, { isRecorded: false })
      expect(await to('right-box')).toBe(true)
      expect(host()).toBe('right-box')
    })

    it('stays where it is when the new address cannot be reached', async () => {
      const { d, host } = moving({ 'build-box': { worked: true } })
      expect(
        await d.connections.update(server.id, { fields: { host: 'gone-box' }, anyway: true }),
      ).toEqual({ notMoved: 'not-reached', reason: 'ssh: no route' })
      expect(host()).toBe('build-box')
    })

    it('does not keep what a check of the old address said after the change', async () => {
      let answer!: (said: ServerState) => void
      const { d, to } = moving(
        { 'build-box': { worked: true }, 'other-box': NEVER },
        { check: () => new Promise((resolve) => (answer = resolve)) },
      )
      const late = d.ownStanding(server.id)!
      expect(await to('other-box', { anyway: true })).toBe(true)
      answer(standing({ state: 'cannot-connect', reason: 'aborted' }))
      await late
      expect(d.lastServerStanding(server.id)).toBeUndefined()
    })
  })

  it('cannot be asked where no link is built, and says so', async () => {
    expect(await door(undefined).ownStanding(server.id)).toMatchObject({
      offered: false,
      auth: { state: 'unknown', server: 'cannot-connect' },
    })
  })

  it('reads its models from the server and prepares no folder on this Mac', async () => {
    const { link, asked } = aLink()
    const launched = await door(link).launch(server.id, 'brobot')
    expect(launched.folder).toBe('')
    const signal = new AbortController().signal
    expect(await launched.runtime.listModels({ providerHome: '', signal } as never)).toEqual([
      { id: 'gpt-fictional', label: 'Fictional' },
    ])
    expect(asked).toEqual([{ host: 'build-box', connection: 'server-1', provider: 'codex' }])
  })
})

describe('the folder a conversation on a server runs in', () => {
  const seen: string[] = []
  const door = withAgentLaunch(
    aDoor(() => '', [server]),
    {
      resolveCwd: (_profile, asked) => {
        seen.push(asked ?? '(none)')
        return asked ?? '/mac/home'
      },
      readProviderConfig: () => {
        throw new Error('a server has none on this Mac')
      },
    },
  )

  it('is the text typed, or the server’s home when none is, and no folder of this Mac is looked at', () => {
    expect(door.workingFolder('brobot', ' /srv/work ', server.id)).toBe('/srv/work')
    expect(door.workingFolder('brobot', undefined, server.id)).toBe('')
    expect(door.workingFolder('brobot', '   ', server.id)).toBe('')
    expect(seen).toEqual([])
  })

  it('is this Mac’s rule for a conversation on this Mac, named or not', () => {
    expect(door.workingFolder('brobot', '/mac/work', 'codex:sign-in')).toBe('/mac/work')
    expect(door.workingFolder('brobot', undefined)).toBe('/mac/home')
    expect(seen).toEqual(['/mac/work', '(none)'])
  })
})

describe('the folders handed to a program on a server', () => {
  const folder = resolve('/fictional/project')
  const grant = {
    piece: 'p1',
    label: 'W1',
    giver: 'g',
    briefHandedOver: true,
    givenFolder: { use: 'grant', folder },
  }
  const deps = (connection: string | null) =>
    ({
      door: aDoor(() => '', [server]),
      store: { openPiecesOf: () => [grant], find: () => null, connectionOf: () => connection },
    }) as never

  it('hold no folder of this Mac, while a conversation on this Mac carries its grants', () => {
    expect(theWorkFoldersALaunchCarries(deps('server-1'), 'c1', true)).toEqual([])
    expect(theWorkFoldersALaunchCarries(deps(null), 'c1', false)).toEqual([folder])
    expect(theWorkFoldersFor(deps('server-1'), { id: 'c1' } as never, [], true)).toEqual([])
  })
})

describe('starting an agent on a server', () => {
  const mac = (what: string) => () => {
    throw new Error(`this Mac's ${what} was used for a server`)
  }
  const folders: AgentFolderOps = {
    resolveCwd: mac('folder'),
    readProviderConfig: mac('provider folder'),
    readInstructions: mac('instruction files'),
    prepareBuiltInSkills: mac('skills'),
    tempFolder: mac('temp folder'),
    readSavedMethodsFor: mac('saved methods'),
    skillsToSend: () => ({
      catalogue: { version: 'v1', skills: [] } as never,
      digest: 'd',
      bodies: new Map([['delegate', 'text']]),
    }),
  }
  const asked: unknown[] = []
  const theProgram = new FakeRuntime('codex')
  let onStarted: (facts: unknown) => void = () => undefined
  const link: ServerLink & ServerPreparer = {
    check: async () => ({ state: 'ready', reason: '' }),
    models: async () => [],
    runtime: (_of, started?: (facts: unknown) => void) => {
      if (started) onStarted = started
      return theProgram as never
    },
    files: () => ({
      copy: async () => {
        throw new Error('This test has no server to copy files to')
      },
      pathOf: () => {
        throw new Error('This test has no server to copy files to')
      },
    }),
    prepare: async (_of, request) => {
      asked.push(request)
      if (request.cwd === '/nope')
        return { refused: 'That folder isn’t on the server. Pick another.' }
      return {
        cwd: request.cwd === '' ? '/home/me' : request.cwd,
        providerHome: '/home/me/.brocrew/profiles/brobot/codex',
        instructions: {
          instructions: {} as never,
          systemHint: 'Server words.',
          context: request.context,
        },
        builtInSkills: { context: { root: '/srv/skills' } as never, version: 'v1' },
      }
    },
  }
  const door = withAgentLaunch(
    aDoor(() => '', [server]),
    folders,
    link,
  )
  const agent = (folder: string): AgentToLaunch => ({
    provider: 'codex',
    connectionId: server.id,
    profileId: 'brobot',
    address: 'W1',
    folder,
    context: () =>
      ({
        profileSlug: 'brobot',
        savedMethodsHelp: 'Methods are in /Users/me/mac-methods',
        sharedSkillsDirectory: '/Users/me/shared-skills',
        plugins: [{ id: 'chrome' }],
      }) as never,
    pack: undefined,
    isCurrent: () => true,
    inUseUntil: Promise.resolve(),
    owned: undefined,
  })

  it('takes everything it is told from the server and reads nothing on this Mac', async () => {
    const launched = await door.launchAgent(agent(''))
    expect(launched).toMatchObject({
      cwd: '/home/me',
      providerHome: '/home/me/.brocrew/profiles/brobot/codex',
      loginRenewed: false,
      instructions: { systemHint: 'Server words.' },
    })
    expect(launched.folderOptions).toMatchObject({
      providerHome: '/home/me/.brocrew/profiles/brobot/codex',
      builtInSkills: { root: '/srv/skills' },
    })
    expect(launched.folderOptions).not.toHaveProperty('scratchFolder')
    expect(launched.folderIsGone('/anything')).toBe(false)
    // Its files are copied there too, which only a program on a server needs.
    expect(launched.handedOnTheServer).toBeDefined()
    // The request holds the typed folder, what the app knows, and the skills as text.
    expect(JSON.parse(JSON.stringify(asked[0]))).toMatchObject({
      cwd: '',
      skills: { digest: 'd', bodies: [['delegate', 'text']] },
    })
    // Nothing that names this Mac's own folders goes; the server puts in its own.
    const sent = JSON.stringify(asked[0])
    expect(sent).toContain('"profileSlug":"brobot"')
    expect(sent).not.toMatch(/mac-methods|shared-skills/)
    // The person's plugins go, with the fact that they run on this computer, not on the server.
    expect(JSON.parse(sent)).toMatchObject({
      context: { plugins: [{ id: 'chrome' }], pluginsRunElsewhere: true },
    })
  })

  it('takes what the started program says it read', async () => {
    const launched = await door.launchAgent(agent(''))
    expect(launched.runtime).toBe(theProgram)
    const read = {
      config: { home: '/h', homeEnv: 'CODEX_HOME', model: 'm2', authNote: null, files: [] },
      memoryNotes: { dir: '/srv/notes', names: ['a.md', 'written-by-the-program.md'] },
      savedMethods: { methods: [] } as never,
    }
    onStarted(read)
    expect(launched.afterStart()).toMatchObject({
      config: { model: 'm2' },
      memoryNotes: { names: new Set(['a.md', 'written-by-the-program.md']) },
    })
    expect(launched.readSavedMethods('brobot', 0)).toBe(read.savedMethods)
  })

  it('refuses in the server’s words when the folder is not there', async () => {
    await expect(door.launchAgent(agent('/nope'))).rejects.toThrow(
      'That folder isn’t on the server. Pick another.',
    )
  })
})
