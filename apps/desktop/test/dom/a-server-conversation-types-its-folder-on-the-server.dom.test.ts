import { expect, it, vi } from 'vitest'
import type { Mounted } from './harness'
import {
  mountServerFrontDoor,
  providerLaunchFixture,
  SERVER,
  settleProviderLaunch as settle,
  SUBSCRIPTION,
  typeInto,
} from './provider-launch.fixture'

providerLaunchFixture()

async function frontDoor(held: string) {
  const started = vi.fn()
  const { m, choices } = await mountServerFrontDoor(held, {
    draft: 'Fictional words to send.',
    busy: false,
    error: null,
    capabilities: null,
    onStart: started,
  })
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
  expect(field.placeholder).toBe('Empty: the agent’s own folder')
  expect(document.body.textContent).toContain('Folder on the server')
  await typeInto(m, 'server-folder', '~/work/my repo ')
  await send(m)
  expect(started).toHaveBeenCalledTimes(1)
  expect(sentCwd(started)).toBe('~/work/my repo ')
})

it('an empty server folder sends none, so the agent works in its own folder there', async () => {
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
