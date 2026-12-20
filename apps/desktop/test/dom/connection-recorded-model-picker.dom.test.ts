import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import type { AuthState } from '../../src/shared/runtime-ipc'
import type {
  SessionSettingsDisclosure,
  WhatAPickBecame,
} from '../../src/shared/model-choice-contracts'
import { theList } from '../../src/shared/model-choice'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { type PickedModel } from '../../src/renderer/src/lib/model-lists'
import { useConversationModelPick } from '../../src/renderer/src/composables/useConversationModelPick'
import ModelPicker from '../../src/renderer/src/components/ModelPicker.vue'
import { META, mount } from './harness'
import { connectionKindFixtures } from '../../look/fixtures/connection-reads'
import {
  providerLaunchFixture,
  settleProviderLaunch as settle,
  offered,
} from './provider-launch.fixture'

providerLaunchFixture()
const idOf = (provider: Provider, endpoint: 'a' | 'b') =>
  `fictional-${provider}-endpoint-${endpoint}`
const modelOf = (provider: Provider, endpoint: string) => `fictional-${provider}-${endpoint}-model`

async function fixture(
  provider: Provider,
  connectionId?: string,
  fixed = false,
  nextConnection?: SessionSettingsDisclosure['nextConnection'],
  currentPendingEffort?: string,
  recordedAuth?: AuthState,
  noListWhileUnusable = false,
  /** Whether endpoint A takes a key, rather than signing in. */
  keyed = false,
) {
  const local = desktopClient(
    () => window.api.runtime,
    () => undefined,
  )
  const read = vi.fn<ClientProviderApi['providerLaunchChoices']>(
    async (input): Promise<ProviderLaunchChoices> => {
      expect(input.provider).toBe(provider)
      const endpoint =
        input.connectionId === idOf(provider, 'a')
          ? 'a'
          : input.connectionId === idOf(provider, 'b')
            ? 'b'
            : 'legacy'
      const model = modelOf(provider, endpoint)
      // Each reply is its own copy, as one that crossed the wire is.
      const said = recordedAuth && { ...recordedAuth }
      return {
        list: {
          provider,
          notAsked:
            noListWhileUnusable && said && said.state !== 'usable'
              ? { ok: false, reason: 'refused', detail: 'Fictional models were not read.' }
              : null,
          standIn: null,
          lastPicked: null,
          startsOn: { model, effort: 'low', from: 'the-providers-default' },
          models: theList(
            [
              {
                id: model,
                label: model,
                efforts: [
                  { id: 'low', label: 'low' },
                  ...(currentPendingEffort === undefined ? [] : [{ id: 'high', label: 'high' }]),
                ],
                defaultEffort: 'low',
              },
            ],
            [],
          ),
        },
        auth:
          endpoint === 'a' && said ? said : { state: 'usable', login: 'account', expiresAt: null },
        ready:
          endpoint !== 'a' || recordedAuth === undefined || recordedAuth.state === 'usable'
            ? true
            : recordedAuth.state === 'unknown'
              ? null
              : false,
        defaultConnectionId: input.connectionId ?? idOf(provider, 'b'),
        defaultModel: { model, effort: 'low' },
        defaultModelToSend: null,
        connections: offered(
          (['a', 'b'] as const).map<ProviderConnection>((endpoint) => ({
            provider,
            id: idOf(provider, endpoint),
            name: `Fictional endpoint ${endpoint}`,
            authMethod: keyed && endpoint === 'a' ? 'api-key' : 'sign-in',
            credentialSource: keyed && endpoint === 'a' ? 'provider-api-key' : 'provider-sign-in',
            enabled: true,
          })),
        )
          .filter(
            (row) =>
              recordedAuth === undefined ||
              keyed ||
              row.id !== idOf(provider, 'a') ||
              endpoint === 'a',
          )
          .map((row) => (row.id === idOf(provider, 'a') && said ? { ...row, auth: said } : row)),
      }
    },
  )
  const api = {
    ...local,
    // A signed-out connection reads by its kind: endpoint A is the one that signs in.
    connectionKinds: async () =>
      connectionKindFixtures(provider).map((kind) =>
        kind.fields.length === 0
          ? { ...kind, connectionId: idOf(provider, keyed ? 'b' : 'a') }
          : kind,
      ),
    providerLaunchChoices: read,
    resolveProviderLaunch: async (input: Parameters<typeof local.resolveProviderLaunch>[0]) => ({
      provider,
      pickerProvider: provider,
      connectionId: input.askedConnectionId ?? idOf(provider, 'b'),
      readiness: [{ provider, ready: true }],
    }),
  }
  const lists = createModelLists(() => api)
  await lists.read(provider, 'fern')
  const meta = {
    ...META,
    provider,
    profileId: 'fern',
    settingsFixed: fixed,
    settings: {
      ...META.settings,
      model: null,
      reasoningEffort: null,
      ...(nextConnection === undefined ? {} : { nextConnection }),
      // The pair the host says the next message runs on.
      ...(nextConnection?.model == null
        ? {}
        : {
            nextPick: {
              model: nextConnection.model,
              effort: nextConnection.effort,
              connectionId: nextConnection.connectionId,
            },
          }),
      ...(currentPendingEffort === undefined
        ? {}
        : { pendingReasoningEffort: { value: currentPendingEffort } }),
    },
    ...(connectionId === undefined ? {} : { connectionId }),
  }
  const take = vi.fn<(pick: PickedModel) => Promise<WhatAPickBecame>>(async () => ({
    theLastPick: true,
  }))
  const frame = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, api)
      const picked = useConversationModelPick({
        session: () => meta,
        providerName: (provider) => provider,
        pickModel: () => take,
        capabilities: () => null,
      })
      return () =>
        picked.picker.value === null ? null : h(ModelPicker, { ...picked.picker.value, lists })
    },
  })
  const m = mount(frame, {})
  await settle()
  m.q('model-picker-face').click()
  await settle()
  return { m, read, take }
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: the real conversation picker carries stored A with no model and never follows fresh default B`, async () => {
    const f = await fixture(provider, idOf(provider, 'a'), false, undefined, undefined, {
      state: 'unknown',
      reason: "Couldn't check the sign-in.",
    })
    expect(f.m.q('model-picker-connection-status').textContent).toBe("Couldn't check")
    expect(f.m.q('model-picker-panel').textContent).not.toContain('Checking…')
    expect(f.m.q('model-picker-panel').textContent).not.toContain('Not set up')
    expect(f.read).toHaveBeenCalledWith({
      provider,
      profileId: 'fern',
      connectionId: idOf(provider, 'a'),
    })
    expect(f.read.mock.calls.every(([input]) => input.connectionId !== idOf(provider, 'b'))).toBe(
      true,
    )
    expect(f.m.all('model-picker-connection')).toHaveLength(2)
    expect(
      f.m
        .all('model-picker-connection')
        .find((row) => row.querySelector<HTMLInputElement>('input')!.checked)?.dataset.connection,
    ).toBe(idOf(provider, 'a'))
    expect(f.m.all('model-picker-row').map((row) => row.dataset.model)).toEqual([
      modelOf(provider, 'a'),
    ])
    f.m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    f.m.q('model-picker-take').click()
    await settle()
    expect(f.take).toHaveBeenCalledExactlyOnceWith({
      provider,
      connectionId: idOf(provider, 'a'),
      model: modelOf(provider, 'a'),
      effort: 'low',
    })
  })
  it(`${provider}: an opaque recorded ID is shown without borrowing a known connection`, async () => {
    const id = `fictional-${provider}-opaque`
    const f = await fixture(provider, id)
    expect(f.m.all('model-picker-connection')).toHaveLength(2)
    expect(f.m.q('model-picker-recorded-connection').textContent).toContain(id)
    expect(f.m.q('model-picker-recorded-connection').textContent).not.toContain(
      'Fictional endpoint',
    )
    expect(f.read.mock.calls.every(([input]) => input.connectionId !== idOf(provider, 'b'))).toBe(
      true,
    )
    expect(f.take).not.toHaveBeenCalled()
  })
  it(`${provider}: a legacy NULL conversation still omits identity and ignores the fresh default B`, async () => {
    const f = await fixture(provider)
    expect(f.read.mock.calls.every(([input]) => input.connectionId === undefined)).toBe(true)
    expect(f.m.all('model-picker-connection')).toHaveLength(2)
    expect(f.m.q('model-picker-recorded-connection').textContent).toContain(
      'Connection not recorded',
    )
    expect(f.m.q('model-picker-recorded-connection').textContent).not.toContain('endpoint b')
    expect(f.m.all('model-picker-row').map((row) => row.dataset.model)).toEqual([
      modelOf(provider, 'legacy'),
    ])
    f.m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    f.m.q('model-picker-take').click()
    await settle()
    expect(f.take).toHaveBeenCalledExactlyOnceWith({
      provider,
      model: modelOf(provider, 'legacy'),
      effort: 'low',
    })
  })
}

for (const provider of ['claude', 'codex'] as const) {
  it(`v4 ${provider}: a fixed recorded view can choose a connection for its next message`, async () => {
    const f = await fixture(provider, idOf(provider, 'a'), true, undefined, undefined, {
      state: 'absent',
      reason: 'No fictional login.',
      why: 'no-login',
    })
    expect(f.m.all('model-picker-providers')).toHaveLength(0)
    expect(f.m.all('model-picker-connection')).toHaveLength(2)
    const other = f.m
      .all('model-picker-connection')
      .find((row) => row.dataset.connection === idOf(provider, 'b'))!
    other.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    expect(f.read).toHaveBeenLastCalledWith({
      provider,
      profileId: 'fern',
      connectionId: idOf(provider, 'b'),
    })
    const recorded = f.m
      .all('model-picker-connection')
      .find((row) => row.dataset.connection === idOf(provider, 'a'))
    expect(recorded, 'the recorded connection stays offered after selecting another').toBeDefined()
    expect(recorded!.textContent).toContain('Needs sign-in')
    recorded!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    expect(f.m.all('model-picker-row').map((row) => row.dataset.model)).toEqual([
      modelOf(provider, 'a'),
    ])
    expect((f.m.q('model-picker-take') as HTMLButtonElement).disabled).toBe(false)
    expect(f.m.q('model-picker-panel').textContent).not.toContain('Not set up')
    f.m
      .all('model-picker-connection')
      .find((row) => row.dataset.connection === idOf(provider, 'b'))!
      .querySelector<HTMLInputElement>('input')!
      .click()
    await settle()
    const take = f.m.q('model-picker-take') as HTMLButtonElement
    expect(take.disabled, f.m.q('model-picker-panel').innerHTML).toBe(false)
    take.click()
    await settle()
    expect(f.take).toHaveBeenCalledExactlyOnceWith({
      provider,
      connectionId: idOf(provider, 'b'),
      model: modelOf(provider, 'b'),
      effort: 'low',
    })
    f.m.q('model-picker-face').click()
    await settle()
    expect(f.m.q('model-picker-panel')).not.toBeNull()
  })
}

for (const provider of ['claude', 'codex'] as const) {
  for (const currentPendingEffort of [undefined, 'high'] as const) {
    it(`v4 ${provider}: reopening keeps the NEXT tuple with CURRENT pending ${currentPendingEffort ?? 'none'}`, async () => {
      const f = await fixture(
        provider,
        idOf(provider, 'a'),
        true,
        {
          connectionId: idOf(provider, 'b'),
          model: modelOf(provider, 'b'),
          effort: 'low',
        },
        currentPendingEffort,
      )
      const checked = f.m
        .all('model-picker-connection')
        .find((row) => row.querySelector<HTMLInputElement>('input')!.checked)
      expect(checked?.dataset.connection).toBe(idOf(provider, 'b'))
      expect(f.m.all('model-picker-row').map((row) => row.dataset.model)).toEqual([
        modelOf(provider, 'b'),
      ])
      const selected = f.m
        .all('model-picker-effort')
        .find((row) => row.querySelector<HTMLInputElement>('input')!.checked)
      expect(selected?.textContent).toContain('low')
      f.m.q('model-picker-take').click()
      await settle()
      expect(f.take).toHaveBeenCalledExactlyOnceWith({
        provider,
        connectionId: idOf(provider, 'b'),
        model: modelOf(provider, 'b'),
        effort: 'low',
      })
    })
  }
}

for (const provider of ['claude', 'codex'] as const) {
  it.each([false, true])(
    `${provider}: opening the picker again reads that connection alone (no list: %s)`,
    async (noList) => {
      const auth: AuthState = { state: 'unknown', reason: "Couldn't check the sign-in." }
      const a = idOf(provider, 'a')
      const f = await fixture(provider, a, false, undefined, undefined, auth, noList)
      expect(f.m.q('model-picker-connection-status').textContent).toBe("Couldn't check")
      f.m.q('model-picker-face').click()
      await settle()
      Object.assign(auth, { state: 'usable', login: 'account', expiresAt: null, reason: undefined })
      const before = f.read.mock.calls.length
      f.m.q('model-picker-face').click()
      await settle()
      expect(f.m.q('model-picker-connection-status').textContent).toBe('Ready')
      const again = f.read.mock.calls.slice(before)
      expect(again.length).toBeGreaterThan(0)
      expect(again.every(([input]) => input.connectionId === a)).toBe(true)
    },
  )
}

for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: each connection's status is the Providers page's pill, green when Ready and outlined otherwise`, async () => {
    const auth: AuthState = { state: 'unknown', reason: "Couldn't check the sign-in." }
    const f = await fixture(provider, idOf(provider, 'a'), false, undefined, undefined, auth)
    const pills = f.m.all('model-picker-connection-status').map((pill) => ({
      said: pill.textContent,
      pill: pill.classList.contains('standing'),
      green: pill.classList.contains('ready'),
    }))
    expect(pills).toHaveLength(2)
    expect(pills.every((one) => one.pill)).toBe(true)
    expect(pills.map((one) => [one.said, one.green]).sort()).toEqual([
      ["Couldn't check", false],
      ['Ready', true],
    ])
  })
}

// A refused key causes no read: the read checks every connection of the provider, so it would reach
// the others, whether the picker is on the ready sign-in beside the key or on the key itself.
for (const provider of ['claude', 'codex'] as const) {
  it.each(['b', 'a'] as const)(
    `${provider}: opening again asks nothing for a refused key (picker on %s)`,
    async (on) => {
      const auth: AuthState = { state: 'stale', reason: 'Key refused.' }
      const f = await fixture(
        provider,
        idOf(provider, on),
        false,
        undefined,
        undefined,
        auth,
        false,
        true,
      )
      f.m.q('model-picker-face').click()
      await settle()
      const before = f.read.mock.calls.length
      f.m.q('model-picker-face').click()
      await settle()
      expect(f.read.mock.calls.length - before).toBe(0)
    },
  )
}

// The picker stays open with the sign-in still unusable: what its one read brings back starts no
// other.
for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: one opening asks about an unusable sign-in once`, async () => {
    const auth: AuthState = { state: 'absent', reason: 'Fictional sign-in could not be renewed.' }
    const f = await fixture(provider, idOf(provider, 'a'), false, undefined, undefined, auth)
    f.m.q('model-picker-face').click()
    await settle()
    const before = f.read.mock.calls.length
    f.m.q('model-picker-face').click()
    for (let turns = 0; turns < 10; turns++) await settle()
    expect(f.read.mock.calls.length - before).toBe(1)
  })
}

// A conversation keeps its machine: its picker says how to use another one, when another exists.
const ANOTHER_MACHINE = 'To use another machine, start a new conversation.'
const recorded = (provider: Provider, sshHost?: string): ProviderConnection[] => [
  ...(['a', 'b'] as const).map<ProviderConnection>((endpoint) => ({
    provider,
    id: idOf(provider, endpoint),
    name: `Fictional endpoint ${endpoint}`,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  })),
  ...(sshHost === undefined
    ? []
    : [
        {
          provider,
          id: `fictional-${provider}-server`,
          name: 'Build box',
          authMethod: 'sign-in' as const,
          credentialSource: 'provider-sign-in' as const,
          sshHost,
          enabled: true,
        },
      ]),
]
for (const provider of ['claude', 'codex'] as const) {
  it(`${provider}: a conversation's picker says another machine needs a new conversation`, async () => {
    window.api.runtime.providerConnections = async () => recorded(provider, 'build-box')
    const f = await fixture(provider, idOf(provider, 'a'))
    expect(f.m.q('model-picker-note').textContent?.trim()).toBe(ANOTHER_MACHINE)
  })
  it(`${provider}: with no other machine, the picker says nothing about one`, async () => {
    window.api.runtime.providerConnections = async () => recorded(provider)
    const f = await fixture(provider, idOf(provider, 'a'))
    expect(f.m.all('model-picker-note')).toHaveLength(0)
  })
}
