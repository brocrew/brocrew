import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import type { Mounted } from './harness'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import { createModelLists } from '../lib/model-lists-fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import {
  mountNewConversation,
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
  typeInto,
} from './provider-launch.fixture'

providerLaunchFixture()

const SUBSCRIPTION = 'codex:sign-in'
const SERVER = 'codex:fictional-server'

const row = (id: string, host?: string): ProviderConnection => ({
  id,
  provider: 'codex',
  name: id,
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  ...(host === undefined ? {} : { sshHost: host }),
  enabled: true,
})

/** What the app answers: the subscription and one server, both offered. */
function answer(): ProviderLaunchChoices {
  const pair = { model: 'fictional-model', effort: 'fictional-low' }
  return {
    list: {
      provider: 'codex',
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: { state: 'usable', login: 'account', expiresAt: null },
    ready: true,
    connections: offered([row(SUBSCRIPTION), row(SERVER, 'build-box')]),
    defaultConnectionId: SUBSCRIPTION,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

async function frontDoor(held: string) {
  const runtime = window.api.runtime
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async () => answer(),
  }
  const lists = createModelLists(() => api)
  void lists.read('codex')
  await settle()
  const choices = ref<LaunchChoices>({
    ...NO_LAUNCH_CHOICES,
    provider: 'codex',
    connectionId: held,
    model: 'fictional-model',
  })
  const started = vi.fn()
  const m = mountNewConversation(
    api,
    choices,
    {
      defaultProvider: 'codex',
      providerReadiness: { codex: true },
      defaultApprovalMode: 'ask',
      approvalDefaultChosen: true,
      draft: 'Fictional words to send.',
      busy: false,
      error: null,
      handing: createAttachmentBook().handing(draftKey('fictional-server-folder-door')),
      capabilities: null,
      lists,
      onStart: started,
    },
    { width: 1000, height: 900 },
  )
  await settle()
  return { m, choices, started }
}

const send = async (m: Mounted): Promise<void> => {
  ;(m.q('send-prompt') as HTMLButtonElement).click()
  await settle()
}

const sentCwd = (started: ReturnType<typeof vi.fn>): unknown =>
  (started.mock.calls.at(-1)?.[0] as { cwd?: string }).cwd

it('a conversation on a server types its folder there, and the start carries it as typed', async () => {
  const { m, started } = await frontDoor(SERVER)
  const field = m.q('server-folder') as HTMLInputElement
  expect(field.placeholder).toBe('Empty: home folder')
  expect(document.body.textContent).toContain('Folder on the server')
  await typeInto(m, 'server-folder', '~/work/my repo ')
  await send(m)
  expect(started).toHaveBeenCalledTimes(1)
  expect(sentCwd(started)).toBe('~/work/my repo ')
})

it('an empty server folder sends none, so the server uses its home', async () => {
  const { m, started } = await frontDoor(SERVER)
  await typeInto(m, 'server-folder', '/work/gone')
  await typeInto(m, 'server-folder', '   ')
  await send(m)
  expect(started).toHaveBeenCalledTimes(1)
  expect(started.mock.calls[0]![0]).not.toHaveProperty('cwd')
})

it('a local conversation has no server folder, and a server path typed before is not sent to it', async () => {
  const { m, choices, started } = await frontDoor(SERVER)
  await typeInto(m, 'server-folder', '/srv/work')
  choices.value = { ...choices.value, connectionId: SUBSCRIPTION }
  await settle()
  expect(m.all('server-folder')).toHaveLength(0)
  await send(m)
  expect(started).toHaveBeenCalledTimes(1)
  expect(started.mock.calls[0]![0]).not.toHaveProperty('cwd')
})
