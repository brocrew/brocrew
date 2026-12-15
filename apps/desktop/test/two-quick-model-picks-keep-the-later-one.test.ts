import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { ModelList, SessionSettingChanged } from '../src/shared/model-choice-contracts'
import type { SetSessionSettingInput } from '../src/shared/runtime-ipc'
import { pickInAConversation } from '../src/renderer/src/lib/model-lists'
import type { SessionRecord } from '../src/renderer/src/lib/session-record'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * A person picks one model and then, a moment later, another: in a conversation, running or
 * stopped, or by starting two new conversations that each name one. Each pick waits for the
 * provider's model list before it is written. The later pick must be what stands: the conversation's
 * model and the last pick. The control case shares one read of the list; the
 * others have a finished setup forget the list between the two, so the later pick reads it again and
 * its read answers first.
 */

/** Claude's list here: its default and two more, every one offering the same three efforts. */
const ROWS: ModelChoice[] = ['default', 'fern-large', 'fern-small'].map((id) => ({
  id,
  label: id,
  efforts: ['low', 'medium', 'high'].map((level) => ({ id: level, label: level })),
  ...(id === 'default' ? { isDefault: true as const, defaultEffort: 'medium' } : {}),
}))

/** A provider whose list answers what `answer` says, when it says. */
class HeldCatalogue extends FakeRuntime {
  constructor(
    provider: Provider,
    private readonly answer: () => Promise<ModelChoice[]>,
  ) {
    super(provider)
  }
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    return this.answer()
  }
}

const aMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Waits a few turns of the event loop for `holds`, and says whether it came to hold. */
const untilIt = async (holds: () => boolean): Promise<boolean> => {
  for (let turn = 0; turn < 50 && !holds(); turn++) await aMacrotask()
  return holds()
}

describe('two quick model picks in one conversation', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-two-picks-')
  const window = new RecordingSink('webContents:1')
  let root: string
  let host: RuntimeHost
  /** While set, the list refuses. */
  let refusing: boolean
  /** Lets every read waiting on it answer, when the reads are not taken one by one. */
  let release: () => void
  let held: Promise<void>
  /** While set, each read of the list waits for its own release, in the order asked. */
  let oneByOne: (() => void)[] | null
  /** One command at the window's door, sent as the person sends it. */
  const asThePerson = <T>(body: { kind: string } & Record<string, unknown>): Promise<T> =>
    executeRuntimeCommand(
      host,
      window,
      body as Parameters<typeof executeRuntimeCommand>[2],
    ) as Promise<T>

  beforeEach(() => {
    root = scratch.folder('brobot2-two-picks-root-')
    refusing = true
    oneByOne = null
    held = new Promise((resolve) => {
      release = resolve
    })
    host = scratch.host({
      createRuntime: (provider: Provider) =>
        new HeldCatalogue(provider, async () => {
          if (refusing) throw new Error('the fictional provider did not answer')
          const queue = oneByOne
          if (queue !== null) await new Promise<void>((resolve) => queue.push(resolve))
          else await held
          return provider === 'claude' ? ROWS : []
        }),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        const home = join(scratch.dir, 'provider-homes', profileId ?? 'brobot', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      listProfiles: () => ['brobot', 'worker'],
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  /** An agent on Claude, and a conversation the person started as it. */
  const theAgentsConversation = async (): Promise<string> => {
    const agent = { slug: 'worker', displayName: null, provider: 'claude' as const }
    expect(scratch.store.createAgentIdentity(agent, { by: 'a-person' })).not.toBeNull()
    const started = await host.createSession(
      {
        provider: agent.provider,
        profileId: agent.slug,
        cwd: root,
        connectionId: 'claude:sign-in',
        model: 'default',
        reasoningEffort: 'medium',
      },
      window,
    )
    return started.sessionId
  }

  const pick = (sessionId: string, model: string) =>
    asThePerson<SessionSettingChanged>({
      kind: 'setSessionSetting',
      sessionId,
      body: { kind: 'model', value: model },
    })

  /**
   * The first gesture, then a finished setup that forgets the list being read, then the second
   * gesture, which asks the list again; the second read answers first.
   */
  const twoGesturesAroundASetup = async <T>(
    reads: (() => void)[],
    first: () => Promise<T>,
    second: () => Promise<T>,
  ): Promise<[T, T]> => {
    const one = first()
    expect(await untilIt(() => reads.length === 1)).toBe(true)
    host.providerSetupCompleted('claude', 'install')
    const two = second()
    expect(await untilIt(() => reads.length === 2)).toBe(true)
    for (const answer of [...reads].reverse()) answer()
    return Promise.all([one, two])
  }

  const theLaterPickStands = (sessionId: string): void => {
    expect(scratch.store.findLive(sessionId)?.model).toBe('fern-small')
    expect(scratch.store.lastPicked('claude', 'claude:sign-in')?.model).toBe('fern-small')
  }

  /** Each read of the list waits for its own release from here on. */
  const readsOneByOne = (): (() => void)[] => {
    refusing = false
    const reads: (() => void)[] = []
    oneByOne = reads
    return reads
  }

  it('runs and saves the later pick when both waited on one read of the list', async () => {
    const sessionId = await theAgentsConversation()
    // The list could not be read once, and that failure is what is cached.
    const failed = await asThePerson<ModelList>({
      kind: 'modelList',
      provider: 'claude',
      profileId: 'worker',
    })
    expect(failed.notAsked).not.toBeNull()
    refusing = false

    const first = pick(sessionId, 'fern-large')
    await aMacrotask()
    const second = pick(sessionId, 'fern-small')
    await aMacrotask()
    release()
    await Promise.all([first, second])

    theLaterPickStands(sessionId)
  })

  it('ends on the later model and effort when two picks of both wait on one read of the list', async () => {
    const sessionId = await theAgentsConversation()
    const failed = await asThePerson<ModelList>({
      kind: 'modelList',
      provider: 'claude',
      profileId: 'worker',
    })
    expect(failed.notAsked).not.toBeNull()
    refusing = false
    // The window's store, as far as a pick reaches it: each answer's settings become the record's.
    let settings: SessionSettingChanged['settings'] | null = null
    const store = {
      get: () => ({ error: null, meta: { settings } }) as unknown as SessionRecord,
      setSessionSetting: async (id: string, body: SetSessionSettingInput['body']) => {
        const changed = await asThePerson<SessionSettingChanged>({
          kind: 'setSessionSetting',
          sessionId: id,
          body,
        })
        settings = changed.settings
        return changed.thePick
      },
    }
    const aPick = (model: string, effort: string) =>
      pickInAConversation(store, sessionId, { provider: 'claude', model, effort })

    const first = aPick('fern-large', 'low')
    await aMacrotask()
    const second = aPick('fern-small', 'high')
    await aMacrotask()
    release()
    await Promise.all([first, second])

    expect(scratch.store.findLive(sessionId)).toMatchObject({
      model: 'fern-small',
      reasoningEffort: 'high',
    })
    expect(scratch.store.lastPicked('claude', 'claude:sign-in')).toEqual({
      model: 'fern-small',
      effort: 'high',
    })
  })

  it('keeps the later pair when the earlier press is still waiting on its model call', async () => {
    refusing = false
    release()
    const sessionId = await theAgentsConversation()
    // The provider takes the earlier model at once and answers it only when let go, as a
    // conversation on another machine does.
    let answer = (): void => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    let waiting = false
    const setModel = FakeSessionHandle.prototype.setModel
    vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockImplementation(function (
      this: FakeSessionHandle,
      model,
    ) {
      const taken = setModel.call(this, model)
      if (model !== 'fern-large') return taken
      waiting = true
      return answered.then(() => taken)
    })
    const press = (model: string, effort: string) =>
      asThePerson<SessionSettingChanged>({
        kind: 'setSessionSetting',
        sessionId,
        body: { kind: 'model', value: model, effort },
      })

    const first = press('fern-large', 'high')
    expect(await untilIt(() => waiting)).toBe(true)
    // The later press names the effort the conversation already runs at.
    await press('fern-small', 'medium')
    answer()
    await first

    expect(scratch.store.findLive(sessionId)).toMatchObject({
      model: 'fern-small',
      reasoningEffort: 'medium',
    })
    expect(scratch.store.lastPicked('claude', 'claude:sign-in')).toEqual({
      model: 'fern-small',
      effort: 'medium',
    })
  })

  it('runs and saves the later pick when a finished setup made it ask the list again', async () => {
    const reads = readsOneByOne()
    const sessionId = await theAgentsConversation()
    await twoGesturesAroundASetup(
      reads,
      () => pick(sessionId, 'fern-large'),
      () => pick(sessionId, 'fern-small'),
    )
    theLaterPickStands(sessionId)
  })

  it('saves the later pick on a stopped conversation when a finished setup made it ask the list again', async () => {
    const reads = readsOneByOne()
    const sessionId = await theAgentsConversation()
    await host.closeSessionsForOwner(window.ownerId)
    const [overtaken] = await twoGesturesAroundASetup(
      reads,
      () => pick(sessionId, 'fern-large'),
      () => pick(sessionId, 'fern-small'),
    )
    theLaterPickStands(sessionId)
    // The overtaken pick answers what stands and claims nothing beyond the conversation.
    expect(overtaken.settings.model).toBe('fern-small')
    expect(overtaken.thePick).toBeNull()
  })

  it('keeps the later start’s model as the last pick when a finished setup made it ask the list again', async () => {
    const reads = readsOneByOne()
    const start = (model: string) =>
      asThePerson({
        kind: 'createSession',
        provider: 'claude',
        profileId: 'brobot',
        cwd: root,
        approvalMode: 'ask',
        connectionId: 'claude:sign-in',
        model,
        reasoningEffort: 'low',
      })
    await twoGesturesAroundASetup(
      reads,
      () => start('fern-large'),
      () => start('fern-small'),
    )
    expect(await untilIt(() => scratch.store.lastPicked('claude', 'claude:sign-in') !== null)).toBe(
      true,
    )
    for (let turn = 0; turn < 20; turn++) await aMacrotask()

    expect(scratch.store.lastPicked('claude', 'claude:sign-in')).toEqual({
      model: 'fern-small',
      effort: 'low',
    })
  })
})
