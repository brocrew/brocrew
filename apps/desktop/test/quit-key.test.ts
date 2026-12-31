import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { installQuitKey } from '../src/main/quit-key'

it('quits on ⌘Q before the page gets the key, once while it is held, and on no other key', () => {
  const quit = vi.fn()
  const contents = new EventEmitter()
  installQuitKey(contents as unknown as Parameters<typeof installQuitKey>[0], quit)
  const press = (input: object) => {
    const preventDefault = vi.fn()
    contents.emit('before-input-event', { preventDefault }, { type: 'keyDown', key: 'q', ...input })
    return preventDefault
  }
  for (const input of [
    {},
    { meta: true, key: 'w' },
    { meta: true, type: 'keyUp' },
    { meta: true, control: true },
    { meta: true, alt: true },
    { meta: true, shift: true },
  ])
    expect(press(input)).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(press({ meta: true })).toHaveBeenCalledOnce()
  expect(press({ meta: true, isAutoRepeat: true })).toHaveBeenCalledOnce()
  expect(quit).toHaveBeenCalledOnce()
})
