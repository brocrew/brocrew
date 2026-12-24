import type { Page } from 'playwright-core'
import { expect, it } from 'vitest'
import { asPress, readsAreNoPress } from '../src/browser/userPress.js'

it('takes the press off reads only, also when the first page closed as it opened', async () => {
  const sent: unknown[] = []
  class Session {
    send(method: string, params?: Record<string, unknown>) {
      sent.push(params?.userGesture)
      return Promise.resolve(method)
    }
  }
  const session = new Session()
  const page = (toImpl: () => unknown) => ({ _connection: { toImpl } }) as unknown as Page
  const gone = page(() => (undefined as unknown as { _object: unknown })._object)
  expect(() => readsAreNoPress(gone)).not.toThrow()
  const open = page(() => ({ browserContext: { _browser: { _session: session } } }))
  readsAreNoPress(open)
  readsAreNoPress(gone)
  readsAreNoPress(open)
  await session.send('Runtime.callFunctionOn', { userGesture: true })
  await asPress(() => session.send('Runtime.callFunctionOn', { userGesture: true }))
  await session.send('Page.enable')
  expect(sent).toEqual([false, true, undefined])
})
