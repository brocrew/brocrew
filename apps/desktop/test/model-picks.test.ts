import { describe, expect, it } from 'vitest'
import type { ModelChoice } from '@brobot2/runtime'
import type { SessionSettingsDisclosure } from '../src/shared/model-choice-contracts'
import type { TheListAsked } from '../src/main/models/model-rails'
import {
  ModelPicks,
  whatALaunchKeeps,
  withTheNextPick,
  type ALaunch,
  type PickCatalogues,
} from '../src/main/models/model-picks'

/** The one owner of how a model and an effort are picked: its rules, without a host. */

const RUNNING: Omit<SessionSettingsDisclosure, 'nextPick'> = {
  model: 'opus',
  pendingModel: null,
  reasoningEffort: 'high',
  pendingReasoningEffort: null,
  planMode: false,
  pendingPlanMode: null,
}

describe('the pair the next message runs on', () => {
  it('is absent while nothing waits', () => {
    expect(withTheNextPick(RUNNING).nextPick).toBeUndefined()
  })

  it('is the queued model with the effort it keeps', () => {
    expect(withTheNextPick({ ...RUNNING, pendingModel: { value: 'sonnet' } }).nextPick).toEqual({
      model: 'sonnet',
      effort: 'high',
    })
  })

  it('is the queued effort on the running model, and none where the queued effort is unnamed', () => {
    expect(
      withTheNextPick({ ...RUNNING, pendingReasoningEffort: { value: 'low' } }).nextPick,
    ).toEqual({ model: 'opus', effort: 'low' })
    expect(
      withTheNextPick({ ...RUNNING, pendingReasoningEffort: { value: undefined } }).nextPick,
    ).toEqual({ model: 'opus', effort: null })
  })

  it('has the running model stand in for a queued default with no name', () => {
    expect(withTheNextPick({ ...RUNNING, pendingModel: { value: undefined } }).nextPick).toEqual({
      model: 'opus',
      effort: 'high',
    })
  })

  it('is a pick on another connection, with that connection', () => {
    const nextConnection = { connectionId: 'claude:api-key', model: 'haiku', effort: 'low' }
    expect(
      withTheNextPick({ ...RUNNING, pendingModel: { value: 'sonnet' }, nextConnection }).nextPick,
    ).toEqual({ model: 'haiku', effort: 'low', connectionId: 'claude:api-key' })
  })

  it('is absent when what waits has no model to name', () => {
    expect(
      withTheNextPick({ ...RUNNING, model: null, pendingModel: { value: undefined } }).nextPick,
    ).toBeUndefined()
  })
})

describe('what a pick of a model names', () => {
  const row = (id: string): ModelChoice => ({
    id,
    label: id,
    efforts: ['low', 'high'].map((level) => ({ id: level, label: level })),
    defaultEffort: 'low',
  })
  const list = { rows: [row('opus'), row('sonnet')], notAsked: null } as unknown as TheListAsked
  // A named model and effort ask the catalogues nothing.
  const picks = new ModelPicks(
    {} as PickCatalogues,
    () => 0,
    () => {},
    String,
  )

  it('takes the effort the person named with the model', () => {
    expect(
      picks.whatAPickNames(
        { kind: 'model', model: 'sonnet', effort: 'high' },
        list,
        'claude',
        [],
        { model: 'opus', effort: 'low' },
        undefined,
      ),
    ).toEqual({ kind: 'model', model: 'sonnet', effort: 'high', aNewEffort: true })
  })

  it('keeps an effort the person named that it already runs at, not marked new', () => {
    expect(
      picks.whatAPickNames(
        { kind: 'model', model: 'sonnet', effort: 'low', connectionId: 'claude:api-key' },
        list,
        'claude',
        [],
        { model: 'opus', effort: 'low' },
        'claude:api-key',
      ),
    ).toEqual({ kind: 'model', model: 'sonnet', effort: 'low', connectionId: 'claude:api-key' })
  })
})

describe('an effort named with a model is new only against what the model alone runs at', () => {
  const row = (id: string, efforts: string[]): ModelChoice => ({
    id,
    label: id,
    efforts: efforts.map((level) => ({ id: level, label: level })),
    defaultEffort: 'low',
  })
  const list = {
    rows: [row('opus', ['low', 'high']), row('haiku', ['low'])],
    notAsked: null,
  } as unknown as TheListAsked
  const picks = new ModelPicks(
    {} as PickCatalogues,
    () => 0,
    () => {},
    String,
  )
  const named = (model: string) =>
    picks.whatAPickNames(
      { kind: 'model', model, effort: 'low' },
      list,
      'claude',
      [],
      { model: 'opus', effort: 'high' },
      undefined,
    )

  it('is not new where the model alone would fall back to it', () => {
    expect(named('haiku')).toEqual({ kind: 'model', model: 'haiku', effort: 'low' })
  })

  it('is new where the model alone would keep the one it ran at', () => {
    expect(named('opus')).toEqual({
      kind: 'model',
      model: 'opus',
      effort: 'low',
      aNewEffort: true,
    })
  })
})

describe('what a launch keeps as the last pick', () => {
  const conversation = (model: string | undefined): ALaunch => ({
    kind: 'conversation',
    asked: model === undefined ? {} : { model },
    started: {
      provider: 'claude',
      profileId: 'brobot',
      connectionId: 'claude:sign-in',
      settings: { model: 'opus', reasoningEffort: 'high' },
    },
  })

  it('keeps a conversation a person launched on a named model', () => {
    expect(whatALaunchKeeps(true, conversation('opus'))).toEqual({
      provider: 'claude',
      profileId: 'brobot',
      pair: { model: 'opus', effort: 'high' },
      connectionId: 'claude:sign-in',
    })
    expect(whatALaunchKeeps(false, conversation('opus'))).toBeNull()
    expect(whatALaunchKeeps(true, conversation(undefined))).toBeNull()
  })

  it('keeps nothing of a conversation the person’s assistant started', () => {
    const started = conversation('opus')
    expect(
      whatALaunchKeeps(true, {
        ...started,
        asked: { model: 'opus', passedOnBy: 'sess_assistant' },
      } as ALaunch),
    ).toBeNull()
  })

  it('keeps only a service with its connection and model', () => {
    const agent = (asked: Extract<ALaunch, { kind: 'agent' }>['asked']): ALaunch => ({
      kind: 'agent',
      asked,
      started: { provider: 'claude' },
    })
    const named = { connectionId: 'claude:sign-in', model: 'opus' }
    expect(whatALaunchKeeps(true, agent({ asAService: true, ...named }))?.pair).toEqual({
      model: 'opus',
      effort: null,
    })
    expect(whatALaunchKeeps(true, agent(named))).toBeNull()
    expect(whatALaunchKeeps(true, agent({ asAService: true, model: 'opus' }))).toBeNull()
    expect(whatALaunchKeeps(false, agent({ asAService: true, ...named }))).toBeNull()
  })
})

describe('a last pick kept is said as its provider’s models moving', () => {
  it('names the provider whose last pick moved, and nothing about the agents', async () => {
    const opus: ModelChoice = { id: 'opus', label: 'opus', efforts: [] }
    const recorded: string[] = []
    const moved: string[] = []
    const catalogues = {
      pickedOn: (provider: string, connectionId?: string) => connectionId ?? `${provider}:sign-in`,
      theListFor: async () => ({ rows: [opus], notAsked: null }),
      writes: {
        recordLastPick: async (on: string) => {
          recorded.push(on)
        },
      },
    } as unknown as PickCatalogues
    const picks = new ModelPicks(
      catalogues,
      () => 0,
      (provider) => moved.push(provider),
      String,
    )
    await picks.aPersonLaunchedOn('claude', 'default', { model: 'opus', effort: null })
    expect(recorded).toEqual(['claude:sign-in'])
    expect(moved).toEqual(['claude'])
  })
})
