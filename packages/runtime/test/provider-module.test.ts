import { describe, expect, expectTypeOf, it } from 'vitest'
import { FakeRuntime } from './fake-runtime'
import type {
  ProviderModule,
  ProviderHostValues,
  ProviderDisplayEvent,
  ListedSkills,
  ResolveImageClaim,
} from '@brobot2/runtime/provider-module'
import type { RuntimeEvent } from '../src/events'

interface FernValues extends ProviderHostValues {
  readonly event: { type: 'fern-note'; text: string }
  readonly session: { id: string }
  readonly file: { path: string }
  readonly memoryNote: { note: string }
  readonly childPart: 'notes'
  readonly childResult: { text: string }
  readonly turnAsked: { prompt: string }
  readonly turnAnswer: { sent: string }
  readonly discovery: { homes: string[] }
  readonly instructionInputs: { cwd: string }
  readonly launchRead: { text: string }
  readonly instruction: { kind: 'fern-memory'; text: string }
  readonly origin: 'fern'
  readonly memoryStore: { entries: string[] }
  readonly memoryPage: { entries: string[]; next: number | null }
  readonly givenSkills: { commands: string[] }
  readonly deferral: { deferred: boolean }
  readonly partSize: { bytes: number }
  readonly snapshot: { format: 'fern' }
}

/** A fictional package supplies its own host protocol in a currently registered provider slot. */
function fernModule(): ProviderModule<FernValues> {
  return {
    runtimeFor: () => new FakeRuntime('claude'),
    authPolicy: {
      launchRefusal: () => null,
      refusalWords: { 'sign-in': null, settings: null, 'no-sign-in-to-copy': null },
      setup: () => null,
      renewedNotice: null,
      identity: { waitsForAccount: false, launch: () => null, limit: () => null },
      copy: { carriesAcceptedAfterAccountChange: false, same: () => false, refused: () => null },
      protocol: { refusedGive: () => false, reopenedGive: () => false },
    },
    transcripts: {
      eventForDisplay: (event) => event,
      keepEarlierReportedEffort: () => true,
      whatDeletionLeaves: () => [],
      filesOf: (_home, sessions) => sessions.map(({ id }) => ({ path: `/fictional/${id}` })),
      memoryNotesOf: () => [],
      readChild: (request) => ({ text: request.part }),
      readTurn: (asked) => ({ line: () => 'done', answer: () => ({ sent: asked.prompt }) }),
      imageResolver: (thread, home, resolveAsset) => (claim: ResolveImageClaim) =>
        resolveAsset(claim.savedPath ?? `${home()}/${thread}/${claim.imageId}`),
      parse: (frames, at) => ({
        entries: frames.map((text) => ({ at, event: { type: 'fern-note', text } })),
        unreadable: 0,
        lastAt: at,
        edits: undefined,
      }),
      nativePath: () => null,
      ownsRecord: () => false,
      exportPath: (home) => `${home}/fern`,
      exportSupport: () => ({ format: 'fern', resumable: false, note: 'Fictional record' }),
    },
    discovery: {
      discover: (home) => ({ homes: [home] }),
      userHome: (_env, fallback) => fallback(),
    },
    instructions: {
      bundleLeaf: 'fern.md',
      read: ({ cwd }) => ({ text: cwd }),
      given: {
        nativeFiles: () => [],
        toolNames: (_server, names) => {
          const declarations = names.map((name) => `fern: ${name} 🪴`)
          return {
            declarations,
            namesOnlyText: declarations.join('\n'),
            published: null,
            external: [],
          }
        },
        toolWasSent: (name, disabled) => !disabled.includes(name),
        repositoryOrigin: 'fern',
        deferral: () => ({ deferred: false }),
        externalDeferral: () => ({ deferred: false }),
        otherServers: () => ({ size: null, why: null }),
        namespaceText: () => null,
        planningKey: 'approval',
      },
    },
    memory: {
      listRevisions: () => [],
      entryOrigin: () => 'fern',
      readStore: () => ({ entries: [] }),
      layout: {
        editableFolders: () => [],
        fixedFiles: () => [],
        notesFolder: (home) => home,
        listNotes: () => ({ names: [] }),
        acceptsNote: () => false,
      },
      counts: () => ({ total: 0, nextAfter: null }),
      readPage: () => ({ entries: [], next: null }),
      select: () => undefined,
      noteDirectory: () => null,
    },
    skills: {
      asGiven: (listed: ListedSkills | null) => ({
        commands: listed?.commands.map((command) => command.name) ?? [],
      }),
      builtInScope: null,
      discoveryRoot: 'fern',
      initialFiles: () => new Map(),
      fileFor: (name) => name,
      launchedEntry: (root, skill) => ({ ...skill, path: `${root}/${skill.name}` }),
    },
    snapshot: { fileFor: () => ({ format: 'fern' }) },
    keptRules: { projectFolders: () => [], files: () => [], remove: () => {} },
  }
}

describe('the portable module consumer', () => {
  it('uses a fictional producer’s declaration words and exact disabled-name matching', () => {
    const policy = fernModule().instructions.given
    expect(policy.toolNames('unused', ['grow', 'prune'], null, []).declarations).toEqual([
      'fern: grow 🪴',
      'fern: prune 🪴',
    ])
    expect(policy.toolNames('unused', ['grow', 'prune'], null, []).namesOnlyText).toBe(
      'fern: grow 🪴\nfern: prune 🪴',
    )
    expect(policy.toolWasSent('fern: grow 🪴', ['grow'])).toBe(true)
    expect(policy.toolWasSent('fern: grow 🪴', ['fern: grow 🪴'])).toBe(false)
  })

  it('hands its program service the provider’s own connection handle', async () => {
    interface FernConnection {
      readonly id: string
      readonly workspace: string
    }
    const meadow: FernConnection = { id: 'fern-meadow', workspace: '/fictional/meadow' }
    const module: ProviderModule<FernValues, FernConnection> = {
      ...fernModule(),
      program: {
        async version(connection) {
          return { version: null, reason: connection?.workspace ?? 'Fictional default program' }
        },
      },
    }
    await expect(module.program?.version?.(meadow)).resolves.toEqual({
      version: null,
      reason: meadow.workspace,
    })
  })

  it('implements real operations with its own host protocol and no program service', async () => {
    const module = fernModule()
    expect(module.program).toBeUndefined()
    expect(module.instructions.read({ cwd: '/fictional/work' })).toEqual({
      text: '/fictional/work',
    })
    expect(module.transcripts.readTurn({ prompt: 'Fern task' }, {}).answer()).toEqual({
      sent: 'Fern task',
    })
    const resolveImage = module.transcripts.imageResolver?.(
      'fern-thread',
      () => '/fictional',
      (path) => path,
    )
    expect(resolveImage?.({ imageId: 'fern-image', savedPath: '/fictional/image' })).toBe(
      '/fictional/image',
    )
    expect(resolveImage?.({ imageId: 'fern-image' })).toBe('/fictional/fern-thread/fern-image')
    expect(
      module.skills.asGiven({ commands: [{ name: 'fern-skill' }], at: 12, dropped: 0 }, false),
    ).toEqual({ commands: ['fern-skill'] })
    expect(module.transcripts.parse(['Fern record'], 12).entries).toEqual([
      { at: 12, event: { type: 'fern-note', text: 'Fern record' } },
    ])
    const folder = '/fictional/willow'
    const runtime = module.runtimeFor({ connectionId: '', revision: 0, folder, start: {} })
    const session = await runtime.start({
      providerHome: folder,
      cwd: '/fictional/work',
    })
    try {
      expect(session.ref?.provider).toBe('claude')
      expect(session.awaitProcessExit?.()).toBeUndefined()
    } finally {
      await session.close()
    }
  })

  it('keeps canonical runtime events and exact host inputs and outputs', () => {
    const module = fernModule()
    const event: RuntimeEvent = { type: 'error', message: 'Fictional diagnostic', fatal: false }
    expect(module.transcripts.eventForDisplay?.(event)).toBe(event)
    expectTypeOf(module.instructions.read).parameter(0).toEqualTypeOf<{ cwd: string }>()
    expectTypeOf(module.transcripts.readTurn({ prompt: 'Fern' }, {}).answer()).toEqualTypeOf<{
      sent: string
    }>()
    const portableEvent: ProviderDisplayEvent<FernValues> = event
    expect(module.transcripts.eventForDisplay?.(portableEvent)).toBe(event)
  })
})
