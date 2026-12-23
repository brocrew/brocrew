import { afterEach, expect, it, vi } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { settle } from './helpers/test-timing'
import { fixture } from './lib/a-server-conversation'
import { RecordingSink } from './lib/host-fixture'

let app: RuntimeHost | undefined
afterEach(async () => {
  await app?.closeAll()
  app = undefined
})

it('Cancel ends a start its server never answers, and the next start is free', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const server = fixture('normal')
  app = server.host()
  const window = new RecordingSink('window')
  const starts = (launchKey: string) =>
    app!.createSession(
      {
        provider: 'codex',
        profileId: 'brobot',
        connectionId: server.connection.id,
        model: 'fake-codex-a',
        launchKey,
      },
      window,
    )

  server.hangAtPrepare(true)
  let ended: unknown = null
  const hanging = starts('first').catch((error: unknown) => (ended = error))
  await settle()
  expect(ended).toBeNull()

  expect(await app.cancelLaunch('first', window.ownerId)).toBe(true)
  await hanging
  expect(String(ended)).toContain('This conversation was stopped before it opened.')
  expect(app.sessionIds).toEqual([])
  expect(server.start).not.toHaveBeenCalled()

  server.hangAtPrepare(false)
  const { sessionId } = await starts('second')
  expect(app.sessionIds).toEqual([sessionId])
})
