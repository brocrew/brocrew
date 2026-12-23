import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { type ModelChoice, type ProviderRuntimeContext } from '@brobot2/runtime'
import { FakeRuntime, FakeSessionHandle } from '@brobot2/runtime/testing'
import type { SessionSettingChanged } from '../src/shared/model-choice-contracts'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { whatHeldWordsWaitFor } from '../src/main/runtime/session-disclosures'
import { useHeaderStanding } from '../src/renderer/src/composables/useHeaderStanding'
import { facetsOfState } from '../src/renderer/src/lib/agent-state'
import { isWorking } from '../src/renderer/src/lib/who-is-idle'
import { providerIsYetToStart } from '../src/shared/agent-state'
import { answerOn } from './helpers/call-tool'
import { RecordingSink, fixtureProviderConfig } from './lib/host-fixture'
import {
  homesPerProfileUnder,
  hostsOverAScratchDatabase,
} from './lib/hosts-over-a-scratch-database'

/**
 * Once a person has picked a model, the next turn runs on it, whoever starts that turn. The pick
 * reads the provider's model list first; each case starts a turn while that read is still out.
 */

/** Only the list says which effort a model picked alone runs at. */
const ROWS: ModelChoice[] = ['fern-first', 'fern-large', 'fern-small'].map((id) => ({
  id,
  label: id,
  efforts: id === 'fern-first' ? [] : ['low', 'high'].map((level) => ({ id: level, label: level })),
  ...(id === 'fern-first' ? {} : { defaultEffort: 'low' }),
  ...(id === 'fern-first' ? { isDefault: true as const } : {}),
}))

const aMacrotask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const aFewMacrotasks = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn++) await aMacrotask()
}

describe('the turn after a model pick', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-next-turn-')
  const window = new RecordingSink('webContents:1')
  let root: string
  let host: RuntimeHost
  let listReads: number
  let holding: boolean
  let answerTheList: () => void
  let listAnswer: Promise<void>
  /** Each turn a provider took: its conversation there, its words and the model it ran on. */
  let turns: {
    readonly at: string
    readonly text: string
    readonly model: string | undefined
    readonly effort: string | undefined
  }[]
  let handles: FakeSessionHandle[]
  /** Each conversation's id at its provider, which a reopen keeps. */
  let nativeIds: Map<string, string>

  beforeEach(() => {
    root = scratch.folder('brobot2-next-turn-root-')
    listReads = 0
    holding = false
    listAnswer = new Promise((resolve) => (answerTheList = resolve))
    turns = []
    handles = []
    nativeIds = new Map()
    const send = FakeSessionHandle.prototype.send
    vi.spyOn(FakeSessionHandle.prototype, 'send').mockImplementation(async function (
      this: FakeSessionHandle,
      ...args
    ) {
      await send.apply(this, args)
      turns.push({
        at: this.ref?.sessionId ?? '',
        text: args[0],
        model: this.settings.model.effective,
        effort: this.settings.reasoningEffort.effective,
      })
    })
    class HeldCatalogue extends FakeRuntime {
      override async start(...args: Parameters<FakeRuntime['start']>) {
        const handle = await super.start(...args)
        handles.push(handle)
        return handle
      }
      override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
        await super.listModels(context)
        listReads++
        if (holding) await listAnswer
        return ROWS
      }
    }
    host = scratch.host({
      createRuntime: (provider: Provider) => new HeldCatalogue(provider),
      ...homesPerProfileUnder(() => scratch.dir),
      listProfiles: () => ['brobot', 'worker'],
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const start = async (profileId: string): Promise<string> => {
    const { sessionId } = await host.createSession(
      {
        provider: 'claude',
        profileId,
        cwd: root,
        approvalMode: 'auto',
        connectionId: 'claude:sign-in',
        model: 'fern-first',
      },
      window,
    )
    nativeIds.set(sessionId, handles.at(-1)!.ref.sessionId)
    return sessionId
  }

  /** A worker on `fern-first`, running or stopped, and the agent that writes to it. */
  const aWorker = async (state: 'running' | 'stopped') => {
    const agent = { slug: 'worker', displayName: null, provider: 'claude' as const }
    expect(scratch.store.createAgentIdentity(agent, { by: 'a-person' })).not.toBeNull()
    const other = await start('brobot')
    const worker = await start('worker')
    if (state === 'stopped') await host.close(worker, window)
    // The list is asked again, as after a restart, and does not answer yet.
    host.providerSetupCompleted('claude', 'install')
    await aFewMacrotasks()
    holding = true
    return { other, worker }
  }

  const pick = (sessionId: string, model: string) =>
    executeRuntimeCommand(host, window, {
      kind: 'setSessionSetting',
      sessionId,
      body: { kind: 'model', value: model },
    }) as Promise<SessionSettingChanged>

  /** The worker's turns that carry these words; what its giver hears about them is not one. */
  const turnsOf = (sessionId: string, words = 'the next words') => {
    const at = nativeIds.get(sessionId)
    return turns.filter((turn) => turn.at === at && turn.text.includes(words))
  }

  /** How each message held in a conversation ended, with the reason the row gives. */
  const endingsOf = (sessionId: string) =>
    scratch.store
      .events(sessionId)
      .flatMap(({ event }) =>
        event.type === 'message_unqueued'
          ? [{ text: event.text, reason: event.reason, detail: event.detail }]
          : [],
      )

  /** The other agent gives the worker work, naming a model or none. */
  const giveTo = (who: { other: string; worker: string }, brief: string, model?: string) =>
    answerOn(agentToolsFor(host, who.other), 'give_work', {
      to: who.worker,
      profile: 'worker',
      title: brief,
      brief,
      definition_of_done: 'Done.',
      ...(model === undefined ? {} : { model }),
    })

  /** What each sender does; every one of them starts a turn in the worker. */
  const SENDERS = {
    'a person’s message': ({ worker }: { worker: string }) =>
      host.send(worker, 'the next words', window),
    'a person’s queued message': ({ worker }: { worker: string }) =>
      host.queueMessage(worker, 'the next words', window),
    'a person’s Stop and send': ({ worker }: { worker: string }) =>
      host.sendInterrupting(worker, 'the next words', window),
    'an agent’s message': ({ other, worker }: { other: string; worker: string }) =>
      answerOn(agentToolsFor(host, other), 'message_agent', {
        agent: worker,
        text: 'the next words',
      }),
    'an agent’s give that names no model': ({ other, worker }: { other: string; worker: string }) =>
      giveTo({ other, worker }, 'the next words'),
  }

  describe.each(['running', 'stopped'] as const)('in a %s conversation', (state) => {
    it.each(Object.keys(SENDERS) as (keyof typeof SENDERS)[])(
      '%s runs on the picked model, once',
      async (sender) => {
        const who = await aWorker(state)
        const picked = pick(who.worker, 'fern-large')
        const sent = SENDERS[sender](who)
        await aFewMacrotasks()
        answerTheList()
        await Promise.all([picked, sent])
        await vi.waitFor(() => expect(turnsOf(who.worker)).not.toHaveLength(0))
        await aFewMacrotasks()
        expect(turnsOf(who.worker).map(({ model }) => model)).toEqual(['fern-large'])
        expect(scratch.store.findLive(who.worker)?.model).toBe('fern-large')
      },
    )

    it('a give that names a model runs on the model it names', async () => {
      const { other, worker } = await aWorker(state)
      const given = giveTo({ other, worker }, 'the next words', 'fern-small')
      await aFewMacrotasks()
      answerTheList()
      expect((await given).structured).toMatchObject({ outcome: 'ok' })
      await vi.waitFor(() => expect(turnsOf(worker)).not.toHaveLength(0))
      expect(turnsOf(worker).map(({ model }) => model)).toEqual(['fern-small'])
    })

    it('a give that names a model replaces a pick still on its way, and the pick answers so', async () => {
      const { other, worker } = await aWorker(state)
      const picked = pick(worker, 'fern-large')
      const given = giveTo({ other, worker }, 'the next words', 'fern-small')
      await aFewMacrotasks()
      answerTheList()
      expect((await given).structured).toMatchObject({ outcome: 'ok' })
      const { settings } = await picked
      await vi.waitFor(() => expect(turnsOf(worker)).not.toHaveLength(0))
      expect(turnsOf(worker).map(({ model }) => model)).toEqual(['fern-small'])
      expect(settings.pendingModel?.value ?? settings.model).toBe('fern-small')
      expect(scratch.store.findLive(worker)?.model).toBe('fern-small')
    })

    it('what waits runs on the newest of two picks, in the order it was sent', async () => {
      const { worker } = await aWorker(state)
      const first = pick(worker, 'fern-large')
      const one = host.send(worker, 'the next words, one', window)
      await aMacrotask()
      const second = pick(worker, 'fern-small')
      const two = host.send(worker, 'the next words, two', window)
      await aFewMacrotasks()
      answerTheList()
      await Promise.all([first, one, second, two])
      await vi.waitFor(() => expect(turnsOf(worker, 'two')).toHaveLength(1))
      expect(new Set(turnsOf(worker).map(({ model }) => model))).toEqual(new Set(['fern-small']))
      const said = turnsOf(worker)
        .map(({ text }) => text)
        .join('\n')
      expect(said.match(/the next words, (one|two)/g)).toEqual([
        'the next words, one',
        'the next words, two',
      ])
    })

    it('a refused pick gives a person’s words back unsent, and lets an agent’s go', async () => {
      const { other, worker } = await aWorker(state)
      vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockRejectedValue(
        new Error('That fictional model is not available.'),
      )
      const refused = expect(pick(worker, 'fern-large')).rejects.toThrow('is not available')
      const typed = host.send(worker, 'the next words, typed', window)
      const told = answerOn(agentToolsFor(host, other), 'message_agent', {
        agent: worker,
        text: 'the next words, told',
      })
      await aFewMacrotasks()
      answerTheList()
      await Promise.all([refused, typed, told])
      await vi.waitFor(() => expect(turnsOf(worker, 'told')).toHaveLength(1))
      await aFewMacrotasks()
      expect(turnsOf(worker, 'typed')).toEqual([])
      expect(turnsOf(worker, 'told').map(({ model }) => model)).toEqual(['fern-first'])
      expect(endingsOf(worker)).toContainEqual({
        text: 'the next words, typed',
        reason: 'abandoned',
        detail: expect.stringContaining('is not available') as string,
      })
      // The conversation keeps its model, and says the switch failed.
      expect(scratch.store.findLive(worker)?.model).toBe('fern-first')
      expect(scratch.store.events(worker).map(({ event }) => event)).toContainEqual(
        expect.objectContaining({
          type: 'error',
          presentation: { message: 'Couldn’t switch the model.' },
        }),
      )
    })
  })

  it('an effort picked after a model is what the next turn runs at', async () => {
    const { worker } = await aWorker('running')
    const model = pick(worker, 'fern-large')
    const effort = host.setSessionSetting(
      worker,
      { kind: 'reasoningEffort', effort: 'high' },
      window,
    )
    const sent = host.send(worker, 'the next words', window)
    await aFewMacrotasks()
    answerTheList()
    await Promise.all([model, effort, sent])
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(turnsOf(worker)[0]).toMatchObject({ model: 'fern-large', effort: 'high' })
    expect(scratch.store.findLive(worker)).toMatchObject({
      model: 'fern-large',
      reasoningEffort: 'high',
    })
  })

  /** The worker at work on a turn that ends only when stopped. */
  const aWorkerAtWork = async () => {
    const { worker } = await aWorker('running')
    const handle = handles.at(-1)!
    handle.holdNextTurn()
    await host.send(worker, 'the turn under way', window)
    await vi.waitFor(() => expect(handle.status()).toBe('working'))
    return { worker, handle }
  }

  it('a pick refused during a turn that is then stopped is no fault in that turn', async () => {
    const { worker, handle } = await aWorkerAtWork()
    vi.spyOn(handle, 'setModel').mockRejectedValue(new Error('That model is not available.'))
    answerTheList()
    await expect(pick(worker, 'fern-large')).rejects.toThrow('is not available')
    await host.interrupt(worker, window)
    await vi.waitFor(() => expect(handle.status()).toBe('idle'))
    await aFewMacrotasks()
    expect(scratch.store.lastEndedTurn(worker)?.how).toBe('it-was-stopped')
  })

  it.each(['the pick', 'the stop'] as const)(
    'Stop and send runs on the picked model when %s ends first',
    async (first) => {
      const { worker, handle } = await aWorkerAtWork()
      let stop = (): void => {}
      const stopping = new Promise<void>((resolve) => (stop = resolve))
      const interrupt = handle.interrupt.bind(handle)
      vi.spyOn(handle, 'interrupt').mockImplementation(async () => {
        await stopping
        await interrupt()
      })
      const picked = pick(worker, 'fern-large')
      const sent = host.sendInterrupting(worker, 'the next words', window)
      await aFewMacrotasks()
      if (first === 'the pick') answerTheList()
      else stop()
      await aFewMacrotasks()
      expect(turnsOf(worker)).toEqual([])
      answerTheList()
      stop()
      await Promise.all([picked, sent])
      await vi.waitFor(() => expect(turnsOf(worker)).not.toHaveLength(0))
      await aFewMacrotasks()
      expect(turnsOf(worker).map(({ model }) => model)).toEqual(['fern-large'])
    },
  )

  it.each(['model', 'effort'] as const)('says it waits for the %s switch', async (of) => {
    const { other, worker } = await aWorker('running')
    const picked =
      of === 'model'
        ? pick(worker, 'fern-large')
        : host.setSessionSetting(worker, { kind: 'reasoningEffort', effort: 'high' }, window)
    const told = answerOn(agentToolsFor(host, other), 'message_agent', {
      agent: worker,
      text: 'the next words',
    })
    await aFewMacrotasks()
    const looked = async () =>
      (await answerOn(agentToolsFor(host, other), 'get_agent_status', { agent: worker })).text
    expect(await looked()).toContain(`waiting for the ${of} switch`)
    const held = () => window.liveness.flatMap(({ queued }) => queued ?? [])
    expect(held().at(-1)).toMatchObject({ text: 'the next words', waitsForAPick: of })
    answerTheList()
    await Promise.all([picked, told])
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(await looked()).not.toContain('waiting for the')
  })

  it.each(['running', 'stopped'] as const)(
    'an ordinary turn asks its provider nothing, on a model and an effort it no longer offers (%s)',
    async (state) => {
      const { worker } = await aWorker('stopped')
      scratch.store.setModel(worker, 'fern-withdrawn')
      scratch.store.setReasoningEffort(worker, 'an effort no longer offered')
      answerTheList()
      const setModel = vi.spyOn(FakeSessionHandle.prototype, 'setModel')
      // As Claude, which starts without an effort it does not know, and refuses to be given it.
      const setEffort = vi
        .spyOn(FakeSessionHandle.prototype, 'setReasoningEffort')
        .mockRejectedValue(new Error('this provider does not offer that effort'))
      if (state === 'running') await host.send(worker, 'the words before', window)
      await host.send(worker, 'the next words', window)
      await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
      expect(turnsOf(worker)[0]?.model).toBe('fern-withdrawn')
      expect(setModel).not.toHaveBeenCalled()
      expect(setEffort).not.toHaveBeenCalled()
    },
  )

  it('a second pick frees what waits behind one that is never answered', async () => {
    const { worker } = await aWorker('running')
    const setModel = FakeSessionHandle.prototype.setModel
    vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockImplementation(function (
      this: FakeSessionHandle,
      model,
    ) {
      const taken = setModel.call(this, model)
      return model === 'fern-large' ? new Promise(() => {}) : taken
    })
    answerTheList()
    void pick(worker, 'fern-large')
    const sent = host.send(worker, 'the next words', window)
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    await pick(worker, 'fern-first')
    await sent
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    await aFewMacrotasks()
    expect(turnsOf(worker).map(({ model }) => model)).toEqual(['fern-first'])
  })

  /** The provider never answers being given `fern-large`; every other model it takes at once. */
  const oneModelNeverAnswers = () => {
    const setModel = FakeSessionHandle.prototype.setModel
    vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockImplementation(function (
      this: FakeSessionHandle,
      model,
    ) {
      const taken = setModel.call(this, model)
      return model === 'fern-large' ? new Promise(() => {}) : taken
    })
    answerTheList()
  }

  it('an effort picked after a model that is never answered does not wait past the next model', async () => {
    const { worker } = await aWorker('running')
    oneModelNeverAnswers()
    void pick(worker, 'fern-large')
    void host.setSessionSetting(worker, { kind: 'reasoningEffort', effort: 'high' }, window)
    const sent = host.send(worker, 'the next words', window)
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    await Promise.all([pick(worker, 'fern-small'), sent])
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(turnsOf(worker)[0]?.model).toBe('fern-small')
  })

  it('a compaction behind a pick that is never answered goes after the next one, then the words', async () => {
    const { worker } = await aWorker('running')
    oneModelNeverAnswers()
    void pick(worker, 'fern-large')
    const compacted = host.compactForAPerson(worker)
    const sent = host.send(worker, 'the next words', window)
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    await Promise.all([pick(worker, 'fern-small'), compacted, sent])
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(turnsOf(worker)[0]?.model).toBe('fern-small')
  })

  it('a give that reaches nobody leaves the pick it would have replaced', async () => {
    const { other, worker } = await aWorker('running')
    const send = vi.mocked(FakeSessionHandle.prototype.send)
    const sends = send.getMockImplementation()!
    send.mockImplementation(async function (this: FakeSessionHandle, ...args) {
      if (args[0].includes('work that is not taken'))
        throw new Error('The fictional program ended.')
      return sends.apply(this, args)
    })
    const setModel = FakeSessionHandle.prototype.setModel
    let answerThePick = (): void => {}
    const asked = new Promise<void>((resolve) => (answerThePick = resolve))
    vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockImplementation(function (
      this: FakeSessionHandle,
      model,
    ) {
      return model === 'fern-large'
        ? asked.then(() => setModel.call(this, model))
        : setModel.call(this, model)
    })
    answerTheList()
    const picked = pick(worker, 'fern-large')
    await aFewMacrotasks()
    const given = await giveTo({ other, worker }, 'work that is not taken', 'fern-small')
    expect(given.structured, given.text).not.toMatchObject({ outcome: 'ok' })
    const sent = host.send(worker, 'the next words', window)
    const compacted = host.compactForAPerson(worker)
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    answerThePick()
    await Promise.all([picked, sent, compacted])
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(turnsOf(worker)[0]?.model).toBe('fern-large')
    expect(scratch.store.findLive(worker)?.model).toBe('fern-large')
  })

  it('a give its conversation’s program is out of reach of leaves the saved model as it was', async () => {
    const { other, worker } = await aWorker('running')
    const outOfReach = new Error('The fictional link was lost.')
    vi.spyOn(FakeSessionHandle.prototype, 'setModel').mockRejectedValue(outOfReach)
    vi.mocked(FakeSessionHandle.prototype.send).mockRejectedValue(outOfReach)
    answerTheList()
    // Saved by an earlier give, and never heard by the program.
    scratch.store.setModel(worker, 'fern-large')
    const given = await giveTo({ other, worker }, 'work that is not taken', 'fern-small')
    expect(given.structured, given.text).not.toMatchObject({ outcome: 'ok' })
    expect(scratch.store.findLive(worker)?.model).toBe('fern-large')
  })

  it('a give naming what the program holds is saved over what an earlier give named', async () => {
    const { other, worker } = await aWorker('running')
    // Saved by an earlier give, and never heard by the program.
    scratch.store.setModel(worker, 'fern-large')
    answerTheList()
    const given = await giveTo({ other, worker }, 'the next words', 'fern-first')
    expect(given.structured, given.text).toMatchObject({ outcome: 'ok' })
    await vi.waitFor(() => expect(turnsOf(worker)).toHaveLength(1))
    expect(turnsOf(worker)[0]?.model).toBe('fern-first')
    expect(scratch.store.findLive(worker)?.model).toBe('fern-first')
  })

  it('a compaction waits for the pick', async () => {
    const { worker } = await aWorker('running')
    const handle = handles.at(-1)!
    const ranOn: (string | undefined)[] = []
    handle.compact = () => {
      ranOn.push(handle.settings.model.requested)
      return Promise.resolve({ compacted: true })
    }
    const picked = pick(worker, 'fern-large')
    const compacted = host.compactForAPerson(worker)
    await aFewMacrotasks()
    expect(ranOn).toEqual([])
    answerTheList()
    await Promise.all([picked, compacted])
    expect(ranOn).toEqual(['fern-large'])
  })

  it('the go-ahead on a plan waits for the pick', async () => {
    const { worker } = await aWorker('running')
    await host.setSessionSetting(worker, { kind: 'planMode', on: true }, window)
    const picked = pick(worker, 'fern-large')
    const goAhead = host.endPlanMode(worker, window, 'the next words')
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    answerTheList()
    await Promise.all([picked, goAhead])
    await vi.waitFor(() => expect(turnsOf(worker)).not.toHaveLength(0))
    await aFewMacrotasks()
    expect(turnsOf(worker).map(({ model }) => model)).toEqual(['fern-large'])
  })

  it('a message still waiting at a quit is not sent on the old model', async () => {
    const { worker } = await aWorker('running')
    const picked = pick(worker, 'fern-large')
    const sent = host.send(worker, 'the next words', window)
    await aFewMacrotasks()
    const recorded = host.recordOpenForQuit()
    answerTheList()
    await Promise.all([picked, sent, recorded])
    await aFewMacrotasks()
    expect(turnsOf(worker)).toEqual([])
    expect(scratch.store.findLive(worker)?.model).toBe('fern-large')
    expect(scratch.store.messagesWaitingIn(worker).map(({ text }) => text)).toEqual([
      'the next words',
    ])
  })

  it('reads the list for the pick', async () => {
    const { worker } = await aWorker('running')
    const before = listReads
    const picked = pick(worker, 'fern-large')
    await aFewMacrotasks()
    expect(listReads).toBe(before + 1)
    answerTheList()
    await picked
  })
})

it('held words name a pick of another connection too, and a running turn before either', () => {
  const picked = { connectionId: 'fictional:key', model: 'fern-large', effort: null }
  const held = (status: 'idle' | 'working') =>
    whatHeldWordsWaitFor({ handle: { status: () => status }, nextConnectionPick: () => picked })
  expect(held('idle')).toBe('model')
  expect(held('working')).toBeNull()
})

it('a conversation waiting for a pick says so in its header, works on nothing, and takes a Send', () => {
  const state = { is: 'active', waitingForAPick: 'model' } as const
  const header = useHeaderStanding({ facets: facetsOfState(state), state } as never)
  expect(header.statusLabel.value).toBe('Waiting for the model switch')
  expect(isWorking(state)).toBe(false)
  expect(isWorking({ is: 'active' })).toBe(true)
  expect(providerIsYetToStart('idle', state)).toBe(false)
  expect(providerIsYetToStart('idle', { is: 'active' })).toBe(true)
})
