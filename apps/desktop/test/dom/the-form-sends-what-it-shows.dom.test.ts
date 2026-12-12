import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide } from 'vue'
import type { Provider } from '../../src/shared/runtime-ipc'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { asClient, desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { mount } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'

const FABLE = 'fable' as Provider
const CONNECTION = 'fable:sign-in'
providerLaunchFixture()

/** A provider that marks one row its default, with no last pick named anywhere. */
function answer(provider: Provider): ProviderLaunchChoices {
  return {
    list: {
      provider,
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: null,
      models: [
        {
          id: 'fictional-first',
          label: 'First',
          efforts: [{ id: 'low', label: 'low' }],
          defaultEffort: 'low',
          isDefault: true,
          addedBy: 'the-provider',
        },
        { id: 'fictional-second', label: 'Second', efforts: [], addedBy: 'the-provider' },
      ],
    },
    auth: { state: 'usable', login: 'account', expiresAt: null },
    ready: true,
    defaultConnectionId: CONNECTION,
    defaultModel: { model: 'fictional-first', effort: 'low' },
    defaultModelToSend: null,
  }
}

async function started(team: { profileId: string; name: string } | undefined) {
  const read = vi.fn<ClientProviderApi['providerLaunchChoices']>(async ({ provider }) =>
    answer(provider),
  )
  const api: ClientProviderApi = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    providerLaunchChoices: read,
  }
  const lists = createModelLists(() => api)
  await lists.read(FABLE, team?.profileId)
  const start = vi.fn()
  const handing = createAttachmentBook().handing(draftKey('fictional-new-conversation'))
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        return () =>
          h(NewConversation, {
            busy: false,
            error: null,
            draft: 'Read the fictional draft.',
            handing,
            defaultProvider: FABLE,
            providerReadiness: { [FABLE]: true },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            capabilities: null,
            choices: { ...NO_LAUNCH_CHOICES },
            lists,
            ...(team === undefined ? {} : { team }),
            onStart: start,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  expect(m.q('model-picker-face').textContent).toContain('fictional-first')
  m.q('send-prompt').click()
  await settle()
  expect(start).toHaveBeenCalledTimes(1)
  return start.mock.calls[0]?.[0]
}

it('a front door nobody touched sends provider, connection, model and effort', async () => {
  expect(await started(undefined)).toMatchObject({
    provider: FABLE,
    connectionId: CONNECTION,
    model: 'fictional-first',
    reasoningEffort: 'low',
  })
})

it('the form for starting as an agent sends them too, and shows the model it sends', async () => {
  expect(await started({ profileId: 'draft-reader', name: 'Draft Reader' })).toMatchObject({
    profileId: 'draft-reader',
    provider: FABLE,
    connectionId: CONNECTION,
    model: 'fictional-first',
    reasoningEffort: 'low',
  })
})
