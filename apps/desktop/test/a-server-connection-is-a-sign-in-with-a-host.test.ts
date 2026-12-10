import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compatibilityConnectionId,
  type Provider,
  type ProviderConnection,
  type ServerTarget,
} from '@brobot2/shared'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { aServiceWorld } from './helpers/a-service-world'
import { aDoor } from './helpers/a-door'
import { withAgentLaunch, type AgentToLaunch, type ServerPreparer } from '../src/main/agent-launch'
import type { AgentFolderOps } from '../src/main/prepare-agent'
import { createConnections } from '../src/main/connections/index'
import { kindViews, type RegisteredKind } from '../src/main/connections/kinds'
import type { ServerState } from '@brobot2/shared/remote-server'
import {
  theWorkFoldersALaunchCarries,
  theWorkFoldersFor,
} from '../src/main/runtime/host-split/folder-grants'
import { freshConnectionId } from '../src/main/runtime/host-connections'
import { serverKind, type ServerLink } from '../src/main/connections/server-link'
import { ApiKeys } from '../src/main/connections/secrets'
import { doorOverModules } from '../src/main/providers/index'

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
    { kind: serverKind('codex'), offered: false },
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

  it('draws from a kind of its own, sent but not offered to add until that is switched on', async () => {
    const f = await face()
    expect(f.kinds('codex').map((one) => [one.id, one.offered])).toEqual([
      ['codex-subscription', undefined],
      ['codex-api-key', undefined],
      ['codex-server', false],
    ])
    const [kind] = kindViews([{ kind: serverKind('codex') }], 'codex')
    expect(kind).toEqual({
      id: 'codex-server',
      label: 'Remote server',
      fields: [
        { name: 'host', label: 'Server', secret: false, placeholder: 'build-box or you@host' },
      ],
      note: 'First run `ssh <server>` once in Terminal.',
      signIn: false,
      actions: ['check', 'rename', 'remove'],
      attention: { absent: 'Needs attention', stale: 'Needs attention' },
    })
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
})

describe('the door over a server connection', () => {
  function door(link: ServerLink | undefined) {
    const records = [sign, server]
    const access = Object.fromEntries(
      (['claude', 'codex'] as const).map((provider: Provider) => [
        provider,
        {
          auth: {},
          connections: {
            list: () => records.filter((one) => one.provider === provider),
            resolve: (id?: string | null) => records.find((one) => one.id === id)!,
          },
        },
      ]),
    )
    const base = aDoor(() => '', records)
    return doorOverModules(
      access as never,
      { ...base.connections, keys: base.keys },
      () => undefined,
      () => 0,
      { status: () => ({ provider: 'codex', set: false, setAt: null, inUse: false }) },
      link,
    )
  }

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
        }),
        {
          state: 'unknown',
          server: 'cannot-connect',
          reason: 'Permission denied (publickey).',
          command: 'ssh build-box',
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
      reason: 'An older version of the server program is still running a turn.',
    })
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({
      state: 'unknown',
      server: 'cannot-connect',
      reason: 'An older version of the server program is still running a turn.',
    })

    answer = standing({
      state: 'cannot-connect',
      reason: 'ssh: no route',
      command: 'ssh build-box',
      linkFailed: true,
    })
    expect((await d.ownStanding(server.id))?.auth).toMatchObject({ server: 'disconnected' })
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

describe('the connection a helper starts on', () => {
  const onClaude: ProviderConnection = { ...sign, id: 'claude-1', provider: 'claude' }
  const connectionsOf: Record<string, string> = { giver: 'server-1', local: sign.id }
  const deps = {
    door: aDoor(() => '', [sign, server, onClaude]),
    store: {
      modelChoiceOf: () => null,
      connectionOf: (conversation: string) => connectionsOf[conversation] ?? null,
    },
  } as never

  it('is the one the giver runs on when that is a server of the helper’s provider', () => {
    expect(freshConnectionId(deps, 'codex', 'helper', undefined, 'giver')).toBe('server-1')
  })

  it('is the one named, whatever the giver runs on', () => {
    expect(freshConnectionId(deps, 'codex', 'helper', sign.id, 'giver')).toBe(sign.id)
  })

  it('is not the giver’s server for another provider, and a giver on this Mac hands nothing on', () => {
    expect(freshConnectionId(deps, 'claude', 'helper', undefined, 'giver')).toBeUndefined()
    expect(freshConnectionId(deps, 'codex', 'helper', undefined, 'local')).toBeUndefined()
    expect(freshConnectionId(deps, 'codex', 'helper')).toBeUndefined()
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
      return theProgram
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
        savedMethods: undefined,
        config: {
          home: '/home/me/.brocrew/profiles/brobot/codex',
          homeEnv: 'CODEX_HOME',
          model: 'm',
          authNote: null,
          files: [],
        },
        memoryNotes: { dir: '/srv/notes', names: ['a.md'] },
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
    expect(launched.afterStart().memoryNotes).toEqual({
      dir: '/srv/notes',
      names: new Set(['a.md']),
    })
    expect(launched.folderIsGone('/anything')).toBe(false)
    // Its files are copied there too, which only a program on a server needs.
    expect(launched.handedOnTheServer).toBeDefined()
    // The request holds the typed folder, what the app knows, and the skills as text.
    expect(JSON.parse(JSON.stringify(asked[0]))).toMatchObject({
      cwd: '',
      skills: { digest: 'd', bodies: [['delegate', 'text']] },
    })
    // Nothing that names this Mac's own folders or plugins goes; the server puts in its own.
    const sent = JSON.stringify(asked[0])
    expect(sent).toContain('"profileSlug":"brobot"')
    expect(sent).not.toMatch(/mac-methods|shared-skills|chrome/)
  })

  it('rereads what the program wrote when the started program says what it read', async () => {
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
    // Something that is not a reading changes nothing.
    onStarted({ nonsense: true })
    expect(launched.afterStart().config.model).toBe('m2')
  })

  it('refuses in the server’s words when the folder is not there', async () => {
    await expect(door.launchAgent(agent('/nope'))).rejects.toThrow(
      'That folder isn’t on the server. Pick another.',
    )
  })
})
