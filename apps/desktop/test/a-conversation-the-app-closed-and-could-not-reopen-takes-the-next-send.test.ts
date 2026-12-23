import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { THE_APP_ITSELF, type RuntimeHost } from '../src/main/runtime/runtime-host'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'

describe('a conversation the app closed and could not reopen', () => {
  let world: AServiceWorld
  let host: RuntimeHost
  beforeEach(() => {
    world = aServiceWorld()
    world.anAgent('worker', 'normal')
    host = world.aHost()
  })
  afterEach(async () => {
    await world.cleanUp()
  })

  it('starts normally on the next message a person sends it', async () => {
    const conversation = await world.aPersonOpens(host, 'worker')
    // What the renewal's quiet reopen does: the app closes it, and the resume is refused.
    await host.close(conversation, THE_APP_ITSELF)
    world.failNextResumeFor = 'worker'
    await expect(
      host.resumeSession(conversation, null, null, undefined, 'not-read'),
    ).rejects.toThrow('the provider could not start')

    await host.send(conversation, 'Fictional message after the failed reopen.', world.window)

    const said = world
      .ledger(conversation)
      .flatMap((event) =>
        event.type === 'user_turn' || event.type === 'assistant_message' ? [event.text] : [],
      )
    expect(said).toContain('Fictional message after the failed reopen.')
    expect(said.some((text) => text.startsWith('echo: '))).toBe(true)
  })
})
